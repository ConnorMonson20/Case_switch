from twilio.rest import Client

# Replace with your Twilio sandbox credentials
ACCOUNT_SID = "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
AUTH_TOKEN = "your_auth_token"

client = Client(ACCOUNT_SID, AUTH_TOKEN)

message = client.messages.create(
    from_="+14155238886",   # your sandbox number (use what the console shows)
    to="+1MANAGERS_NUMBER",  # must be the same number that joined the sandbox
    body=(
        "Hi [Manager’s Name]! 👋\n\n"
        "This is the automated demo message from our health engagement flow.\n"
        "‘Hello! Did you know that for women, the years leading up to and post-menopause "
        "are some of the most important times to protect your heart?’ ❤️‍🩹"
    )
)

print("✅ Sent message SID:", message.sid)
