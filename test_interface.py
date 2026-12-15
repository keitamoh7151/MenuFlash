"""Tests de l'interface : cartes de plats, bouton « Ajouter », suivi de commande, écran cuisine, polices.

Rend les vraies pages avec Flask sur une base SQLite TEMPORAIRE (ta base locale et la production
ne sont jamais touchées).  Lancement : python test_interface.py
"""
import atexit, contextlib, io, logging, os, pathlib, re, shutil, sys, tempfile, unittest, warnings

warnings.filterwarnings("ignore"); logging.disable(logging.CRITICAL)
try: sys.stdout.reconfigure(encoding="utf-8")
except Exception: pass
_T = tempfile.mkdtemp(prefix="menuflash_ui_"); atexit.register(lambda: shutil.rmtree(_T, ignore_errors=True))
for k in ("RENDER", "RATELIMIT_STORAGE_URI", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "BACKUP_ENCRYPTION_KEY", "CSP_MODE"):
    os.environ.pop(k, None)
os.environ["DATABASE_URL"] = "sqlite:///" + pathlib.Path(_T, "t.db").as_posix()
os.environ["FLASK_SECRET_KEY"] = "x" * 64
os.environ["BACKUP_AUTO"] = "false"
with contextlib.redirect_stdout(io.StringIO()):
    import seed  # noqa: F401  (crée les données de démonstration dans la base temporaire)
from datetime import datetime, timedelta

from flask_login import login_user

import app as appmod
import order_refs
import takeaway
from app import app, limiter
from i18n import TRANSLATIONS
from models import MenuItem, Order, OrderItem, Restaurant, User, db
from takeaway import TakeawaySettings

limiter.enabled = False
app.config["PROPAGATE_EXCEPTIONS"] = False
appmod.send_transactional_email = lambda *a, **k: True
takeaway.send_transactional_email = lambda *a, **k: True
ROOT = pathlib.Path(__file__).resolve().parent


@app.route("/__ui/<int:uid>")
def __ui(uid):
    login_user(db.session.get(User, uid)); return "ok"


with app.app_context():
    R = Restaurant.query.filter_by(slug="chez-awa").first()
    R.subscription_plan = "pro"; R.subscription_active_until = datetime.utcnow() + timedelta(days=30)
    db.session.merge(TakeawaySettings(restaurant_id=R.id, enabled=True, allow_asap=True, allow_scheduled=True,
                                      prep_minutes=10, max_per_slot=500))
    items = MenuItem.query.filter_by(restaurant_id=R.id, is_available=True).order_by(MenuItem.id).all()
    for it in items:
        it.photo_url = None
    items[0].photo_url = "/static/brand/favicon.svg"     # un seul plat avec photo
    db.session.commit()
    OWNER = User.query.filter_by(email="awa@example.com").first().id
    IDS = {"rid": R.id, "photo": items[0].id, "nophoto": items[1].id, "nophoto_name": items[1].name,
           "price": items[1].price, "count": len(items)}


def csrf_of(c, path):
    h = c.get(path).get_data(as_text=True)
    m = re.search(r'name="csrf-token" content="([^"]+)"', h) or re.search(r'name="csrf_token" value="([^"]+)"', h)
    return m.group(1) if m else ""


def card_html(page, item_id):
    """Le bloc HTML de la carte d'un plat (jusqu'à la carte suivante)."""
    start = page.index(f'data-mf-item="{item_id}"')
    nxt = page.find("data-mf-item=", start + 20)
    return page[start: nxt if nxt != -1 else len(page)]


def make_order(status, table="Table 4"):
    with app.app_context():
        o = Order(restaurant_id=IDS["rid"], table_label=table, status=status)
        db.session.add(o); db.session.flush()
        db.session.add(OrderItem(order_id=o.id, menu_item_id=IDS["nophoto"], item_name=IDS["nophoto_name"],
                                 item_price=IDS["price"], quantity=2))
        db.session.commit()
        return o.id


def set_status(oid, status):
    with app.app_context():
        db.session.get(Order, oid).status = status; db.session.commit()


