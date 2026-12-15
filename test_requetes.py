"""Tests REV-12 (requêtes N+1) et REV-13 (index) — AUDIT_CLAUDE_CODE.md.

REV-12 : le nombre de requêtes SQL d'une page ne doit pas augmenter avec le nombre de commandes
(ou de catégories) affichées. On mesure une page, on ajoute 10 commandes, on mesure de nouveau.
REV-13 : les index des colonnes les plus interrogées existent, y compris sur une base créée AVANT
cette version (l'index supprimé est recréé au démarrage).

Base SQLite TEMPORAIRE.  Lancement : python test_requetes.py
"""
import atexit, contextlib, io, logging, os, pathlib, re, shutil, sys, tempfile, unittest, warnings

warnings.filterwarnings("ignore"); logging.disable(logging.CRITICAL)
try: sys.stdout.reconfigure(encoding="utf-8")
except Exception: pass
_T = tempfile.mkdtemp(prefix="menuflash_req_"); atexit.register(lambda: shutil.rmtree(_T, ignore_errors=True))
for k in ("RENDER", "RATELIMIT_STORAGE_URI", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "BACKUP_ENCRYPTION_KEY", "CSP_MODE"):
    os.environ.pop(k, None)
os.environ["DATABASE_URL"] = "sqlite:///" + pathlib.Path(_T, "t.db").as_posix()
os.environ["FLASK_SECRET_KEY"] = "x" * 64
os.environ["BACKUP_AUTO"] = "false"
with contextlib.redirect_stdout(io.StringIO()):
    import seed  # noqa: F401
from datetime import datetime, timedelta

import sqlalchemy as sa
from flask_login import login_user

import hardening
import order_refs
from app import app, limiter
from models import MenuCategory, MenuItem, Order, OrderItem, Restaurant, User, db

limiter.enabled = False
app.config["PROPAGATE_EXCEPTIONS"] = False
TOLERANCE = 2          # requêtes « de fond » possibles (session, purge…), jamais 10 de plus


@app.route("/__t/<int:uid>")
def __t(uid):
    login_user(db.session.get(User, uid)); return "ok"


with app.app_context():
    R = Restaurant.query.filter_by(slug="chez-awa").first()
    R.subscription_plan = "pro"; R.subscription_active_until = datetime.utcnow() + timedelta(days=30)
    db.session.commit()
    OWNER = User.query.filter_by(email="awa@example.com").first().id
    ITEM = MenuItem.query.filter_by(restaurant_id=R.id).first()
    IDS = {"rid": R.id, "item": ITEM.id, "price": ITEM.price, "name": ITEM.name}

QUERIES = {"n": 0}


def _count(*_a, **_k):
    QUERIES["n"] += 1


with app.app_context():
    sa.event.listen(db.engine, "before_cursor_execute", _count)


def add_orders(n, status="nouvelle"):
    ids = []
    with app.app_context():
        for _ in range(n):
            o = Order(restaurant_id=IDS["rid"], table_label="Table Q", status=status)
            db.session.add(o); db.session.flush()
            for q in (1, 2):
                db.session.add(OrderItem(order_id=o.id, menu_item_id=IDS["item"], item_name=IDS["name"],
                                         item_price=IDS["price"], quantity=q))
            ids.append(o.id)
        db.session.commit()
    return ids


def add_categories(n):
    with app.app_context():
        for i in range(n):
            c = MenuCategory(restaurant_id=IDS["rid"], name=f"Catégorie test {i}", position=100 + i)
            db.session.add(c); db.session.flush()
            for j in range(2):
                db.session.add(MenuItem(restaurant_id=IDS["rid"], category_id=c.id, name=f"Plat {i}-{j}",
                                        price=500, position=j, is_available=True))
        db.session.commit()


def measure(c, path):
    c.get(path)                       # premier appel : session, cookies… (non compté)
    QUERIES["n"] = 0
    r = c.get(path)
    assert r.status_code == 200, (path, r.status_code)
    return QUERIES["n"]


def staff():
    c = app.test_client(); c.get(f"/__t/{OWNER}")
    return c


