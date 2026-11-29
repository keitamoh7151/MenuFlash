#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
MenuFlash : correctifs d'interface FE-06 à FE-18 (accessibilité, cache, robustesse).

Utilisation (à la racine du projet, venv activé) :
    python appliquer_correctifs_FE.py              # simulation : ne modifie RIEN, affiche le rapport
    python appliquer_correctifs_FE.py --appliquer  # applique, après copie de sauvegarde

Le script peut être relancé sans risque : ce qui est déjà corrigé n'est pas modifié une seconde fois.
Il ne touche qu'à : templates/*.html, static/*.js, static/style.css, app.py (2 lignes) et crée asset_version.py.
"""
import os
import re
import sys
import shutil
import subprocess
from datetime import datetime

APPLY = "--appliquer" in sys.argv
ROOT = os.getcwd()
TPL = os.path.join(ROOT, "templates")
STATIC = os.path.join(ROOT, "static")

if not (os.path.isdir(TPL) and os.path.isfile(os.path.join(ROOT, "app.py"))):
    sys.exit("Erreur : lance ce script à la racine du projet (là où se trouvent app.py et templates/).")

# --------------------------------------------------------------------------- outils
CHANGED = {}          # chemin -> nouveau texte
ORIGINAL = {}         # chemin -> texte d'origine
REPORT = {}           # (code) -> [messages]
COUNT = {}            # (code) -> nombre de modifications


def log(code, msg):
    REPORT.setdefault(code, []).append(msg)


def bump(code, n=1):
    COUNT[code] = COUNT.get(code, 0) + n


def read(path):
    if path in CHANGED:
        return CHANGED[path]
    with open(path, "rb") as fh:
        raw = fh.read()
    text = raw.decode("utf-8")
    ORIGINAL.setdefault(path, text)
    return text


def write(path, text):
    read(path)  # garantit que l'original est mémorisé
    if text != ORIGINAL[path]:
        CHANGED[path] = text
    else:
        CHANGED.pop(path, None)


def nl_of(text):
    return "\r\n" if "\r\n" in text else "\n"


def rel(path):
    return os.path.relpath(path, ROOT).replace("\\", "/")


def templates():
    return sorted(os.path.join(TPL, f) for f in os.listdir(TPL) if f.endswith(".html"))


def apply_edits(text, edits):
    """edits : liste de (début, fin, remplacement). Appliquées de la fin vers le début."""
    for start, end, repl in sorted(edits, key=lambda e: (e[0], e[1]), reverse=True):
        text = text[:start] + repl + text[end:]
    return text


def esc_attr(s):
    return s.replace("&", "&amp;").replace('"', "&quot;")


# --------------------------------------------------------------------------- FE-06 : modales
def fe06():
    for path in templates():
        text = read(path)
        edits = []
        modal_re = re.compile(r'<div\b[^>]*\bclass="modal(?:\s[^"]*)?"[^>]*>')
        starts = [m for m in modal_re.finditer(text)]
        for i, m in enumerate(starts):
            tag = m.group(0)
            if "aria-labelledby" in tag or "aria-label=" in tag:
                continue
            idm = re.search(r'\bid="([^"]+)"', tag)
            if not idm:
                log("FE-06", f"{rel(path)} : modale sans id, ignorée")
                continue
            mid = idm.group(1)
            limit = starts[i + 1].start() if i + 1 < len(starts) else len(text)
            region = text[m.end():limit]
            if mid == "mf-confirm-modal":
                target = "mf-confirm-message"
            else:
                hm = re.search(r"<h[1-6]\b([^>]*)>", region)
                if not hm:
                    log("FE-06", f"{rel(path)} : aucun titre dans la modale « {mid} », à traiter à la main")
                    continue
                attrs = hm.group(1)
                existing = re.search(r'\bid="([^"]+)"', attrs)
                if existing:
                    target = existing.group(1)
                else:
                    target = f"{mid}-title"
                    pos = m.end() + hm.start() + len(hm.group(0)) - 1  # juste avant le ">"
                    head = hm.group(0)
                    new_head = head[:-1] + f' id="{target}">'
                    edits.append((m.end() + hm.start(), m.end() + hm.end(), new_head))
            new_tag = tag[:-1] + f' aria-labelledby="{target}">'
            edits.append((m.start(), m.end(), new_tag))
            bump("FE-06")
        if edits:
            write(path, apply_edits(text, edits))


# --------------------------------------------------------------------------- FE-08 / FE-14 : <main>, lien d'évitement, <h1>
def fe08_fe14():
    base = os.path.join(TPL, "base.html")
    text = read(base)
    if "contenu-principal" not in text:
        nl = nl_of(text)
        m = re.search(r"<body\b[^>]*>", text)
        if m:
            link = ('<a class="visually-hidden-focusable position-absolute top-0 start-0 m-2 p-2 bg-white" '
                    'style="z-index:2000" href="#contenu-principal">Aller au contenu principal</a>')
            text = text[:m.end()] + nl + "  " + link + text[m.end():]
            write(base, text)
            bump("FE-08")
        else:
            log("FE-08", "base.html : balise <body> introuvable, lien d'évitement non ajouté")

    for path in templates():
        if os.path.basename(path) == "base.html":
            continue
        text = read(path)
        if not re.search(r'{%-?\s*extends\s+["\']base\.html["\']\s*-?%}', text):
            continue
        nl = nl_of(text)
        # page qui a déjà son propre <main> : on s'assure seulement qu'il a un id
        mm = re.search(r"<main\b([^>]*)>", text)
        if mm:
            if "contenu-principal" not in mm.group(0):
                attrs = mm.group(1)
                if re.search(r"\bid=", attrs):
                    log("FE-08", f"{rel(path)} : <main> avec un autre id, lien d'évitement à adapter à la main")
                else:
                    new = f'<main id="contenu-principal" tabindex="-1"{attrs}>'
                    write(path, text[:mm.start()] + new + text[mm.end():])
                    bump("FE-08")
            continue
        bs = re.search(r"{%-?\s*block\s+content\s*-?%}", text)
        if not bs:
            continue
        be = re.search(r"{%-?\s*endblock\b[^%]*%}", text[bs.end():])
        if not be:
            continue
        end_pos = bs.end() + be.start()
        inner = text[bs.end():end_pos]
        if re.search(r"{%-?\s*block\b", inner):
            log("FE-08", f"{rel(path)} : bloc imbriqué dans « content », à traiter à la main")
            continue
        # ouvrir le <main> après l'inclusion de la barre de navigation, s'il y en a une
        insert_at = bs.end()
        inc = re.match(r'\s*{%-?\s*include\s+["\']_(?:super_)?admin_navbar\.html["\'][^%]*%}', inner)
        if inc:
            insert_at = bs.end() + inc.end()
        has_h1 = re.search(r"<h1\b", text) is not None
        has_title = re.search(r"{%-?\s*block\s+title\b", text) is not None
        open_tag = '<main id="contenu-principal" tabindex="-1">'
        if not has_h1 and has_title:
            open_tag += nl + '<h1 class="visually-hidden">{{ self.title() }}</h1>'
            bump("FE-14")
        elif not has_h1:
            log("FE-14", f"{rel(path)} : pas de <h1> et pas de bloc title, à traiter à la main")
        new_text = (text[:insert_at] + nl + open_tag + text[insert_at:end_pos].rstrip() + nl
                    + "</main>" + nl + text[end_pos:])
        write(path, new_text)
        bump("FE-08")


# --------------------------------------------------------------------------- FE-09 : étiquettes des champs
LABELS = {
    ("admin_appearance.html", "logo"): "Logo du restaurant (fichier image)",
    ("admin_hours.html", "message"): "Message aux clients (optionnel)",
    ("admin_profile.html", ""): "Email de connexion",
    ("admin_qrcodes.html", "label"): "Nom du QR code (ex : Table 5)",
    ("admin_takeaway_settings.html", "prep_minutes"): "Préparation minimale (minutes)",
    ("admin_takeaway_settings.html", "slot_minutes"): "Intervalle des créneaux (minutes)",
    ("admin_takeaway_settings.html", "max_per_slot"): "Maximum de commandes par créneau",
    ("sa_admins.html", "role"): "Rôle",
    ("sa_admins.html", "confirm_password"): "Votre mot de passe",
    ("sa_privacy.html", "ids"): "Sélectionner cette ligne",
    ("sa_privacy.html", "confirm"): "Confirmation : tapez EFFACER",
    ("super_admin_backups.html", "file"): "Fichier de sauvegarde à restaurer",
    ("super_admin_backups.html", "confirm"): "Confirmation : tapez RESTAURER",
    ("super_admin_communication.html", "level"): "Niveau de l'annonce",
    ("super_admin_communication.html", "target"): "Destinataires",
    ("super_admin_communication.html", "message"): "Message affiché pendant la maintenance",
    ("super_admin_finances.html", "du"): "Date de début",
    ("super_admin_finances.html", "au"): "Date de fin",
    ("super_admin_finances.html", "price_basic"): "Prix de l'offre Basic (FCFA par mois)",
    ("super_admin_finances.html", "price_pro"): "Prix de l'offre Pro (FCFA par mois)",
    ("super_admin_finances.html", "trial_days"): "Durée de l'essai gratuit (jours)",
    ("super_admin_finances.html", "percent_off"): "Pourcentage de réduction",
    ("super_admin_plans.html", "restaurant_id"): "Restaurant",
    ("super_admin_plans.html", "feature_key"): "Fonctionnalité",
    ("super_admin_plans.html", "{{ plan }}_{{ key }}"): "{{ key }} ({{ plan }})",
    ("super_admin_restaurant_detail.html", "new_email"): "Nouvel email du propriétaire",
    ("super_admin_restaurant_detail.html", "confirm_slug"): "Identifiant du restaurant, pour confirmer",
    ("super_admin_restaurant_detail.html", "plan"): "Offre",
    ("super_admin_restaurant_detail.html", "months"): "Durée",
    ("super_admin_restaurant_detail.html", "promo_code"): "Code promo",
    ("super_admin_restaurant_detail.html", "method"): "Méthode de paiement",
    ("two_factor_verify.html", "recovery_code"): "Code de secours",
    ("two_factor_verify.html", "code"): "Code de vérification à 6 chiffres",
    ("order_status.html", "review-comment"): "Commentaire / Comment",
}


def unlabeled_fields(text):
    out = []
    for m in re.finditer(r"<(input|select|textarea)\b([^>]*)>", text, re.S):
        a = m.group(2)
        if re.search(r'type="(hidden|submit|button)"', a):
            continue
        if re.search(r"aria-label(ledby)?=", a):
            continue
        hidden_radio = 'class="d-none mf-theme-radio"' in a
        if ("d-none" in a or 'aria-hidden="true"' in a) and not hidden_radio:
            continue
        idm = re.search(r'\bid="([^"]+)"', a)
        pre = text[max(0, m.start() - 400):m.start()]
        in_label = pre.rfind("<label") > pre.rfind("</label>")
        lab_for = idm and re.search(r'for="' + re.escape(idm.group(1)) + '"', text)
        if in_label or lab_for:
            continue
        out.append(m)
    return out


def fe09():
    for path in templates():
        text = read(path)
        fname = os.path.basename(path)
        edits = []
        for m in unlabeled_fields(text):
            a = m.group(2)
            if 'class="d-none mf-theme-radio"' in a:
                continue
            name = (re.search(r'\bname="([^"]*)"', a) or [0, ""])[1]
            idv = (re.search(r'\bid="([^"]*)"', a) or [0, ""])[1]
            ph = (re.search(r'\bplaceholder="([^"]*)"', a) or [0, ""])[1]
            title = (re.search(r'\btitle="([^"]*)"', a) or [0, ""])[1]
            label = LABELS.get((fname, name)) or LABELS.get((fname, idv))
            if not label and (fname, name) == ("admin_profile.html", ""):
                label = LABELS[(fname, "")]
            if not label:
                if ph and "{{" not in ph and not re.fullmatch(r"[a-z_]+", ph) and not re.fullmatch(r"[A-Z0-9 -]+", ph):
                    label = ph
                elif title:
                    label = title
            if not label and ph and (fname, name) == ("super_admin_finances.html", "code"):
                label = "Code promo"
            if not label:
                log("FE-09", f"{fname} : champ « {name or idv or m.group(1)} » sans étiquette trouvée, à traiter à la main")
                continue
            edits.append((m.start() + len(m.group(1)) + 1, m.start() + len(m.group(1)) + 1, f' aria-label="{esc_attr(label) if "{{" not in label else label}"'))
            bump("FE-09")
        if edits:
            write(path, apply_edits(text, edits))


# --------------------------------------------------------------------------- FE-10 : boutons icône seule + FE-11 : icônes décoratives + FE-07 (btn-close statiques)
ICON_LABELS = {
    ("admin_qrcodes.html", "bi-trash3"): "Supprimer ce QR code",
    ("sa_health.html", "bi-search"): "Rechercher",
    ("super_admin_clients.html", "bi-search"): "Rechercher",
    ("super_admin_communication.html", "bi-trash3"): "Supprimer cette annonce",
    ("super_admin_finances.html", "bi-funnel"): "Filtrer",
    ("super_admin_restaurant_detail.html", "bi-trash3"): "Supprimer cette note",
}


def fe10_fe11_fe07():
    for path in templates():
        text = read(path)
        fname = os.path.basename(path)
        edits = []
        # FE-10 : boutons avec une icône seule
        for m in re.finditer(r"<button\b([^>]*)>(\s*)(<i\b[^>]*></i>)(\s*)</button>", text):
            attrs = m.group(1)
            if "aria-label" in attrs:
                continue
            icon = (re.search(r"bi-[\w-]+", m.group(3)) or [None])[0]
            title = (re.search(r'\btitle="([^"]*)"', attrs) or [0, ""])[1]
            label = title or ICON_LABELS.get((fname, icon))
            if not label:
                log("FE-10", f"{fname} : bouton icône « {icon} » sans libellé, à traiter à la main")
                continue
            edits.append((m.start() + len("<button"), m.start() + len("<button"), f' aria-label="{esc_attr(label)}"'))
            bump("FE-10")
        # FE-07 : croix de fermeture statiques sans aria-label (le JS ajuste FR/EN ensuite)
        for m in re.finditer(r'<button\b([^>]*\bbtn-close\b[^>]*)>', text):
            if "aria-label" in m.group(1):
                continue
            edits.append((m.start() + len("<button"), m.start() + len("<button"), ' aria-label="Fermer"'))
            bump("FE-07")
        if edits:
            text = apply_edits(text, edits)
        # FE-11 : icônes Bootstrap décoratives
        def deco(m):
            attrs = m.group(1)
            if "aria-hidden" in attrs or not re.search(r'class="[^"]*\bbi\b', attrs):
                return m.group(0)
            bump("FE-11")
            return f'<i aria-hidden="true"{attrs}>'
        text = re.sub(r"<i\b([^>]*)>", deco, text)
        write(path, text)


# --------------------------------------------------------------------------- FE-12 : tableaux
CAPTIONS = {
    "admin_dashboard.html": ["Plats de la catégorie {{ category.name }}"],
    "menu_import_preview.html": ["Aperçu des lignes à importer"],
    "sa_health.html": ["Santé des restaurants"],
    "sa_privacy.html": ["Lignes correspondant à la recherche", "Comptes correspondants", "Historique des demandes traitées"],
    "sa_support.html": ["Formule et limites", "Plats de la catégorie", "Dernières commandes", "Équipe", "Horaires d'ouverture"],
    "super_admin_backups.html": ["Copies locales", "Copies hors site"],
    "super_admin_clients.html": ["Liste des clients"],
    "super_admin_finances.html": ["Paiements enregistrés"],
    "super_admin_plans.html": ["Fonctionnalités par offre", "Exceptions existantes"],
    "super_admin_reminders.html": ["Abonnements à relancer"],
    "super_admin_restaurant_detail.html": ["Paiements", "Comptes"],
}


def fe12():
    for path in templates():
        text = read(path)
        fname = os.path.basename(path)
        edits = []
        tables = list(re.finditer(r"<table\b[^>]*>", text))
        caps = CAPTIONS.get(fname, [])
        if tables and len(caps) != len(tables) and tables:
            if fname in CAPTIONS:
                log("FE-12", f"{fname} : {len(tables)} tableaux trouvés, {len(caps)} légendes prévues, légendes ignorées")
        for i, m in enumerate(tables):
            after = text[m.end():m.end() + 200]
            if "<caption" in after or fname not in CAPTIONS or len(caps) != len(tables):
                continue
            edits.append((m.end(), m.end(), f'<caption class="visually-hidden">{caps[i]}</caption>'))
            bump("FE-12")
        # scope="col" sur les <th> des en-têtes
        for tm in re.finditer(r"<thead\b[^>]*>.*?</thead>", text, re.S):
            seg = tm.group(0)
            def add_scope(m):
                if "scope=" in m.group(0):
                    return m.group(0)
                bump("FE-12")
                return '<th scope="col"' + m.group(1) + ">"
            new_seg = re.sub(r"<th((?:\s[^>]*)?)>", add_scope, seg)
            if new_seg != seg:
                edits.append((tm.start(), tm.end(), new_seg))
        if edits:
            # éviter les chevauchements : les légendes sont hors des <thead>, donc compatibles
            write(path, apply_edits(text, edits))


# --------------------------------------------------------------------------- FE-16 : target=_blank
def fe16():
    for path in templates():
        text = read(path)
        def fix(m):
            tag = m.group(0)
            if "noopener" in tag:
                return tag
            bump("FE-16")
            return tag[:-1] + ' rel="noopener noreferrer">' if "rel=" not in tag else tag
        new = re.sub(r'<a\b[^>]*target="_blank"[^>]*>', fix, text)
        write(path, new)


# --------------------------------------------------------------------------- FE-17 : numéros de version automatiques
ASSET_MODULE = '''# -*- coding: utf-8 -*-
"""FE-17 : ajoute automatiquement ?v=<empreinte> aux fichiers statiques (plus de numéro à changer à la main)."""
import hashlib
import os

from flask import url_for


def init(app):
    cache = {}

    def static_v(filename):
        path = os.path.join(app.static_folder, filename)
        try:
            stamp = os.stat(path).st_mtime_ns
        except OSError:
            return url_for("static", filename=filename)
        key = (filename, stamp)
        version = cache.get(key)
        if version is None:
            with open(path, "rb") as fh:
                version = hashlib.sha256(fh.read()).hexdigest()[:10]
            cache[key] = version
        return url_for("static", filename=filename, v=version)

    app.jinja_env.globals["static_v"] = static_v
'''


def fe17():
    # 1) module
    mod_path = os.path.join(ROOT, "asset_version.py")
    if not os.path.exists(mod_path):
        CHANGED[mod_path] = ASSET_MODULE
        ORIGINAL[mod_path] = None
        bump("FE-17")
    # 2) branchement dans app.py
    app_path = os.path.join(ROOT, "app.py")
    text = read(app_path)
    if "asset_version" not in text:
        m = re.search(r"^csp_policy\.init\([^\n]*\)[^\n]*$", text, re.M)
        if not m:
            log("FE-17", "app.py : ligne csp_policy.init(...) introuvable, ajoute à la main : import asset_version; asset_version.init(app)")
        else:
            nl = nl_of(text)
            ins = nl + "import asset_version                                # FE-17 : version automatique des fichiers statiques" + nl + "asset_version.init(app)"
            write(app_path, text[:m.end()] + ins + text[m.end():])
            bump("FE-17")
    # 3) gabarits
    pat_v = re.compile(r"\{\{\s*url_for\('static',\s*filename='([^']+)'\)\s*\}\}\?v=\d+")
    pat_plain = re.compile(r"\{\{\s*url_for\('static',\s*filename='([^']+\.(?:css|js))'\)\s*\}\}(?!\?v=)")
    for path in templates():
        text = read(path)
        new = pat_v.sub(lambda m: "{{ static_v('%s') }}" % m.group(1), text)
        def plain(m):
            if m.group(1).startswith("vendor/"):
                return m.group(0)
            return "{{ static_v('%s') }}" % m.group(1)
        new = pat_plain.sub(plain, new)
        if new != text:
            bump("FE-17", len(pat_v.findall(text)) + len(pat_plain.findall(text)))
            write(path, new)


# --------------------------------------------------------------------------- FE-11/15 + robustesse dans les .js
def fe_js():
    for fname in sorted(os.listdir(STATIC)):
        if not fname.endswith(".js") or ".min." in fname:
            continue
        path = os.path.join(STATIC, fname)
        text = read(path)
        orig = text
        # FE-11 : icônes décoratives générées en JavaScript
        n = len(re.findall(r'<i class="bi ', text))
        if n:
            text = text.replace('<i class="bi ', '<i aria-hidden="true" class="bi ')
            bump("FE-11", n)
        # spinner du bouton d'envoi
        if 'class="spinner-border spinner-border-sm me-1"></span>' in text:
            text = text.replace('<span class="spinner-border spinner-border-sm me-1"></span>',
                                '<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>')
            bump("FE-11")
        write(path, text)

    path = os.path.join(STATIC, "app.js")
    text = read(path)

    # FE-10 : bouton « annuler » généré dans la carte de commande
    old = "'<button class=\"btn btn-outline-danger btn-sm mf-cancel-btn\" data-order-id=\"' + order.id + '\">"
    new = "'<button class=\"btn btn-outline-danger btn-sm mf-cancel-btn\" aria-label=\"Annuler la commande\" data-order-id=\"' + order.id + '\">"
    if old in text and new not in text:
        text = text.replace(old, new)
        bump("FE-10")
    elif old not in text and new not in text:
        log("FE-10", "app.js : bouton .mf-cancel-btn introuvable (déjà modifié ?)")

    # FE-15 : bouton « Copié » (langue + annonce vocale)
    old_copy = ('          var original = btn.innerHTML;\n'
                '          btn.innerHTML = \'<i aria-hidden="true" class="bi bi-check-lg"></i> Copié\';\n'
                '          setTimeout(function () { btn.innerHTML = original; }, 1500);\n')
    nl = nl_of(text)
    old_copy_n = old_copy.replace("\n", nl)
    new_copy = ('          var original = btn.innerHTML;\n'
                '          var copiedLabel = (document.documentElement.lang === "en") ? "Copied" : "Copié";\n'
                '          btn.setAttribute("aria-live", "polite");\n'
                '          btn.innerHTML = \'<i aria-hidden="true" class="bi bi-check-lg"></i> \' + copiedLabel;\n'
                '          setTimeout(function () { btn.innerHTML = original; }, 1500);\n').replace("\n", nl)
    if old_copy_n in text:
        text = text.replace(old_copy_n, new_copy)
        bump("FE-15")
    elif "copiedLabel" not in text:
        log("FE-15", "app.js : bloc « Copié » introuvable tel quel, à traiter à la main")

    # Robustesse : actions « avancer » / « annuler » d'une commande sans gestion d'erreur
    for action in ("avancer", "annuler"):
        old_f = ('          fetch("/admin/commandes/" + btn.dataset.orderId + "/%s", {\n'
                 '            method: "POST", headers: { "X-Requested-With": "fetch" }\n'
                 '          }).then(refresh);\n') % action
        new_f = ('          fetch("/admin/commandes/" + btn.dataset.orderId + "/%s", {\n'
                 '            method: "POST", headers: { "X-Requested-With": "fetch" }\n'
                 '          }).then(refresh).catch(function () {\n'
                 '            showToast("Action impossible pour le moment. Vérifiez la connexion et réessayez.", true);\n'
                 '          });\n') % action
        old_f, new_f = old_f.replace("\n", nl), new_f.replace("\n", nl)
        if old_f in text:
            text = text.replace(old_f, new_f)
            bump("FE-19")
        elif "Action impossible pour le moment" not in text:
            log("FE-19", f"app.js : appel « {action} » introuvable tel quel, à traiter à la main")
    write(path, text)


# --------------------------------------------------------------------------- FE-18 : choix du thème au clavier
def fe18():
    path = os.path.join(TPL, "admin_appearance.html")
    text = read(path)
    old = 'class="d-none mf-theme-radio"'
    if old in text:
        write(path, text.replace(old, 'class="visually-hidden mf-theme-radio"'))
        bump("FE-18")
    css = os.path.join(STATIC, "style.css")
    ctext = read(css)
    if "mf-theme-radio:focus-visible" not in ctext:
        nl = nl_of(ctext)
        block = (nl + "/* FE-18 : anneau de focus sur le thème choisi au clavier */" + nl +
                 ".mf-theme-radio:focus-visible + .mf-theme-card { outline: 3px solid #8a5a00; outline-offset: 2px; }" + nl)
        write(css, ctext.rstrip() + nl + block)
        bump("FE-18")


# --------------------------------------------------------------------------- vérifications
def verify():
    problems = []
    try:
        import jinja2
        env = jinja2.Environment()
        for path in templates():
            text = CHANGED.get(path) or read(path)
            try:
                env.parse(text)
            except jinja2.TemplateSyntaxError as e:
                problems.append(f"Gabarit invalide {rel(path)} ligne {e.lineno} : {e.message}")
    except ImportError:
        problems.append("jinja2 introuvable : gabarits non vérifiés (active le venv)")
    node = shutil.which("node")
    for path, text in CHANGED.items():
        if path.endswith(".js"):
            if not node:
                problems.append("node introuvable : fichiers .js non vérifiés")
                break
            tmp = path + ".verif.tmp.js"
            with open(tmp, "w", encoding="utf-8", newline="") as fh:
                fh.write(text)
            r = subprocess.run([node, "--check", tmp], capture_output=True, text=True)
            os.remove(tmp)
            if r.returncode != 0:
                problems.append(f"Erreur de syntaxe JavaScript dans {rel(path)} : {r.stderr.strip()[:300]}")
        if path.endswith(".py"):
            try:
                compile(text, path, "exec")
            except SyntaxError as e:
                problems.append(f"Erreur de syntaxe Python dans {rel(path)} ligne {e.lineno}")
    return problems


def main():
    for step in (fe06, fe08_fe14, fe09, fe10_fe11_fe07, fe12, fe16, fe17, fe_js, fe18):
        step()

    problems = verify()
    print("\n=== RAPPORT (%s) ===" % ("APPLICATION" if APPLY else "SIMULATION, rien n'est modifié"))
    names = {
        "FE-06": "Modales nommées (aria-labelledby)",
        "FE-07": "Croix de fermeture statiques (aria-label)",
        "FE-08": "<main> + lien « Aller au contenu »",
        "FE-09": "Champs étiquetés (aria-label)",
        "FE-10": "Boutons icône seule nommés",
        "FE-11": "Icônes décoratives (aria-hidden)",
        "FE-12": "Tableaux : légendes et scope=col",
        "FE-14": "<h1> masqué ajouté aux pages sans titre principal",
        "FE-15": "Bouton « Copié » (langue + aria-live)",
        "FE-16": "target=_blank + rel=noopener",
        "FE-17": "Version automatique des fichiers statiques",
        "FE-18": "Choix du thème utilisable au clavier",
        "FE-19": "Erreurs réseau : avancer/annuler une commande",
    }
    for code in sorted(names, key=lambda c: int(c.split("-")[1])):
        print(f"  {code}  {names[code]:<58} {COUNT.get(code, 0):>4} modification(s)")
    print("\nFichiers concernés :", len(CHANGED))
    for p in sorted(CHANGED, key=rel):
        print("  -", rel(p))
    a_la_main = [(c, m) for c, ms in REPORT.items() for m in ms]
    if a_la_main:
        print("\nÀ TRAITER À LA MAIN :")
        for c, m in a_la_main:
            print(f"  [{c}] {m}")
    if problems:
        print("\nPROBLÈMES DÉTECTÉS : rien n'a été écrit.")
        for p in problems:
            print("  !", p)
        sys.exit(1)
    print("\nVérifications : syntaxe des gabarits, du JavaScript et de app.py OK.")

    if not APPLY:
        print("\nSimulation terminée. Pour appliquer : python appliquer_correctifs_FE.py --appliquer")
        return
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup = os.path.join(os.path.dirname(ROOT), f"menuflash_sauvegarde_avant_FE_{stamp}")
    for p in CHANGED:
        if ORIGINAL.get(p) is None:
            continue
        dst = os.path.join(backup, os.path.relpath(p, ROOT))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(p, dst)
    for p, text in CHANGED.items():
        with open(p, "w", encoding="utf-8", newline="") as fh:
            fh.write(text)
    print(f"\nModifications appliquées. Copie des anciens fichiers : {backup}")


if __name__ == "__main__":
    main()
