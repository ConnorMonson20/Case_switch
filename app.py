from flask import Flask, request, jsonify
try:
    # Optional dependency; we fall back to a tiny CORS helper if missing.
    from flask_cors import CORS
except ImportError:
    CORS = None
from twilio.twiml.messaging_response import MessagingResponse
from datetime import date
import json
import os
import re
from twilio.rest import Client
from datetime import datetime

app = Flask(__name__)
# Allow editor on localhost:8000 to sync flow to backend
if CORS:
    CORS(app, resources={r"/api/*": {"origins": ["http://localhost:8000", "http://127.0.0.1:8000", "*"]}})
else:
    # Minimal CORS fallback so you can run without flask_cors installed.
    @app.after_request
    def _cors_fallback(resp):
        resp.headers["Access-Control-Allow-Origin"] = request.headers.get("Origin", "*")
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        return resp

# Special marker inside response text that forces a split
# into multiple outgoing SMS messages.
SMS_SPLIT_TOKEN = "[[New Message]]"
TWILIO_ACCOUNT_SID = os.getenv("TWILIO_ACCOUNT_SID", "").strip()
TWILIO_AUTH_TOKEN  = os.getenv("TWILIO_AUTH_TOKEN", "").strip()
TWILIO_FROM        = os.getenv("TWILIO_FROM", "").strip()
FLOW_FLAG          = os.getenv("FLOW_FLAG", "").strip()
OPTOUT_WORDS = {"stop", "unsubscribe", "cancel", "quit", "end"}
OPTIN_WORDS  = {"start", "unstop"}
UNSUB_PATH = "unsubscribed.json"
STATS_PATH = "stats.json"

# ---- Load / set flow ----
FLOW = None
nodes_by_id = {}
connections = []
START_CASE_ID = None
START_CASE = None

def _load_flow_from_dict(data: dict):
    """
    Set the in-memory flow structures used by /sms.
    Expects data = { nodes: [...], connections: [...] }.
    """
    global FLOW, nodes_by_id, connections, START_CASE_ID, START_CASE
    FLOW = data or {}
    nodes = FLOW.get("nodes") or []
    connections = FLOW.get("connections") or []
    nodes_by_id = {n["id"]: n for n in nodes if "id" in n}
    # Pick initial start case based on schedule (or fallback rules)
    _pick_start_case_for_today()

def _load_flow_from_file(path: str = "flow.json"):
    try:
        with open(path, "r") as f:
            data = json.load(f)
        # Allow both {nodes,connections} and top-level flow.json shape
        if "nodes" in data and "connections" in data:
            _load_flow_from_dict(data)
        else:
            # assume legacy format identical to what app.py used before
            _load_flow_from_dict(data)
    except Exception:
        # If missing/invalid, leave FLOW empty; preview will still work.
        _load_flow_from_dict({"nodes": [], "connections": []})

# ---- super simple in-memory session store ----
# key: phone number, value: dict with {"stage": ..., "node": ...}
SESSIONS = {}


def _normalize_case_schedule(node):
  """
  Return a normalized schedule dict for a case node.
  Shape: { start: 'YYYY-MM-DD' | '', end: 'YYYY-MM-DD' | '', days: [codes], indefinitely: bool }
  """
  sched = node.get("schedule") or {}
  start = (sched.get("start") or "").strip()
  end = (sched.get("end") or "").strip()
  days = sched.get("days") or []
  if not isinstance(days, list):
      try:
          days = list(days)
      except TypeError:
          days = []
  indefinitely = bool(sched.get("indefinitely"))
  return {"start": start, "end": end, "days": days, "indefinitely": indefinitely}


def _case_has_schedule(node):
  s = _normalize_case_schedule(node)
  has_range = bool(s["start"] or s["end"])
  has_days = bool(s["days"])
  has_indef = bool(s["indefinitely"])
  return has_range or has_days or has_indef


