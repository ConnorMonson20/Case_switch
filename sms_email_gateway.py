# sms_email_gateway.py
from flask import Flask, request, jsonify
from flask_cors import CORS
import os, smtplib
from email.message import EmailMessage

app = Flask(__name__)
# Allow calls from your frontend on localhost:8000 (or just allow all during dev)
CORS(app, resources={r"/api/*": {"origins": ["http://localhost:8000", "http://127.0.0.1:8000", "*"]}})

# Carrier → gateway mapping
GATEWAYS = {
    "verizon": "vzwpix.com",        # MMS gateway (more reliable)
    "att": "txt.att.net",
    "tmobile": "tmomail.net",
    "uscellular": "email.uscc.net",
    "googlefi": "msg.fi.google.com",
}

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASS = os.getenv("SMTP_PASS", "")
SMTP_FROM = os.getenv("SMTP_FROM", SMTP_USER or "")

def normalize_us_number(raw: str) -> str:
  digits = "".join(ch for ch in (raw or "") if ch.isdigit())
  if len(digits) == 11 and digits.startswith("1"):
    digits = digits[1:]
  return digits

def send_email(to_addr: str, body: str) -> None:
  msg = EmailMessage()
  msg["From"] = SMTP_FROM
  msg["To"] = to_addr
  msg["Subject"] = ""
  msg.set_content(body)
  with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as server:
    if SMTP_PORT == 587:
      server.starttls()
    if SMTP_USER and SMTP_PASS:
      server.login(SMTP_USER, SMTP_PASS)
    server.send_message(msg)

@app.route("/health", methods=["GET"])
def health():
  ok = bool(SMTP_USER and SMTP_PASS and SMTP_FROM)
  return jsonify(ok=ok, smtp_host=SMTP_HOST, smtp_port=SMTP_PORT, from_addr=SMTP_FROM)

@app.route("/api/send-demo-sms", methods=["POST"])
def send_demo_sms():
  try:
    # Basic sanity check so we don't fail deep inside smtplib
    if not (SMTP_USER and SMTP_PASS and SMTP_FROM):
      return jsonify(
        ok=False,
        error="SMTP not configured. Set SMTP_USER, SMTP_PASS, and SMTP_FROM env vars before sending."
      ), 500

    data = request.get_json(force=True) or {}
    raw_phone = (data.get("phone") or "").strip()
    carrier   = (data.get("carrier") or "").strip().lower()
    message   = (data.get("message") or "").strip()
    if not raw_phone or not carrier or not message:
      return jsonify(ok=False, error="Missing phone, carrier, or message"), 400
    if carrier not in GATEWAYS:
      return jsonify(ok=False, error=f"Unsupported carrier '{carrier}'"), 400

    phone = normalize_us_number(raw_phone)
    if len(phone) != 10:
      return jsonify(ok=False, error="Invalid US phone number"), 400

    to_addr = f"{phone}@{GATEWAYS[carrier]}"
    send_email(to_addr, message)
    print(f"✅ Sent SMS to {to_addr}")
    return jsonify(ok=True)
  except Exception as e:
    print("❌ Send failed:", e)
    return jsonify(ok=False, error=str(e)), 502

if __name__ == "__main__":
  print("🚀 SMS Gateway running on http://localhost:5001")
  app.run(host="0.0.0.0", port=5001)
