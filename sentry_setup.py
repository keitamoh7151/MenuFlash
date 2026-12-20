# -*- coding: utf-8 -*-
"""
Suivi des erreurs avec Sentry (sentry.io).

ACTIVATION
  Render > Environment : SENTRY_DSN = <le DSN du projet Sentry>.
  Sans SENTRY_DSN (ex. en local), Sentry reste éteint : rien n'est envoyé.

  Réglages facultatifs :
    SENTRY_ENVIRONMENT          défaut « production » sur Render, sinon « development »
    SENTRY_TRACES_SAMPLE_RATE   part des requêtes mesurées (performance), défaut 0 (erreurs seulement)

ALERTES
  Les alertes se règlent dans Sentry, pas ici : Alerts > règle « A new issue is
  created » -> email (créée par défaut avec un projet Flask).

CONFIDENTIALITÉ (rien de personnel ne part chez Sentry)
  - pas d'identité de l'utilisateur, pas de cookies, pas de contenu de formulaire,
    pas de paramètres d'adresse (?t=, ?qr=…), pas de variables du code ;
  - en-têtes : seulement le navigateur (User-Agent) et la langue ;
  - jetons dans les adresses (/admin/reinitialiser/<jeton>…) masqués, comme le
    journal interne des erreurs (audit MF-27) ;
  - adresses email et valeurs SQL ([parameters: …]) retirées des messages.
"""
import logging
import os
import re

log = logging.getLogger(__name__)

_TOKEN_RE = re.compile(r"[A-Za-z0-9_\-\.]{24,}")
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
_SQL_PARAMS_RE = re.compile(r"\[parameters: .*?\](?=\s*(\(Background|\Z|$))", re.S)

_enabled = False


def enabled():
    return _enabled


def _clean_text(value):
    if not isinstance(value, str):
        return value
    value = _SQL_PARAMS_RE.sub("[parameters: masqués]", value)
    return _EMAIL_RE.sub("[email]", value)


def _clean_path(value):
    if not isinstance(value, str):
        return value
    return _TOKEN_RE.sub("[jeton]", value)


def _scrub(event):
    request = event.get("request")
    if isinstance(request, dict):
        if "url" in request:
            request["url"] = _clean_path(request["url"])
        for key in ("query_string", "data", "cookies", "env"):
            request.pop(key, None)
    if "transaction" in event:
        event["transaction"] = _clean_path(event["transaction"])
    if "message" in event:
        event["message"] = _clean_text(event["message"])
    logentry = event.get("logentry")
    if isinstance(logentry, dict):
        for key in ("message", "formatted"):
            if key in logentry:
                logentry[key] = _clean_text(logentry[key])
        logentry.pop("params", None)
    for exc in (event.get("exception") or {}).get("values") or []:
        if "value" in exc:
            exc["value"] = _clean_text(exc["value"])
    event.pop("user", None)
    return event


def _before_send(event, hint):
    try:
        return _scrub(event)
    except Exception:
        return None          # dans le doute, on n'envoie rien plutôt que des données non nettoyées


def _before_breadcrumb(crumb, hint):
    try:
        if "message" in crumb:
            crumb["message"] = _clean_text(crumb["message"])
        data = crumb.get("data")
        if isinstance(data, dict):
            for key in ("url", "http.url"):
                if key in data:
                    data[key] = _clean_path(data[key])
            data.pop("http.query", None)
            data.pop("http.fragment", None)
        return crumb
    except Exception:
        return None


def _float_env(name, default, low, high):
    try:
        return min(max(float(os.environ.get(name, default)), low), high)
    except ValueError:
        return default


def init():
    """À appeler une fois, tout au début de app.py. Ne bloque jamais le démarrage."""
    global _enabled
    dsn = (os.environ.get("SENTRY_DSN") or "").strip()
    if not dsn:
        return False
    try:
        import sentry_sdk
        from sentry_sdk.integrations.flask import FlaskIntegration

        on_render = bool(os.environ.get("RENDER"))
        sentry_sdk.init(
            dsn=dsn,
            integrations=[FlaskIntegration()],
            environment=os.environ.get("SENTRY_ENVIRONMENT") or ("production" if on_render else "development"),
            release=(os.environ.get("RENDER_GIT_COMMIT") or "")[:12] or None,
            traces_sample_rate=_float_env("SENTRY_TRACES_SAMPLE_RATE", 0.0, 0.0, 1.0),
            max_request_body_size="never",
            data_collection={
                "user_info": False,
                "cookies": {"mode": "off"},
                "http_headers": {"request": {"mode": "allowlist", "terms": ["user-agent", "accept-language"]}},
                "http_bodies": [],
                "url_query_params": {"mode": "off"},
                "database_query_data": False,
                "stack_frame_variables": False,
            },
            before_send=_before_send,
            before_breadcrumb=_before_breadcrumb,
        )
        _enabled = True
        log.info("Sentry activé (suivi des erreurs).")
    except Exception:
        log.exception("Sentry n'a pas pu démarrer : l'application continue sans suivi des erreurs")
    return _enabled


def last_event_id():
    """Référence courte de la dernière erreur envoyée (affichée sur la page de secours), ou None."""
    if not _enabled:
        return None
    try:
        import sentry_sdk
        event_id = sentry_sdk.last_event_id()
        return event_id[:8] if event_id else None
    except Exception:
        return None