def _case_is_active_for_date(node, today):
  """
  Mirror the preview.js scheduling rules on the backend.
  """
  s = _normalize_case_schedule(node)
  has_range = bool(s["start"] or s["end"])
  has_days = bool(s["days"])
  has_indef = bool(s["indefinitely"])

  # If this Case has no schedule at all, it is considered active,
  # but only when no Cases in the flow have schedules. The caller
  # (_pick_start_case_for_today) enforces that rule.
  if not has_range and not has_days and not has_indef:
      return True

  today_str = today.isoformat()  # YYYY-MM-DD

  # Date range
  if s["start"] and today_str < s["start"]:
      return False
  if s["end"] and not s["indefinitely"] and today_str > s["end"]:
      return False

  # Days-of-week filter (if any)
  if has_days:
      day_codes = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
      dow = day_codes[today.weekday()]  # Monday = 0
      if dow not in set(s["days"]):
          return False

  return True


def _split_sms_segments(text: str):
  """
  Given a response string, split it into multiple SMS segments
  wherever SMS_SPLIT_TOKEN appears.
  Empty/whitespace-only segments are discarded.
  """
  if not text:
      return []
  pattern = re.compile(r"\[\[\s*new message\s*\]\]", re.IGNORECASE)
  parts = [p.strip() for p in pattern.split(str(text))]
  return [p for p in parts if p]


def _normalize_phone(raw: str) -> str:
  """
  Normalize US-style numbers to E.164 if possible; otherwise, return a cleaned string.
  """
  if not raw:
    return ""
  digits = "".join(ch for ch in raw if ch.isdigit())
  if len(digits) == 10:
    return "+1" + digits
  if digits.startswith("1") and len(digits) == 11:
    return "+" + digits
  # Fallback: allow caller to pass a full E.164 with leading '+'
  if raw.strip().startswith("+"):
    return raw.strip()
  return raw.strip()


def _now_iso():
  return datetime.utcnow().isoformat()


def _get_flow_flag():
  meta = FLOW.get("meta") if isinstance(FLOW, dict) else {}
  flag = meta.get("flag") if isinstance(meta, dict) else None
  return (flag or FLOW_FLAG or "").strip() or "FLOW"


def _load_unsubscribed():
  try:
    with open(UNSUB_PATH, "r") as f:
      data = json.load(f)
    return data if isinstance(data, dict) else {}
  except Exception:
    return {}


def _save_unsubscribed(data):
  try:
    with open(UNSUB_PATH, "w") as f:
      json.dump(data, f, indent=2)
  except Exception:
    pass


def _load_stats():
  try:
    with open(STATS_PATH, "r") as f:
      data = json.load(f)
    return data if isinstance(data, dict) else {}
  except Exception:
    return {}


def _save_stats(data):
  try:
    with open(STATS_PATH, "w") as f:
      json.dump(data, f, indent=2)
  except Exception:
    pass


UNSUBSCRIBED = _load_unsubscribed()
CHOICE_STATS = _load_stats()


def _pick_start_case_for_today(today=None):
  """
  Choose the start Case for "now", using schedule + root-like rules.
  - If any cases have schedules, only those are considered.
  - Among active scheduled cases, prefer one with isRoot=true, else the
    case that is not targeted by any connection, else the first.
  - If no schedules exist at all, fall back to the old behavior:
    first case that's not a target, else the first case.
  Updates START_CASE_ID / START_CASE globals for convenience.
  """
  global START_CASE_ID, START_CASE

  if FLOW is None:
      START_CASE_ID = None
      START_CASE = None
      return None

  nodes = FLOW.get("nodes") or []
  case_nodes = [n for n in nodes if (n.get("type") or "").lower() == "case"]
  if not case_nodes:
      START_CASE_ID = None
      START_CASE = None
      return None

  today = today or date.today()

  scheduled = [n for n in case_nodes if _case_has_schedule(n)]
  if scheduled:
      active = [n for n in scheduled if _case_is_active_for_date(n, today)]
  else:
      # No schedules anywhere → behave like old logic over all Case nodes.
      active = list(case_nodes)

  if not active:
      START_CASE_ID = None
      START_CASE = None
      return None

  # Prefer an explicit root flag if present
  rooted = next((n for n in active if n.get("isRoot")), None)

  # Otherwise, pick a node that is not a target of any connection
  conns = FLOW.get("connections") or []
  target_ids = set()
  for c in conns:
      try:
          to = c.get("to") or {}
          node_id = to.get("node")
          if node_id:
              target_ids.add(node_id)
      except AttributeError:
          continue

  graph_root = next((n for n in active if n.get("id") not in target_ids), None)

  start = rooted or graph_root or active[0]
  START_CASE_ID = start.get("id")
  START_CASE = start
  return start

