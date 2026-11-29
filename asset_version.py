# -*- coding: utf-8 -*-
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
