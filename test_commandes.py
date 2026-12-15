"""Tests des commandes : statuts concurrents, double envoi, transaction unique, emails en arrière-plan.

REV-01, REV-02, REV-03, REV-05, REV-06 (AUDIT_CLAUDE_CODE.md). Base SQLite TEMPORAIRE : ta base locale
et la production ne sont jamais touchées.  Lancement : python test_commandes.py
"""
import atexit, contextlib, io, logging, os, pathlib, re, shutil, sys, tempfile, threading, time, unittest, warnings

warnings.filterwarnings("ignore"); logging.disable(logging.CRITICAL)
try: sys.stdout.reconfigure(encoding="utf-8")
except Exception: pass
_T = tempfile.mkdtemp(prefix="menuflash_cmd_"); atexit.register(lambda: shutil.rmtree(_T, ignore_errors=True))
for k in ("RENDER", "RATELIMIT_STORAGE_URI", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "BACKUP_ENCRYPTION_KEY", "CSP_MODE"):
    os.environ.pop(k, None)
os.environ["DATABASE_URL"] = "sqlite:///" + pathlib.Path(_T, "t.db").as_posix()
os.environ["FLASK_SECRET_KEY"] = "x" * 64
os.environ["BACKUP_AUTO"] = "false"
with contextlib.redirect_stdout(io.StringIO()):
    import seed  # noqa: F401  (crée les données de démonstration dans la base temporaire)
from datetime import datetime, timedelta

import sqlalchemy as sa
from flask_login import login_user

import app as appmod
import order_refs
import takeaway
from app import app, limiter
from models import MenuItem, Order, OrderItem, Restaurant, User, db
from takeaway import TakeawayOrder, TakeawaySettings

limiter.enabled = False
app.config["PROPAGATE_EXCEPTIONS"] = False

# ------------------------------------------------------------------ email simulé (durée réglable)
SENT = []
EMAIL_DELAY = {"s": 0.0}


def fake_send(*a, **k):
    time.sleep(EMAIL_DELAY["s"])
    SENT.append(a[1] if len(a) > 1 else k.get("to"))
    return True


appmod.send_transactional_email = fake_send
takeaway.send_transactional_email = fake_send


@app.route("/__t/<int:uid>")
def __t(uid):
    login_user(db.session.get(User, uid)); return "ok"


with app.app_context():
    R = Restaurant.query.filter_by(slug="chez-awa").first()
    R.subscription_plan = "pro"; R.subscription_active_until = datetime.utcnow() + timedelta(days=30)
    db.session.merge(TakeawaySettings(restaurant_id=R.id, enabled=True, allow_asap=True, allow_scheduled=True,
                                      prep_minutes=10, max_per_slot=500))
    db.session.commit()
    OWNER = User.query.filter_by(email="awa@example.com").first().id
    ITEM = MenuItem.query.filter_by(restaurant_id=R.id, is_available=True).first()
    IDS = {"rid": R.id, "item": ITEM.id, "price": ITEM.price, "name": ITEM.name}


# ------------------------------------------------------------------ outils
def csrf_of(c, path):
    h = c.get(path).get_data(as_text=True)
    m = re.search(r'name="csrf-token" content="([^"]+)"', h) or re.search(r'name="csrf_token" value="([^"]+)"', h)
    return m.group(1) if m else ""


def staff():
    c = app.test_client(); c.get(f"/__t/{OWNER}")
    return c, csrf_of(c, "/admin")


def make_order(status="nouvelle"):
    with app.app_context():
        o = Order(restaurant_id=IDS["rid"], table_label="Table T", status=status)
        db.session.add(o); db.session.flush()
        db.session.add(OrderItem(order_id=o.id, menu_item_id=IDS["item"], item_name=IDS["name"],
                                 item_price=IDS["price"], quantity=1))
        db.session.commit()
        return o.id


