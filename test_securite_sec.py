"""Tests des correctifs de sécurité (audit du 27/12/2026) : SEC-01 à SEC-06, REV-10, REV-31.

SEC-01 : la limite de 100 Mo (restauration par fichier) est réservée au super-admin connecté.
SEC-02 : nombre d'établissements limité par compte gérant (MAX_RESTAURANTS_PER_OWNER, 3 par défaut).
SEC-05 : le lien « Ce n'était pas moi » ne sert qu'une fois.

Base SQLite TEMPORAIRE : ta base locale et la production ne sont jamais touchées.
Lancement : python test_securite_sec.py
"""
import atexit, contextlib, io, logging, os, pathlib, re, shutil, sys, tempfile, unittest, warnings

warnings.filterwarnings("ignore"); logging.disable(logging.CRITICAL)
try: sys.stdout.reconfigure(encoding="utf-8")
except Exception: pass
_T = tempfile.mkdtemp(prefix="menuflash_sec_"); atexit.register(lambda: shutil.rmtree(_T, ignore_errors=True))
for k in ("RENDER", "RATELIMIT_STORAGE_URI", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "BACKUP_ENCRYPTION_KEY",
          "CSP_MODE", "MAX_RESTAURANTS_PER_OWNER"):
    os.environ.pop(k, None)
os.environ["DATABASE_URL"] = "sqlite:///" + pathlib.Path(_T, "t.db").as_posix()
os.environ["FLASK_SECRET_KEY"] = "x" * 64
os.environ["BACKUP_AUTO"] = "false"
os.environ["MENUFLASH_PWNED_CHECK"] = "false"
with contextlib.redirect_stdout(io.StringIO()):
    import seed  # noqa: F401  (crée les données de démonstration dans la base temporaire)
from datetime import datetime

from flask_login import login_user
from itsdangerous import URLSafeTimedSerializer

from app import app, limiter
from backups import UPLOAD_PATH
from models import Restaurant, RestaurantAccess, User, db
from security_plus import NOT_ME_REASON, UserSession

limiter.enabled = False
app.config["PROPAGATE_EXCEPTIONS"] = False
app.config["TESTING"] = True          # emails envoyés sans thread (mode « log »)


@app.route("/__t/<int:uid>")
def __t(uid):
    login_user(db.session.get(User, uid)); return "ok"


with app.app_context():
    OWNER = User.query.filter_by(email="awa@example.com").first().id
    SUPER = User.query.filter_by(email="admin@menuflash.com").first().id


def csrf_of(c, path):
    h = c.get(path).get_data(as_text=True)
    m = re.search(r'name="csrf-token" content="([^"]+)"', h) or re.search(r'name="csrf_token" value="([^"]+)"', h)
    return m.group(1) if m else ""


def big_upload(c):
    blob = b"x" * (8 * 1024 * 1024)       # 8 Mo : au-dessus de la limite normale (5 Mo)
    return c.post(UPLOAD_PATH, data={"file": (io.BytesIO(blob), "a.mfbak")}, content_type="multipart/form-data")


class Sec01LimiteTeleversement(unittest.TestCase):
    def test_anonyme_refuse_413(self):
        self.assertEqual(big_upload(app.test_client()).status_code, 413)

    def test_gerant_refuse_413(self):
        c = app.test_client(); c.get(f"/__t/{OWNER}")
        self.assertEqual(big_upload(c).status_code, 413)

    def test_super_admin_garde_la_limite_haute(self):
        c = app.test_client(); c.get(f"/__t/{SUPER}")
        self.assertNotEqual(big_upload(c).status_code, 413)


