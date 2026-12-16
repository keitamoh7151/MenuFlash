"""Tests REV-40 (paiement d'abonnement en double), REV-38 (email de test) et message QR « trop de codes ».

Base SQLite TEMPORAIRE : ta base locale et la production ne sont jamais touchées.
Lancement : python test_paiement_sante_qr.py
"""
import atexit, contextlib, io, logging, os, pathlib, re, shutil, sys, tempfile, unittest, warnings

warnings.filterwarnings("ignore"); logging.disable(logging.CRITICAL)
try: sys.stdout.reconfigure(encoding="utf-8")
except Exception: pass
_T = tempfile.mkdtemp(prefix="menuflash_pay_"); atexit.register(lambda: shutil.rmtree(_T, ignore_errors=True))
for k in ("RENDER", "RATELIMIT_STORAGE_URI", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "BACKUP_ENCRYPTION_KEY",
          "CSP_MODE", "BREVO_API_KEY", "MAIL_SERVER"):
    os.environ.pop(k, None)
os.environ["DATABASE_URL"] = "sqlite:///" + pathlib.Path(_T, "t.db").as_posix()
os.environ["FLASK_SECRET_KEY"] = "x" * 64
os.environ["BACKUP_AUTO"] = "false"
with contextlib.redirect_stdout(io.StringIO()):
    import seed  # noqa: F401  (données de démonstration dans la base temporaire)

from flask_login import login_user

import mailer
import qr_security
import super_admin as super_admin_mod
import two_factor
from app import app, limiter
from models import Restaurant, SubscriptionPayment, User, db

limiter.enabled = False
app.config["PROPAGATE_EXCEPTIONS"] = False


@app.route("/__pay/<int:uid>")
def __pay(uid):
    u = db.session.get(User, uid)
    login_user(u)
    if u.is_super_admin:
        two_factor.mark_verified(u)          # comme après la saisie du code 2FA
    return "ok"


with app.app_context():
    SA = User.query.filter_by(email="admin@menuflash.com").first().id
    RID = Restaurant.query.filter_by(slug="chez-awa").first().id


def csrf_of(html):
    m = re.search(r'name="csrf-token" content="([^"]+)"', html) or re.search(r'name="csrf_token" value="([^"]+)"', html)
    return m.group(1) if m else ""


def super_admin():
    c = app.test_client(); c.get(f"/__pay/{SA}")
    return c


def detail_form(c):
    """Champs cachés du formulaire de paiement, tels que la page les donne."""
    html = c.get(f"/super-admin/restaurants/{RID}").get_data(as_text=True)
    tok = re.search(r'name="payment_token" value="([^"]+)"', html)
    return csrf_of(html), (tok.group(1) if tok else "")


def pay(c, csrf, token):
    data = {"csrf_token": csrf, "plan": "basic", "months": "1", "method": "Wave", "reference": "TX-1"}
    if token is not None:
        data["payment_token"] = token
    return c.post(f"/super-admin/restaurants/{RID}/payment", data=data)


def state():
    with app.app_context():
        r = db.session.get(Restaurant, RID)
        return SubscriptionPayment.query.filter_by(restaurant_id=RID).count(), r.subscription_active_until


class Rev40PaiementEnDouble(unittest.TestCase):

    def test_double_envoi_du_meme_formulaire_un_seul_paiement(self):
        c = super_admin(); csrf, token = detail_form(c)
        n0, _ = state()
        pay(c, csrf, token); n1, until1 = state()
        pay(c, csrf, token); n2, until2 = state()          # double clic / renvoi du même formulaire
        self.assertEqual(n1, n0 + 1)
        self.assertEqual(n2, n1, "le second envoi du même formulaire ne doit rien enregistrer")
        self.assertEqual(until2, until1, "l'abonnement ne doit être prolongé qu'une fois")

    def test_controle_deux_formulaires_deux_paiements(self):
        c = super_admin()
        n0, _ = state()
        pay(c, *detail_form(c)); pay(c, *detail_form(c))
        self.assertEqual(state()[0], n0 + 2)

    def test_formulaire_sans_jeton_refuse(self):
        c = super_admin(); csrf, _ = detail_form(c)
        n0, _ = state()
        pay(c, csrf, None)
        self.assertEqual(state()[0], n0)


class Rev38EmailDeTest(unittest.TestCase):

    def setUp(self):
        self.sent = []
        self._orig = mailer.send_transactional_email
        mailer.send_transactional_email = lambda app_, to, subject, body: self.sent.append(to) or True
        super_admin_mod._LAST_TEST_EMAIL.clear()
        app.config["BREVO_API_KEY"] = "cle-de-test"          # service « configuré » (l'envoi est simulé)

    def tearDown(self):
        mailer.send_transactional_email = self._orig
        app.config["BREVO_API_KEY"] = ""

    def post(self, c):
        html = c.get("/super-admin/sante").get_data(as_text=True)
        self.assertIn("/super-admin/sante/email-test", html)
        return c.post("/super-admin/sante/email-test", data={"csrf_token": csrf_of(html)}, follow_redirects=True)

    def test_bouton_present_et_envoi_vers_le_super_admin(self):
        r = self.post(super_admin())
        self.assertEqual(self.sent, ["admin@menuflash.com"])
        self.assertIn("par le service (Brevo", r.get_data(as_text=True))

    def test_non_configure_rien_ne_part_et_on_le_dit(self):
        app.config["BREVO_API_KEY"] = ""
        r = self.post(super_admin())
        self.assertEqual(self.sent, [])
        self.assertIn("Aucun service d", r.get_data(as_text=True))

    def test_anti_rafale(self):
        c = super_admin(); self.post(c); self.post(c)
        self.assertEqual(len(self.sent), 1)

    def test_refuse_a_un_gerant(self):
        with app.app_context():
            owner = User.query.filter_by(email="awa@example.com").first().id
        c = app.test_client(); c.get(f"/__pay/{owner}")
        r = c.post("/super-admin/sante/email-test", data={"csrf_token": csrf_of(c.get("/admin").get_data(as_text=True))})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.sent, [])


class QrTropDeCodes(unittest.TestCase):

    def message(self, lang):
        with app.test_request_context("/", headers={"Accept-Language": lang} if lang else {}):
            return qr_security.too_many_message()[0]

    def test_chaque_message_dans_une_seule_langue(self):
        fr, en = self.message("fr-FR,fr;q=0.9"), self.message("en-US,en;q=0.9")
        self.assertIn("Trop de codes", fr); self.assertNotIn("Too many", fr)
        self.assertIn("Too many", en); self.assertNotIn("Trop de codes", en)

    def test_francais_par_defaut(self):
        self.assertIn("Trop de codes", self.message(None))
        self.assertIn("Trop de codes", self.message("bm-ML"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
