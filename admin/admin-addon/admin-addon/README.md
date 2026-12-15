# Admin add-on reference files

This repository runs Flask and SQLite, so the original Express files in this folder were used as a behavior reference and ported into the active app. The integrated admin dashboard is served by `public/admin/`; its API and schema live in `app.py`; the first admin is created with `python scripts/create_admin.py admin@example.com`.

From the repository root, install `requirements.txt`, configure `.env`, create the admin account, and run `python app.py`. See the root `README.md` under **Admin area** for deployment and security details. Do not run the Express install instructions in the original reference prompt for this Flask application.
