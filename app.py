import json
import os
import smtplib
import socket
from email.message import EmailMessage
from datetime import datetime, timedelta

from flask import Flask, render_template, request, jsonify, redirect, url_for

import socks

def load_dotenv(path=".env"):
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


load_dotenv()

SMTP_PROXY_HOST = os.environ.get("SMTP_PROXY_HOST")
if SMTP_PROXY_HOST:
    SMTP_PROXY_PORT = int(os.environ.get("SMTP_PROXY_PORT", "3128"))
    socks.set_default_proxy(socks.PROXY_TYPE_HTTP, SMTP_PROXY_HOST, SMTP_PROXY_PORT)
    socket.socket = socks.socksocket

app = Flask(__name__)

# ---- Configuration (set these as environment variables on your host) ----
MAIL_HOST = os.environ.get("MAIL_HOST", "smtp.gmail.com")
MAIL_PORT = int(os.environ.get("MAIL_PORT", "587"))
MAIL_USERNAME = os.environ.get("MAIL_USERNAME")   # the account that SENDS the mail
MAIL_PASSWORD = os.environ.get("MAIL_PASSWORD")   # a Gmail "app password", not your real password
if MAIL_HOST == "smtp.gmail.com" and MAIL_PASSWORD:
    MAIL_PASSWORD = MAIL_PASSWORD.replace(" ", "")
MAIL_TO = os.environ.get("MAIL_TO", MAIL_USERNAME)  # your inbox — where results land
ADMIN_KEY = os.environ.get("ADMIN_KEY", "")

PROGRESS_FILE = os.path.join(os.path.dirname(__file__), "progress.json")

MAX_CONTENT_LENGTH_MB = 25
app.config["MAX_CONTENT_LENGTH"] = MAX_CONTENT_LENGTH_MB * 1024 * 1024


def ensure_progress_file():
    if not os.path.exists(PROGRESS_FILE):
        write_progress({"entries": [], "force_unlock": False, "last_reset": None})


