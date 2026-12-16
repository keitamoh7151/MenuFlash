"""Récapitulatif de commande modifiable (−, +, Retirer) sur le menu public.

Base SQLite TEMPORAIRE : ta base locale et la production ne sont jamais touchées.
Lancement : python test_recap_panier.py

Le test de comportement (clics réels dans le récapitulatif) est dans test_recap_panier.js et
s'exécute avec Node + jsdom. jsdom n'est pas une dépendance du projet : installe-le dans un dossier
à part (npm install jsdom@24) et donne ce dossier dans MF_JSDOM_DIR. Sans lui, ce test est sauté.
"""
import atexit, contextlib, io, logging, os, pathlib, re, shutil, subprocess, sys, tempfile, unittest, warnings

warnings.filterwarnings("ignore"); logging.disable(logging.CRITICAL)
try: sys.stdout.reconfigure(encoding="utf-8")
except Exception: pass
_T = tempfile.mkdtemp(prefix="menuflash_recap_"); atexit.register(lambda: shutil.rmtree(_T, ignore_errors=True))
for k in ("RENDER", "RATELIMIT_STORAGE_URI", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "BACKUP_ENCRYPTION_KEY", "CSP_MODE"):
    os.environ.pop(k, None)
os.environ["DATABASE_URL"] = "sqlite:///" + pathlib.Path(_T, "t.db").as_posix()
os.environ["FLASK_SECRET_KEY"] = "x" * 64
os.environ["BACKUP_AUTO"] = "false"
with contextlib.redirect_stdout(io.StringIO()):
    import seed  # noqa: F401  (données de démonstration dans la base temporaire)
from datetime import datetime, timedelta

from app import app, limiter
from i18n import TRANSLATIONS
from models import Restaurant, db

limiter.enabled = False
app.config["PROPAGATE_EXCEPTIONS"] = False
ROOT = pathlib.Path(__file__).resolve().parent

with app.app_context():
    R = Restaurant.query.filter_by(slug="chez-awa").first()
    R.subscription_plan = "pro"; R.subscription_active_until = datetime.utcnow() + timedelta(days=30)
    db.session.commit()

RECAP_KEYS = ("recap_unit_price", "recap_qty_label", "recap_qty_minus", "recap_qty_plus", "recap_remove",
              "recap_remove_label", "recap_empty", "recap_back_to_menu", "recap_live_qty", "recap_live_removed")


def menu_html():
    return app.test_client().get("/m/chez-awa", follow_redirects=True).get_data(as_text=True)


class PageEtTraductions(unittest.TestCase):

    def test_zone_annonce_lecteur_ecran_dans_le_recapitulatif(self):
        html = menu_html()
        m = re.search(r'<div class="modal fade" id="order-recap-modal".*?</div>\s*</div>\s*</div>', html, re.S)
        self.assertTrue(m)
        self.assertIn('id="order-recap-live" aria-live="polite"', m.group(0))

    def test_traductions_fr_en_presentes_et_memes_variables(self):
        for key in RECAP_KEYS:
            fr, en = TRANSLATIONS["fr"].get(key), TRANSLATIONS["en"].get(key)
            self.assertTrue(fr and en, key)
            self.assertEqual(sorted(re.findall(r"\{(\w+)\}", fr)), sorted(re.findall(r"\{(\w+)\}", en)), key)


class ComportementRecapitulatif(unittest.TestCase):
    """Clics réels (−, +, Retirer, panier vide, client_token, anglais) dans jsdom."""

    def test_jsdom(self):
        node = shutil.which("node")
        jsdom_dir = os.environ.get("MF_JSDOM_DIR", "")
        if not node or not jsdom_dir or not pathlib.Path(jsdom_dir, "node_modules", "jsdom").is_dir():
            self.skipTest("Node ou jsdom absent : définissez MF_JSDOM_DIR (dossier contenant node_modules/jsdom).")
        page = pathlib.Path(_T, "menu.html")
        page.write_text(menu_html(), encoding="utf-8")
        env = dict(os.environ, NODE_PATH=str(pathlib.Path(jsdom_dir, "node_modules")))
        res = subprocess.run([node, str(ROOT / "test_recap_panier.js"), str(page), str(ROOT)],
                             capture_output=True, text=True, encoding="utf-8", env=env, timeout=120)
        print("\n" + res.stdout.strip())
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr[-2000:])


if __name__ == "__main__":
    unittest.main(verbosity=2)