# Load flow from disk after all helpers (including _pick_start_case_for_today) are defined.
_load_flow_from_file()

def pick_row_index_for_case(case_node, user_text: str) -> int:
    """
    Given the case node and the user's reply, pick which row index to follow.
    Right now: choose the first row whose 'match' text appears in the reply (case-insensitive).
    If none matches, default to row 0.
    """
    text = (user_text or "").lower()
    for i, row in enumerate(case_node.get("rows", [])):
        match_str = (row.get("match") or "").lower()
        if match_str and match_str in text:
            return i
    return 0

def get_answer_node_for_case_row(case_id: str, row_index: int):
    """
    Look at connections: find the edge from this case row index to an answer node.
    """
    for c in connections:
        frm = c["from"]
        if frm["node"] == case_id and frm.get("index") == row_index:
            ans_id = c["to"]["node"]
            return nodes_by_id.get(ans_id)
    return None

def _record_choice(flag: str, case_id: str, choice_label: str):
    """
    Increment choice stats for analytics.
    """
    flag = flag or "FLOW"
    if flag not in CHOICE_STATS:
        CHOICE_STATS[flag] = {}
    case_stats = CHOICE_STATS[flag].setdefault(case_id, {})
    entry = case_stats.setdefault(choice_label or "(blank)", {"count": 0, "last_at": None})
    entry["count"] += 1
    entry["last_at"] = _now_iso()
    _save_stats(CHOICE_STATS)

def _twilio_client():
    if not (TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and TWILIO_FROM):
        return None, "Missing Twilio config: set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM"
    try:
        client = Client(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN)
        return client, None
    except Exception as e:
        return None, str(e)


@app.route("/api/send-twilio-sms", methods=["POST"])
def send_twilio_sms():
    """
    Simple outbound SMS helper for the editor's "Send Test SMS" button.
    Requires env vars: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM.
    Body: { phone: string, message: string }
    """
    client, err = _twilio_client()
    if err:
        return jsonify(ok=False, error=err), 500

    try:
        data = request.get_json(force=True) or {}
        raw_phone = (data.get("phone") or "").strip()
        message = (data.get("message") or "").strip()
        if not raw_phone or not message:
            return jsonify(ok=False, error="Missing phone or message"), 400

        phone = _normalize_phone(raw_phone)
        if not phone.startswith("+") or len(phone) < 10:
            return jsonify(ok=False, error="Invalid phone number; use E.164 like +15551234567"), 400
        if phone in UNSUBSCRIBED:
            return jsonify(ok=False, error="User has unsubscribed (STOP). Remove opt-out first."), 400

        # Support splitting markers in outbound preview sends for parity
        parts = _split_sms_segments(message)
        if not parts:
            parts = [message]

        sids = []
        for part in parts:
            send_kwargs = {
                "to": phone,
                "body": part
            }
            # Allow using a Messaging Service SID (starts with "MG") as the sender.
            if TWILIO_FROM.lower().startswith("mg"):
                send_kwargs["messaging_service_sid"] = TWILIO_FROM
            else:
                send_kwargs["from_"] = TWILIO_FROM

            msg = client.messages.create(**send_kwargs)
            sids.append(msg.sid)

        return jsonify(ok=True, sids=sids)
    except Exception as e:
        return jsonify(ok=False, error=str(e)), 500


@app.route("/api/stats", methods=["GET"])
def stats():
    return jsonify(ok=True, stats=CHOICE_STATS)