def order_state(oid):
    with app.app_context():
        o = db.session.get(Order, oid)
        return (o.status, len(o.items)) if o else (None, 0)


def count_orders():
    with app.app_context():
        return Order.query.filter_by(restaurant_id=IDS["rid"]).count()


def set_status_elsewhere(oid, status):
    """Un AUTRE écran modifie la commande (connexion séparée, validée tout de suite)."""
    with db.engine.begin() as conn:
        conn.execute(sa.text("UPDATE orders SET status=:s WHERE id=:i"), {"s": status, "i": oid})


def client_owning(oid):
    c = app.test_client()
    with app.test_request_context():
        c.set_cookie(order_refs.OWNED_COOKIE, order_refs._state["serializer"].dumps([oid]))
    return c


def place_takeaway(c, extra=None):
    tk = csrf_of(c, "/m/chez-awa")
    data = {"csrf_token": tk, "fulfillment": "takeaway", "customer_name": "Awa", "customer_phone": "76123456",
            "customer_phone_country": "ML", "pickup_type": "asap", f"qty_{IDS['item']}": "1"}
    data.update(extra or {})
    r = c.post("/m/chez-awa/commande", data=data, headers={"X-Requested-With": "fetch"})
    return r.status_code, (r.get_json(silent=True) or {})


def wait_for(predicate, seconds=8.0):
    end = time.time() + seconds
    while time.time() < end:
        if predicate():
            return True
        time.sleep(0.05)
    return predicate()


# ==================================================================================================
class Rev01StatutsConcurrents(unittest.TestCase):

    def test_a_double_clic_avancer_ne_saute_pas_une_etape(self):
        oid = make_order()
        c, tok = staff()
        h = {"X-CSRFToken": tok, "X-Requested-With": "fetch"}
        r1 = c.post(f"/admin/commandes/{oid}/avancer", data={"expected": "nouvelle"}, headers=h)
        r2 = c.post(f"/admin/commandes/{oid}/avancer", data={"expected": "nouvelle"}, headers=h)
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 409)
        self.assertEqual(order_state(oid)[0], "en_preparation")

    def test_b_autre_ecran_avance_pendant_la_requete(self):
        oid = make_order()
        c, tok = staff()
        original = appmod.next_order_status

        def racing(current):
            set_status_elsewhere(oid, "en_preparation")      # l'autre écran passe juste avant l'écriture
            return original(current)
        appmod.next_order_status = racing
        try:
            r = c.post(f"/admin/commandes/{oid}/avancer", headers={"X-CSRFToken": tok, "X-Requested-With": "fetch"})
        finally:
            appmod.next_order_status = original
        self.assertEqual(r.status_code, 409)
        self.assertEqual(order_state(oid)[0], "en_preparation")

    def test_c_cuisine_demarre_pendant_ajouter_des_plats(self):
        oid = make_order()
        c = client_owning(oid)
        tk = csrf_of(c, "/m/chez-awa")
        original = appmod._parse_requested_items

        def racing(restaurant):
            set_status_elsewhere(oid, "en_preparation")
            return original(restaurant)
        appmod._parse_requested_items = racing
        try:
            r = c.post(f"/m/chez-awa/commande/{oid}/ajouter", data={"csrf_token": tk, f"qty_{IDS['item']}": "2"},
                       headers={"X-Requested-With": "fetch"})
        finally:
            appmod._parse_requested_items = original
        self.assertEqual(r.status_code, 409)
        self.assertEqual(order_state(oid), ("en_preparation", 1))

    def test_d_annulation_client_apres_demarrage(self):
        oid = make_order("en_preparation")
        c = client_owning(oid)
        tk = csrf_of(c, "/m/chez-awa")
        r = c.post(f"/m/chez-awa/commande/{oid}/annuler-client", data={"csrf_token": tk},
                   headers={"X-Requested-With": "fetch"})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(order_state(oid)[0], "en_preparation")


