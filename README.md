# Exhibit of the Heart

A small Flask app for a signature + quiz experience that emails submission results.

## Setup

1. Create a Python virtual environment and activate it.
2. Install dependencies:
   ```powershell
   python -m pip install -r requirements.txt
   ```
3. Copy `env.example` to `.env` and update the values:
   ```powershell
   Copy-Item .\env.example .\.env
   ```
   - `MAIL_HOST=smtp.gmail.com`
   - `MAIL_PORT=587`
   - `MAIL_USERNAME=youraddress@gmail.com`
   - `MAIL_PASSWORD=your16charapppassword`
   - `MAIL_TO=youraddress@gmail.com`
4. Run the app:
   ```powershell
   python app.py
   ```
5. Open `http://127.0.0.1:5000`.

## Notes

- The HTML template is in `templates/index.html`.
- CSS and JS are served from `static/style.css` and `static/script.js`.
- Use a Gmail app password for `MAIL_PASSWORD` if using Gmail; the app removes spaces from Gmail app passwords automatically.
- SMTP uses a direct connection by default. Set `SMTP_PROXY_HOST` and optionally `SMTP_PROXY_PORT` only when your hosting provider requires an HTTP proxy.


To paste

{
  "entries": [],
  "force_unlock": false,
  "last_reset": null,
  "sessions": {}
}


Resolve conflict

# Clear the dynamically altered track log file
git checkout -- progress.json

# Pull your latest fixed code changes safely
git pull origin main
