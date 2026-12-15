import getpass
import sqlite3
import sys
from importlib import import_module
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
app = import_module("app")


def main():
    email_input = sys.argv[1] if len(sys.argv) > 1 else input("Admin email: ")
    email = email_input.strip().lower()
    if len(email) > 254 or not app.EMAIL_RE.fullmatch(email):
        raise ValueError("Enter a valid email address")
    if not app.hasher:
        raise RuntimeError("Install the server dependencies before creating an admin")
    password = getpass.getpass("Admin password (14-128 characters): ")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        raise ValueError("Passwords do not match")
    if len(password) < 14 or len(password) > 128:
        raise ValueError("Password must be 14-128 characters")
    password_hash = app.hasher.hash(password)
    try:
        with app.connect_db() as db:
            db.execute("INSERT INTO admins(email,password_hash) VALUES(?,?)", (email, password_hash))
    except sqlite3.IntegrityError as exc:
        raise ValueError("That admin account already exists") from exc
    print("Admin account created.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