def read_progress():
    ensure_progress_file()
    with open(PROGRESS_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def write_progress(data):
    with open(PROGRESS_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


def log_progress(entry):
    data = read_progress()
    data.setdefault("entries", []).append(entry)
    write_progress(data)


def is_admin_authorized():
    if not ADMIN_KEY:
        return True
    key = request.args.get("key") or request.headers.get("X-Admin-Key") or request.form.get("key")
    return key == ADMIN_KEY


def admin_auth_error():
    return jsonify({"ok": False, "error": "Admin key required"}), 403


@app.route("/")
def index():
    return redirect(url_for("sign"))


@app.route("/sign")
def sign():
    return render_template("sign.html")


@app.route("/contract")
def contract():
    return render_template("contract.html")


@app.route("/bonus")
def bonus():
    return render_template("bonus.html")


@app.route("/photo")
def photo():
    return render_template("photo.html")


@app.route("/reveal")
def reveal():
    return render_template("reveal.html")


@app.route("/progress", methods=["GET"])
def progress_data():
    if not is_admin_authorized():
        return admin_auth_error()
    return jsonify(read_progress())


@app.route("/status", methods=["GET"])
def public_status():
    # Public lightweight status used by client-side UI to honor admin force-unlock
    p = read_progress()
    return jsonify({
        "force_unlock": p.get("force_unlock", False),
        "last_reset": p.get("last_reset")
    })




@app.route("/admin")
def admin_page():
    if not is_admin_authorized():
        return admin_auth_error()
    return render_template("admin.html")


@app.route("/admin/reset", methods=["POST"])
def admin_reset():
    if not is_admin_authorized():
        return admin_auth_error()
    data = {"entries": [], "force_unlock": False, "last_reset": datetime.utcnow().isoformat() + "Z"}
    write_progress(data)
    return jsonify({"ok": True, "progress": data})


@app.route("/admin/force-unlock", methods=["POST"])
def admin_force_unlock():
    if not is_admin_authorized():
        return admin_auth_error()
    payload = request.get_json(silent=True) or {}
    enable = payload.get("enable")
    if enable is None:
        enable = request.form.get("enable", "true").lower() in ("1", "true", "yes")
    data = read_progress()
    data["force_unlock"] = bool(enable)
    write_progress(data)
    return jsonify({"ok": True, "progress": data})


@app.route("/submit", methods=["POST"])
def submit():
    """
    Receives the signature, the quiz answers and the selfies, then emails
    everything to MAIL_TO. Nothing is stored on disk beyond the lifetime of
    this request.
    """
    if not MAIL_USERNAME or not MAIL_PASSWORD:
        return jsonify({"ok": False, "error": "Mail is not configured on the server yet."}), 500

    quiz_answers_raw = request.form.get("quiz_answers", "").strip()
    signature_dataurl = request.form.get("signature", "")
    photos = request.files.getlist("photos")

    # ---- server-side unlock check ----
    # count how many quiz answers were provided (expects JSON mapping q1..q10)
    answered_count = 0
    try:
        if quiz_answers_raw:
            parsed = json.loads(quiz_answers_raw)
            if isinstance(parsed, dict):
                answered_count = sum(1 for v in parsed.values() if str(v).strip())
    except Exception:
        # fallback: simple heuristic — count occurrences of '"q' or non-empty text
        try:
            answered_count = sum(1 for part in quiz_answers_raw.splitlines() if part.strip())
        except Exception:
            answered_count = 0

    # compute target unlock time (same rules as client)
    unlock_base = datetime.utcnow().replace(hour=23, minute=30, second=0, microsecond=0)
    # consider local server timezone naive; use UTC for comparison consistently
    min_unlock = unlock_base.replace(hour=22, minute=30)
    reduction_minutes = min(answered_count, 10) * 6
    target = unlock_base - timedelta(minutes=reduction_minutes)
    if target < min_unlock:
        target = min_unlock

    # honor admin force-unlock
    if read_progress().get("force_unlock", False) is not True:
        now = datetime.utcnow()
        if now < target:
            # not ready yet
            return jsonify({
                "ok": False,
                "error": "Reveal not ready yet.",
                "unlock_at": target.isoformat() + "Z"
            }), 403
    # normalize quiz answers into a mapping of q1..q10 so mail always contains all keys
    answers_map = {f"q{i}": "" for i in range(1, 11)}
    try:
        if quiz_answers_raw:
            parsed = json.loads(quiz_answers_raw)
            if isinstance(parsed, dict):
                for k in answers_map.keys():
                    answers_map[k] = str(parsed.get(k, "") or "").strip()
    except Exception:
        # leave defaults (empty strings)
        pass

    msg = EmailMessage()
    msg["Subject"] = f"💌 She signed! Reveal responses — {datetime.now():%d %b %Y, %I:%M %p}"
    msg["From"] = MAIL_USERNAME
    msg["To"] = MAIL_TO

    body_lines = [
        "The contract has been signed.",
        "",
        "— Quiz answers —",
        *(f"{k}: {v}" for k, v in answers_map.items()),
        "",
        f"Photos attached: {len(photos)}",
    ]
    msg.set_content("\n".join(body_lines))

    # Attach the signature (a base64 PNG data URL from the canvas)
    if signature_dataurl and "," in signature_dataurl:
        try:
            header, b64data = signature_dataurl.split(",", 1)
            import base64
            sig_bytes = base64.b64decode(b64data)
            msg.add_attachment(sig_bytes, maintype="image", subtype="png", filename="signature.png")
        except Exception:
            pass

    # Attach the selfies
    for i, photo in enumerate(photos, start=1):
        if photo and photo.filename:
            data = photo.read()
            subtype = (photo.mimetype.split("/")[-1] if photo.mimetype else "jpeg") or "jpeg"
            msg.add_attachment(data, maintype="image", subtype=subtype, filename=photo.filename or f"selfie_{i}.jpg")

    mail_stage = "connect to the mail server"
    try:
        if MAIL_PORT == 465:
            server_connection = smtplib.SMTP_SSL(MAIL_HOST, MAIL_PORT, timeout=20)
        else:
            server_connection = smtplib.SMTP(MAIL_HOST, MAIL_PORT, timeout=20)

        with server_connection as server:
            if MAIL_PORT != 465:
                mail_stage = "secure the connection to the mail server"
                server.starttls()
            mail_stage = "authenticate with the mail server"
            server.login(MAIL_USERNAME, MAIL_PASSWORD)
            mail_stage = "send the email"
            server.send_message(msg)
    except Exception as e:
        return jsonify({"ok": False, "error": f"Could not {mail_stage}: {e}"}), 500

    return jsonify({"ok": True})

    log_progress({
        "timestamp": datetime.utcnow().isoformat() + "Z",
        "quiz_answers": answers_map,
        "photos": len(photos),
        "force_unlock": read_progress().get("force_unlock", False),
    })

    return jsonify({"ok": True})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=True)