@app.route("/api/set-flow", methods=["POST"])
def set_flow():
    """
    Called from the Flow Editor when a JSON flow is imported.
    Keeps backend /sms logic in sync with whatever the user has loaded.
    """
    try:
        data = request.get_json(force=True) or {}
        if not isinstance(data, dict) or "nodes" not in data or "connections" not in data:
            return jsonify(ok=False, error="Payload must have 'nodes' and 'connections'"), 400

        # Update in-memory structures
        _load_flow_from_dict(data)

        # Persist so app.py can still boot from disk next time
        try:
            with open("flow.json", "w") as f:
                json.dump(data, f, indent=2)
        except Exception:
            # Non-fatal: backend flow is still updated in memory
            pass

        return jsonify(ok=True)
    except Exception as e:
        return jsonify(ok=False, error=str(e)), 500

@app.route("/sms", methods=["POST"])
def sms():
    from_number = request.form.get("From")
    incoming = (request.form.get("Body") or "").strip()

    resp = MessagingResponse()

    phone = _normalize_phone(from_number)
    text_lower = incoming.lower()

    # Handle opt-out
    if phone in UNSUBSCRIBED and not any(word in text_lower for word in OPTIN_WORDS):
        resp.message(f"You've already unsubscribed from {_get_flow_flag()}. Reply START to rejoin.")
        return str(resp)

    if any(word in text_lower for word in OPTOUT_WORDS):
        UNSUBSCRIBED[phone] = {
            "flag": _get_flow_flag(),
            "ended_at": _now_iso()
        }
        _save_unsubscribed(UNSUBSCRIBED)
        # Remove any active session
        SESSIONS.pop(from_number, None)
        resp.message(f"You've been unsubscribed from {_get_flow_flag()}. Reply START to rejoin.")
        return str(resp)

    if any(word in text_lower for word in OPTIN_WORDS):
        if phone in UNSUBSCRIBED:
            UNSUBSCRIBED.pop(phone, None)
            _save_unsubscribed(UNSUBSCRIBED)
        resp.message(f"You're re-subscribed to {_get_flow_flag()}.")
        # reset session so they restart the flow
        SESSIONS.pop(from_number, None)
        return str(resp)

    session = SESSIONS.get(from_number)

    # ---- First time we see this number → start flow with the case question ----
    if session is None:
        start_case = _pick_start_case_for_today()
        if not start_case:
            # No suitable Case for the current date/schedule.
            resp.message("Error: date not in range")
            return str(resp)

        SESSIONS[from_number] = {
            "stage": "waiting_case_response",
            "node": start_case.get("id")
        }

        msg_text = start_case.get("q") or start_case.get("text") or ""
        segments = _split_sms_segments(msg_text)
        if not segments:
            resp.message("No root Case message found for this flow.")
        else:
            for seg in segments:
                resp.message(seg)
        return str(resp)

    # ---- We already asked the case question and we are waiting for their reply ----
    if session["stage"] == "waiting_case_response":
        case_node = nodes_by_id[session["node"]]
        row_index = pick_row_index_for_case(case_node, incoming)
        ans_node = get_answer_node_for_case_row(case_node["id"], row_index)

        try:
            rows = case_node.get("rows", [])
            label = (rows[row_index].get("match") or rows[row_index].get("resp") or "").strip() if row_index < len(rows) else ""
            _record_choice(_get_flow_flag(), case_node.get("id") or "unknown_case", label)
        except Exception:
            pass

        if not ans_node:
            # Fallback if something’s miswired
            resp.message("Thanks for your reply! 💬")
            return str(resp)

        # Send the answer text (may be split into multiple messages)
        text_segments = _split_sms_segments(ans_node.get("text") or "")
        for seg in text_segments:
            resp.message(seg)

        # Then send the follow-up question / content (also splittable)
        follow_segments = _split_sms_segments(ans_node.get("followQ") or "")
        for seg in follow_segments:
            resp.message(seg)

        # Mark this session as done (you can expand later)
        SESSIONS[from_number] = {
            "stage": "done",
            "node": ans_node["id"]
        }
        return str(resp)

    # ---- Any further messages after the flow is 'done' ----
    resp.message("Thanks for your message! You've completed this flow. 👍")
    return str(resp)

if __name__ == "__main__":
    # run locally on port 5002 (to avoid conflicts with other tools using 5000)
    app.run(host="0.0.0.0", port=5002, debug=True)
