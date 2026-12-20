# -*- coding: utf-8 -*-
"""
Performance des fichiers statiques (CSS, JS, polices, SVG).

1. CACHE NAVIGATEUR
   - Fichier appelé avec ?v=<empreinte> (static_v, voir asset_version.py) :
     gardé un an, sans revérification (« immutable »). Quand le fichier change,
     son empreinte change, donc son adresse aussi : jamais de version périmée.
   - Polices de vendor/ (noms déjà versionnés : bootstrap-icons@1.11.3,
     fichiers Google à nom unique) : même traitement.
   - Tout autre fichier statique : comportement Flask par défaut (revérifié).

2. COMPRESSION GZIP
   Les fichiers texte (CSS, JS, SVG, JSON, TXT) de plus de 1 Ko sont envoyés
   compressés si le navigateur l'accepte. Le résultat est gardé en mémoire
   (quelques centaines de Ko au total) : chaque fichier n'est compressé qu'une
   fois par démarrage, ou à nouveau s'il est modifié.

   Volontairement limité aux fichiers statiques : les pages HTML contiennent
   le jeton CSRF ; les compresser à côté de texte venant de l'adresse (ex. ?t=)
   ouvrirait la porte à l'attaque BREACH.

   Brotli n'est pas utilisé : il demanderait une dépendance de plus, pour un
   gain de quelques pour cent par rapport à gzip.
"""
import gzip
import os
import threading

from flask import request
from werkzeug.security import safe_join

ONE_YEAR = 31536000
MIN_SIZE = 1024
COMPRESSIBLE = {
    "text/css", "text/javascript", "application/javascript", "application/x-javascript",
    "image/svg+xml", "application/json", "text/plain",
}
VERSIONED_FONT_EXT = (".woff2", ".woff", ".ttf")
MAX_CACHE_ENTRIES = 300

_lock = threading.Lock()
_gz_cache = {}          # (chemin, mtime_ns, taille) -> octets compressés


def _compressed(path):
    st = os.stat(path)
    key = (path, st.st_mtime_ns, st.st_size)
    with _lock:
        data = _gz_cache.get(key)
    if data is not None:
        return data
    with open(path, "rb") as fh:
        data = gzip.compress(fh.read(), compresslevel=9, mtime=0)
    with _lock:
        if len(_gz_cache) >= MAX_CACHE_ENTRIES:
            _gz_cache.clear()
        _gz_cache[key] = data
    return data


def _close_body(response):
    close = getattr(response.response, "close", None)
    if close is not None:
        try:
            close()
        except Exception:
            pass


def init(app):
    @app.after_request
    def _static_perf(response):
        if request.endpoint != "static":
            return response
        try:
            filename = (request.view_args or {}).get("filename") or ""

            # 1. Cache navigateur
            if response.status_code in (200, 304) and (
                    request.args.get("v")
                    or (filename.startswith("vendor/") and filename.lower().endswith(VERSIONED_FONT_EXT))):
                response.headers["Cache-Control"] = f"public, max-age={ONE_YEAR}, immutable"

            # 2. Compression gzip
            if response.mimetype not in COMPRESSIBLE:
                return response
            response.vary.add("Accept-Encoding")
            if (response.status_code != 200
                    or "Content-Encoding" in response.headers
                    or "Content-Range" in response.headers
                    or "gzip" not in (request.headers.get("Accept-Encoding") or "").lower()
                    or (response.content_length or 0) < MIN_SIZE):
                return response
            path = safe_join(app.static_folder, filename)
            if not path or not os.path.isfile(path):
                return response
            data = _compressed(path)
            _close_body(response)
            response.direct_passthrough = False
            response.set_data(data)
            response.headers["Content-Encoding"] = "gzip"
            response.headers.pop("Accept-Ranges", None)
            etag, _weak = response.get_etag()
            if etag:
                response.set_etag(etag, weak=True)   # même contenu, autre encodage
        except Exception:
            app.logger.exception("static_perf : compression ou cache impossible, fichier envoyé tel quel")
        return response