class Sec02PlafondRestaurants(unittest.TestCase):
    def setUp(self):
        with app.app_context():
            RestaurantAccess.query.filter_by(user_id=OWNER).delete()
            db.session.commit()

    def _create(self, c, token, n):
        return c.post("/admin/restaurants/new", data={"csrf_token": token, "name": f"Annexe {n}",
                                                      "slug": f"annexe-sec-{n}"})

    def _owned(self):
        with app.app_context():
            return 1 + RestaurantAccess.query.filter_by(user_id=OWNER).count()

    def test_plafond_par_defaut_3(self):
        c = app.test_client(); c.get(f"/__t/{OWNER}")
        token = csrf_of(c, "/admin")
        for n in range(1, 5):
            self._create(c, token, n)
        self.assertEqual(self._owned(), 3)
        with app.app_context():
            self.assertIsNone(Restaurant.query.filter_by(slug="annexe-sec-3").first())

    def test_plafond_reglable(self):
        os.environ["MAX_RESTAURANTS_PER_OWNER"] = "1"
        try:
            c = app.test_client(); c.get(f"/__t/{OWNER}")
            self._create(c, csrf_of(c, "/admin"), 10)
            self.assertEqual(self._owned(), 1)
        finally:
            os.environ.pop("MAX_RESTAURANTS_PER_OWNER", None)


class Sec05LienCeNEtaitPasMoi(unittest.TestCase):
    def test_lien_a_usage_unique(self):
        with app.app_context():
            db.session.add(UserSession(id="sid-sec05-test", user_id=OWNER, stamp="s"))
            db.session.commit()
            token = URLSafeTimedSerializer(app.config["SECRET_KEY"]).dumps(
                {"uid": OWNER, "sid": "sid-sec05-test"}, salt="not-me")
        path = f"/securite/ce-n-etait-pas-moi/{token}"
        c = app.test_client()
        csrf = csrf_of(c, path)
        self.assertEqual(c.post(path, data={"csrf_token": csrf}).status_code, 200)       # 1er usage : compte sécurisé
        with app.app_context():
            u = db.session.get(User, OWNER)
            self.assertTrue(u.is_locked)
            self.assertEqual(db.session.get(UserSession, "sid-sec05-test").revoked_reason, NOT_ME_REASON)
            u.locked_until = None                                     # le titulaire a repris la main
            db.session.commit()
        self.assertEqual(c.get(path).status_code, 400)                                   # lien déjà utilisé
        self.assertEqual(c.post(path, data={"csrf_token": csrf}).status_code, 400)
        with app.app_context():
            self.assertFalse(db.session.get(User, OWNER).is_locked)   # pas de nouveau verrouillage

    def test_session_d_un_autre_compte_refusee(self):
        with app.app_context():
            db.session.add(UserSession(id="sid-sec05-autre", user_id=SUPER, stamp="s"))
            db.session.commit()
            token = URLSafeTimedSerializer(app.config["SECRET_KEY"]).dumps(
                {"uid": OWNER, "sid": "sid-sec05-autre"}, salt="not-me")
        self.assertEqual(app.test_client().get(f"/securite/ce-n-etait-pas-moi/{token}").status_code, 400)


def _new_restaurant(slug, owner_email, verified, active=True):
    """Restaurant + gérant dans la base temporaire ; renvoie (restaurant_id, user_id)."""
    from datetime import timedelta
    with app.app_context():
        r = Restaurant(name=f"Test {slug}", slug=slug, is_active=active, subscription_plan="pro",
                       subscription_active_until=datetime.utcnow() + timedelta(days=30))
        db.session.add(r); db.session.flush()
        u = User(restaurant_id=r.id, email=owner_email, role="owner", email_verified=verified)
        u.set_password("une phrase de passe assez longue")
        db.session.add(u); db.session.commit()
        return r.id, u.id


class Sec06ServerTiming(unittest.TestCase):
    def test_gerant_ne_recoit_plus_l_en_tete(self):
        c = app.test_client(); c.get(f"/__t/{OWNER}")
        self.assertNotIn("Server-Timing", c.get("/admin").headers)

    def test_super_admin_le_recoit(self):
        c = app.test_client(); c.get(f"/__t/{SUPER}")
        self.assertIn("Server-Timing", c.get("/super-admin").headers)


