# MenuFlash : contexte pour Claude Code

SaaS multi-restaurants de menu numérique par QR code et de commandes (Flask), pensé d'abord pour le Mali (FCFA, FR/EN).
Projet développé seul par un administrateur système. Il est en phase pilote : aucun restaurant n'a encore testé l'application.

## Stack
- Python / Flask 3.1, Flask-SQLAlchemy, Flask-Login, Flask-WTF (CSRF), Flask-Limiter, Flask-Mail
- Base : SQLite en local, PostgreSQL en production (psycopg2). Redis possible pour les compteurs partagés.
- Déploiement : Render (gunicorn). Sauvegardes chiffrées hors site via boto3.
- Contrainte (REV-16) : gunicorn doit rester à --workers 1. Les événements temps réel (realtime.py) et le verrou de restauration (backups.py) sont en mémoire du processus. Un avertissement est écrit dans les logs au démarrage si WEB_CONCURRENCY > 1.
- Front : Jinja2, Bootstrap 5.3.3 + Bootstrap Icons + Chart.js + SortableJS auto-hébergés dans static/vendor/, JS vanille.
- Sécurité en place : CSP en mode « stricte » (csp_policy.py, jeton par page), Turnstile, 2FA, journal de sécurité, audits MF-01 à MF-28 déjà traités.
- Accessibilité : audit d'interface FE-01 à FE-19 déjà traité (FE-13 volontairement abandonné).

## Environnement de développement
Windows 11, PowerShell, Python avec venv, test local sur SQLite. Réponds en français.

## Règles de travail
- Ne lis jamais .env, instance/, uploads/ ni les bases de données. Ne demande jamais de secrets.
- N'exécute aucune commande destructrice (suppression, git reset --hard, git push, migration de base de production).
- Ne modifie aucun fichier sans que je te le demande. Par défaut, tu analyses et tu rapportes.
- Les fichiers ajouter_*.py, corriger_*.py, reparer_*.py et verifier_*.py sont des scripts ponctuels de correction, pas le code de l'application.
- Distingue toujours « constaté dans le code » (avec fichier:ligne) et « hypothèse à vérifier ».
- Ne déclare pas qu'un correctif fonctionne tant qu'il n'a pas été exécuté ou testé.
- Reste dans le périmètre demandé, sans proposer de refonte.