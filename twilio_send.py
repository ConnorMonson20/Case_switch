"""
Quick helper to send an SMS via Twilio to one or more phone numbers.

Prereqs:
- pip install twilio
- Export env vars: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
  (TWILIO_FROM must be your Twilio SMS-capable number or Messaging Service SID)

Usage:
  python3 twilio_send.py +15551234567 "Body text"
  python3 twilio_send.py +15551234567,+15559876543 "Body text"
"""

import os
import sys
from typing import List

from twilio.rest import Client


def get_env(name: str) -> str:
  val = os.getenv(name, "").strip()
  if not val:
    raise SystemExit(f"Missing env var: {name}")
  return val


def parse_numbers(raw: str) -> List[str]:
  nums = [n.strip() for n in raw.split(",") if n.strip()]
  if not nums:
    raise SystemExit("Provide at least one destination number (E.164, e.g., +15551234567)")
  return nums


def main():
  if len(sys.argv) < 3:
    print(__doc__)
    raise SystemExit("Usage: python3 twilio_send.py +15551234567 \"message text\"")

  to_arg = sys.argv[1]
  body = " ".join(sys.argv[2:]).strip()
  if not body:
    raise SystemExit("SMS body cannot be empty.")

  account_sid = get_env("TWILIO_ACCOUNT_SID")
  auth_token = get_env("TWILIO_AUTH_TOKEN")
  from_number = get_env("TWILIO_FROM")

  client = Client(account_sid, auth_token)
  numbers = parse_numbers(to_arg)

  for num in numbers:
    msg = client.messages.create(
      from_=from_number,
      to=num,
      body=body
    )
    print(f"✅ Sent to {num} — SID: {msg.sid}")


if __name__ == "__main__":
  main()