class Rev03AnnulationServie(unittest.TestCase):

    def test_cuisine_ne_peut_pas_annuler_une_commande_servie(self):
        oid = make_order("servie")
        c, tok = staff()
        r = c.post(f"/admin/commandes/{oid}/annuler", headers={"X-CSRFToken": tok, "X-Requested-With": "fetch"})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(order_state(oid)[0], "servie")

    def test_controle_annulation_dune_commande_en_cours(self):
        oid = make_order("prete")
        c, tok = staff()
        r = c.post(f"/admin/commandes/{oid}/annuler", headers={"X-CSRFToken": tok, "X-Requested-With": "fetch"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(order_state(oid)[0], "annulee")


class Rev02DoubleEnvoi(unittest.TestCase):

    def test_meme_jeton_une_seule_commande(self):
        c = app.test_client()
        before = count_orders()
        s1, j1 = place_takeaway(c, {"client_token": "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"})
        s2, j2 = place_takeaway(c, {"client_token": "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"})
        self.assertTrue(j1.get("ok"), j1)
        self.assertTrue(j2.get("ok"), j2)
        self.assertEqual(j1.get("id"), j2.get("id"))
        self.assertEqual(count_orders(), before + 1)

    def test_controle_deux_jetons_deux_commandes(self):
        c = app.test_client()
        before = count_orders()
        place_takeaway(c, {"client_token": "b" * 32})
        place_takeaway(c, {"client_token": "c" * 32})
        self.assertEqual(count_orders(), before + 2)


class Rev05TransactionUnique(unittest.TestCase):

    def test_panne_a_emporter_aucune_commande_orpheline(self):
        before = count_orders()

        def broken(order):
            raise RuntimeError("panne simulée après la ligne « à emporter »")
        appmod.ORDER_CREATED_HOOKS.append(broken)          # s'exécute après les hooks réels
        try:
            s, j = place_takeaway(app.test_client())
        finally:
            appmod.ORDER_CREATED_HOOKS.remove(broken)
        self.assertEqual(s, 500)
        self.assertFalse(j.get("ok", False))
        self.assertEqual(count_orders(), before)


class Rev06EmailsEnArrierePlan(unittest.TestCase):

    def tearDown(self):
        EMAIL_DELAY["s"] = 0.0

    def test_confirmation_ne_bloque_pas_la_commande(self):
        EMAIL_DELAY["s"] = 3.0
        t0 = time.time()
        s, j = place_takeaway(app.test_client(), {"customer_email": "rapide1@exemple.test"})
        elapsed = time.time() - t0
        self.assertTrue(j.get("ok"), j)
        self.assertLess(elapsed, 1.5)
        self.assertTrue(wait_for(lambda: "rapide1@exemple.test" in SENT))

        def flag():
            with app.app_context():
                return bool(db.session.get(TakeawayOrder, j["id"]).confirmation_sent)
        self.assertTrue(wait_for(flag))

    def test_email_pret_ne_bloque_pas_la_cuisine_et_part_une_fois(self):
        s, j = place_takeaway(app.test_client(), {"customer_email": "rapide2@exemple.test"})
        self.assertTrue(j.get("ok"), j)
        oid = j["id"]
        c, tok = staff()
        h = {"X-CSRFToken": tok, "X-Requested-With": "fetch"}
        c.post(f"/admin/commandes/{oid}/avancer", headers=h)           # -> en préparation
        EMAIL_DELAY["s"] = 3.0
        t0 = time.time()
        r = c.post(f"/admin/commandes/{oid}/avancer", headers=h)       # -> prête : email
        elapsed = time.time() - t0
        self.assertEqual(r.status_code, 200)
        self.assertLess(elapsed, 1.5)
        self.assertTrue(wait_for(lambda: SENT.count("rapide2@exemple.test") >= 2))   # confirmation + prête
        time.sleep(0.3)
        self.assertEqual(SENT.count("rapide2@exemple.test"), 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