class Sec03EmailsClients(unittest.TestCase):
    def test_gerant_non_verifie_aucun_email(self):
        import takeaway
        rid, _ = _new_restaurant("sec03-nonverif", "sec03-nv@example.com", verified=False)
        with app.app_context():
            self.assertFalse(takeaway._customer_email_allowed("client1@example.com", rid))

    def test_plafond_par_restaurant(self):
        import takeaway
        rid, _ = _new_restaurant("sec03-verif", "sec03-v@example.com", verified=True)
        os.environ["EMAIL_RESTAURANT_DAILY_CAP"] = "2"
        try:
            with app.app_context():
                results = [takeaway._customer_email_allowed(f"client-{i}@example.com", rid) for i in range(3)]
        finally:
            os.environ.pop("EMAIL_RESTAURANT_DAILY_CAP", None)
        self.assertEqual(results, [True, True, False])

    def test_gerant_d_un_restaurant_additionnel(self):
        import takeaway
        rid, _ = _new_restaurant("sec03-annexe", "sec03-a@example.com", verified=False)
        with app.app_context():
            User.query.filter_by(restaurant_id=rid).delete()         # seul gérant : via RestaurantAccess
            db.session.add(RestaurantAccess(user_id=OWNER, restaurant_id=rid)); db.session.commit()
            self.assertTrue(takeaway._customer_email_allowed("client-annexe@example.com", rid))
            RestaurantAccess.query.filter_by(restaurant_id=rid).delete(); db.session.commit()


class Sec04EmailVerifie(unittest.TestCase):
    def test_creation_annexe_refusee_si_email_non_verifie(self):
        _, uid = _new_restaurant("sec04-nv", "sec04-nv@example.com", verified=False)
        c = app.test_client(); c.get(f"/__t/{uid}")
        c.post("/admin/restaurants/new", data={"csrf_token": csrf_of(c, "/admin"), "name": "Annexe NV",
                                               "slug": "sec04-annexe-nv"})
        with app.app_context():
            self.assertIsNone(Restaurant.query.filter_by(slug="sec04-annexe-nv").first())

    def test_reinitialisation_confirme_l_email(self):
        from app import generate_security_token
        _, uid = _new_restaurant("sec04-reset", "sec04-reset@example.com", verified=False)
        with app.app_context():
            token = generate_security_token(db.session.get(User, uid), salt="pwd-reset")
        path = f"/admin/reinitialiser/{token}"
        c = app.test_client()
        pwd = "nouvelle phrase de passe tranquille"
        c.post(path, data={"csrf_token": csrf_of(c, path), "password": pwd, "password_confirm": pwd})
        with app.app_context():
            u = db.session.get(User, uid)
            self.assertTrue(u.check_password(pwd))
            self.assertTrue(u.email_verified)


class Rev31ImagesRestaurantSuspendu(unittest.TestCase):
    IMG = {"Accept": "image/avif,image/webp,*/*", "Sec-Fetch-Dest": "image", "Sec-Fetch-Mode": "no-cors"}

    def _image(self, rid):
        from media_store import store_image
        with app.app_context():
            url = store_image(b"RIFF....WEBP", "image/webp", kind="logo", restaurant_id=rid)
            db.session.commit()
            return url

    def test_restaurant_actif_public(self):
        rid, _ = _new_restaurant("rev31-actif", "rev31-a@example.com", verified=True)
        r = app.test_client().get(self._image(rid), headers=self.IMG)
        self.assertEqual(r.status_code, 200)
        self.assertIn("public", r.headers.get("Cache-Control", ""))

    def test_restaurant_suspendu(self):
        rid, uid = _new_restaurant("rev31-susp", "rev31-s@example.com", verified=True, active=False)
        url = self._image(rid)
        self.assertEqual(app.test_client().get(url, headers=self.IMG).status_code, 404)       # anonyme
        c = app.test_client(); c.get(f"/__t/{OWNER}")
        self.assertEqual(c.get(url, headers=self.IMG).status_code, 404)                     # autre gérant
        c = app.test_client(); c.get(f"/__t/{SUPER}")
        r = c.get(url, headers=self.IMG)
        self.assertEqual(r.status_code, 200)                                                # super-admin
        self.assertIn("no-store", r.headers.get("Cache-Control", ""))


class Rev10TurnstileIndisponible(unittest.TestCase):
    def test_trace_regroupee(self):
        import turnstile_guard as tg
        calls = []
        tg._unavailable.update(last_audit=None, count=0)
        for _ in range(5):
            tg._record_unavailable(lambda *a, **k: calls.append(k.get("details")), "chez-awa")
        self.assertEqual(len(calls), 1)                         # une seule ligne pour 10 minutes
        self.assertEqual(tg._unavailable["count"], 4)           # les suivantes sont comptées
        self.assertEqual(tg.TIMEOUT_SECONDS, 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
