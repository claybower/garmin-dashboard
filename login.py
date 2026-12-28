"""One-time Garmin sign-in. setup.sh runs this for you.

The password goes straight to Garmin and is never saved. Only the session tokens are
kept, in ~/.garminconnect (readable by this Mac user only).
"""
from getpass import getpass

from garminconnect import Garmin

from store import TOKENS

print("\nSign in to Garmin Connect (your password won't show while you type)\n")
g = Garmin(
    email=input("Garmin email: ").strip(),
    password=getpass("Garmin password (type it once, nothing will show, then press Return): "),
    prompt_mfa=lambda: input("Code Garmin just sent you: ").strip(),
)
print("\nGot it. Checking with Garmin, please wait and don't type anything...")
try:
    g.login()
    g.client.dump(str(TOKENS))
except Exception as e:
    raise SystemExit(f"\nThat didn't work: {type(e).__name__}: {e}\n"
                     "If it says too many requests, wait an hour before trying again.")
print("\nSigned in. The dashboard will start pulling your data within a minute.\n")