# ==================================================================================================
class MenuClient(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        r = app.test_client().get("/m/chez-awa")
        cls.status = r.status_code
        cls.page = r.get_data(as_text=True)

    def test_a_page_rendue(self):
        self.assertEqual(self.status, 200)

    def test_b_plat_avec_photo_en_grande_image(self):
        card = card_html(self.page, IDS["photo"])
        self.assertIn("mf-item-card--photo", self.page[self.page.rindex("<div", 0, self.page.index(f'data-mf-item="{IDS["photo"]}"')):][:200])
        self.assertIn("mf-item-cover", card)
        self.assertNotIn("mf-item-noimg", card)

    def test_c_plat_sans_photo_affiche_son_initiale(self):
        card = card_html(self.page, IDS["nophoto"])
        self.assertNotIn("mf-item-cover", card)
        m = re.search(r'class="mf-item-noimg" aria-hidden="true"><span>(.)</span>', card)
        self.assertIsNotNone(m)
        self.assertEqual(m.group(1), IDS["nophoto_name"][:1].upper())

    def test_d_bouton_ajouter_et_libelles_accessibles(self):
        card = card_html(self.page, IDS["nophoto"])
        self.assertIn(f'id="mf-item-name-{IDS["nophoto"]}"', card)
        self.assertIn('data-i18n="qty_add">Ajouter<', card)
        self.assertIn('class="visually-hidden" data-i18n="qty_remove">Retirer<', card)
        self.assertEqual(card.count(f'aria-describedby="mf-item-name-{IDS["nophoto"]}"'), 2)

    def test_e_toujours_un_champ_quantite_par_plat(self):
        # le formulaire de commande lit qty_<id> : la nouvelle carte ne doit pas l'avoir perdu
        self.assertEqual(len(re.findall(r'name="qty_\d+" value="0"', self.page)), IDS["count"])

    def test_f_plus_d_icone_oeuf_generique(self):
        self.assertNotIn("bi-egg-fried", self.page)


class SuiviCommande(unittest.TestCase):

    def get(self, oid):
        # la page de suivi n'est ouverte qu'au téléphone qui a passé la commande (cookie signé)
        c = app.test_client()
        with app.test_request_context():
            c.set_cookie(order_refs.OWNED_COOKIE, order_refs._state["serializer"].dumps([oid]))
        r = c.get(f"/m/chez-awa/commande/{oid}")
        self.assertEqual(r.status_code, 200)
        return r.get_data(as_text=True)

    def test_a_quatre_etapes_illustrees(self):
        page = self.get(make_order("nouvelle"))
        steps = re.findall(r'<li class="mf-step" data-step="(\w+)">', page)
        self.assertEqual(steps, ["nouvelle", "en_preparation", "prete", "servie"])
        self.assertNotIn("status-progress-bar", page)

    def test_b_annonce_pret_cachee_tant_que_pas_prete(self):
        page = self.get(make_order("en_preparation"))
        self.assertIn('class="mf-ready d-none" id="ready-banner"', page)

    def test_c_annonce_pret_visible_quand_prete(self):
        page = self.get(make_order("prete"))
        self.assertIn('class="mf-ready" id="ready-banner"', page)
        self.assertIn('data-i18n="ready_text_table"', page)

    def test_d_a_emporter_prete_affiche_le_code_de_retrait(self):
        c = app.test_client()
        tok = csrf_of(c, "/m/chez-awa")
        r = c.post("/m/chez-awa/commande", headers={"X-Requested-With": "fetch"},
                   data={"csrf_token": tok, "fulfillment": "takeaway", "customer_name": "Awa",
                         "customer_phone": "76123456", "customer_phone_country": "ML", "pickup_type": "asap",
                         f"qty_{IDS['nophoto']}": "1", "client_token": "ui-test-token-0001"})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True)[:300])
        oid = r.get_json()["id"]
        set_status(oid, "prete")
        page = c.get(f"/m/chez-awa/commande/{oid}").get_data(as_text=True)
        banner = page[page.index('id="ready-banner"'):page.index('id="status-live"')]
        self.assertIn('data-i18n="ready_text_takeaway"', banner)
        self.assertIn("bi-bag-check-fill", banner)
        self.assertRegex(banner, r'data-i18n="pickup_code_label">Code de retrait</span> <strong>\w{3}</strong>')

    def test_e_commande_annulee_sans_etapes(self):
        page = self.get(make_order("annulee"))
        self.assertNotIn('id="status-steps"', page)


class EcranCuisine(unittest.TestCase):

    def test_a_bouton_theme_sombre_reserve_au_mode_cuisine(self):
        c = app.test_client(); c.get(f"/__ui/{OWNER}")
        r = c.get("/admin/commandes")
        self.assertEqual(r.status_code, 200)
        page = r.get_data(as_text=True)
        self.assertRegex(page, r'class="btn btn-sm btn-outline-secondary ob-kitchen-only" id="ob-theme" aria-pressed="true"')

    def test_b_palette_bogolan_sans_bleu(self):
        css = (ROOT / "static/orders_board.css").read_text(encoding="utf-8")
        for old in ("#2A5BA8", "#9BB5E8", "#E3ECFB", "#1E4480"):
            self.assertNotIn(old, css)
        self.assertIn("body.ob-kitchen.ob-dark", css)

    def test_c_bouton_marquer_prete_contraste_aa(self):
        theme = (ROOT / "static/theme_mali.css").read_text(encoding="utf-8")
        hexa = re.search(r"--mali-ochre-dark:\s*(#[0-9A-Fa-f]{6})", theme).group(1)

        def lum(h):
            r, g, b = (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
            f = lambda v: v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
        ratio = (1.05) / (lum(hexa) + 0.05)            # texte blanc sur le bouton
        self.assertGreaterEqual(ratio, 4.5)


class PolicesEtTraductions(unittest.TestCase):

    def test_a_seulement_deux_familles_declarees(self):
        css = (ROOT / "static/vendor/fonts/google/fonts.css").read_text(encoding="utf-8")
        familles = set(re.findall(r"font-family:\s*'([^']+)'", css))
        self.assertEqual(familles, {"Bricolage Grotesque", "Instrument Sans"})

    def test_b_plus_aucune_reference_a_inter_ou_poppins(self):
        for path in (ROOT / "static").glob("*.css"):
            txt = path.read_text(encoding="utf-8")
            self.assertNotRegex(txt, r'"(Inter|Poppins)"', path.name)

    def test_c_nouvelles_cles_traduites_fr_en(self):
        for key in ("qty_add", "qty_remove", "ready_title", "ready_text_takeaway", "ready_text_table"):
            self.assertTrue(TRANSLATIONS["fr"].get(key)); self.assertTrue(TRANSLATIONS["en"].get(key))


if __name__ == "__main__":
    unittest.main(verbosity=2)