class Rev12PasDeRequeteParCommande(unittest.TestCase):

    def check_flat(self, path, grow, client=None):
        c = client or staff()
        before = measure(c, path)
        grow()
        after = measure(c, path)
        self.assertLessEqual(after - before, TOLERANCE,
                             f"{path} : {before} requêtes puis {after} après ajout de 10 éléments")

    def test_ecran_cuisine(self):
        add_orders(3)
        self.check_flat("/admin/commandes/tableau.json", lambda: add_orders(10))

    def test_historique_cuisine(self):
        add_orders(3, "servie")
        self.check_flat("/admin/commandes/historique.json?filtre=all", lambda: add_orders(10, "servie"))

    def test_flux_commandes(self):
        add_orders(3)
        self.check_flat("/admin/commandes/feed.json", lambda: add_orders(10))

    def test_page_commandes_avec_historique(self):
        add_orders(3, "servie")
        self.check_flat("/admin/commandes?all=1", lambda: add_orders(10, "servie"))

    def test_statistiques(self):
        add_orders(3, "servie")
        self.check_flat("/admin/statistiques", lambda: add_orders(10, "servie"))

    def test_export_csv(self):
        add_orders(3, "servie")
        self.check_flat("/admin/statistiques/export.csv", lambda: add_orders(10, "servie"))

    def test_mes_commandes_client(self):
        first = add_orders(3)
        state = {"ids": list(first)}
        c = app.test_client()

        def own():
            with app.test_request_context():
                c.set_cookie(order_refs.OWNED_COOKIE, order_refs._state["serializer"].dumps(state["ids"]))
        own()
        path = lambda: "/m/chez-awa/commandes/etats.json?ids=" + ",".join(map(str, state["ids"]))
        before = measure(c, path())
        state["ids"] += add_orders(10)
        own()
        after = measure(c, path())
        self.assertLessEqual(after - before, TOLERANCE, f"etats.json : {before} puis {after}")

    def test_statistiques_justes(self):
        """Le calcul en SQL donne exactement les mêmes chiffres que l'ancien calcul commande par commande."""
        from stats_utils import build_dashboard_stats
        add_orders(4, "servie"); add_orders(2, "annulee")
        with app.app_context():
            db.session.add(Order(restaurant_id=IDS["rid"], table_label="Sans plat", status="servie"))
            db.session.commit()
            stats = build_dashboard_stats(IDS["rid"])
            now = datetime.utcnow()
            start = datetime(now.year, now.month, now.day)
            orders = Order.query.filter(Order.restaurant_id == IDS["rid"], Order.status != "annulee",
                                        Order.created_at >= start).all()
            revenue = sum(o.total for o in orders)
            self.assertEqual(stats["today"]["count"], len(orders))
            self.assertEqual(stats["today"]["revenue"], revenue)
            self.assertEqual(stats["today"]["avg"], round(revenue / len(orders)))
            self.assertEqual(sum(h["count"] for h in stats["peak_hours"]), Order.query.filter(
                Order.restaurant_id == IDS["rid"], Order.status != "annulee",
                Order.created_at >= now - timedelta(days=30)).count())

    def test_menu_public(self):
        self.check_flat("/m/chez-awa", lambda: add_categories(10), client=app.test_client())

    def test_tableau_de_bord_menu(self):
        self.check_flat("/admin", lambda: add_categories(10))


# Index attendus : (table, colonnes en tête de l'index)
EXPECTED_INDEXES = [
    ("orders", ["restaurant_id", "status", "created_at"]),
    ("order_items", ["order_id"]),
    ("menu_items", ["restaurant_id"]),
    ("menu_items", ["category_id"]),
    ("menu_categories", ["restaurant_id"]),
    ("qr_codes", ["restaurant_id"]),
    ("audit_logs", ["restaurant_id", "created_at"]),
    ("audit_logs", ["created_at"]),
    ("dish_reviews", ["restaurant_id"]),
    ("users", ["restaurant_id"]),
    ("restaurant_access", ["user_id"]),
    ("menu_item_suggestions", ["restaurant_id"]),
    ("menu_item_suggestions", ["menu_item_id"]),
]


def index_columns(table):
    with app.app_context():
        return [i["column_names"] for i in sa.inspect(db.engine).get_indexes(table)]


class Rev13Index(unittest.TestCase):

    def test_index_presents(self):
        missing = [(t, cols) for t, cols in EXPECTED_INDEXES if cols not in index_columns(t)]
        self.assertEqual(missing, [])

    def test_index_recree_sur_une_base_existante(self):
        with app.app_context():
            names = [i["name"] for i in sa.inspect(db.engine).get_indexes("order_items")
                     if i["column_names"] == ["order_id"]]
            self.assertTrue(names, "index order_items(order_id) absent avant le test")
            with db.engine.begin() as conn:
                conn.execute(sa.text(f'DROP INDEX "{names[0]}"'))
        self.assertNotIn(["order_id"], index_columns("order_items"))
        hardening._ensure_schema(app)                 # ce qui s'exécute à chaque démarrage
        self.assertIn(["order_id"], index_columns("order_items"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
