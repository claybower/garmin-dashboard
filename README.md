# Garmin Dashboard

A dark, simple dashboard for your own Garmin data, plus an iPhone widget. Free, and your data stays on your Mac.

<p>
  <img src="docs/today.jpg" width="31%" alt="Today screen with a training readiness ring, sleep, HRV, resting heart rate and stress">
  <img src="docs/sleep.jpg" width="31%" alt="Sleep screen with sleep stages and time asleep by night">
  <img src="docs/training.jpg" width="31%" alt="Training screen with weekly training time and weight lifted">
</p>

<img src="docs/widget.png" width="60%" alt="iPhone widget previews with rings for sleep, readiness and steps">

*All screenshots use made-up data. The widget picture is a preview, so yours may look slightly different.*

- **Today:** training readiness, sleep, HRV, resting heart rate, stress, steps
- **Sleep:** stages, score and trends
- **Training:** weekly time, weight lifted, training load, every workout
- **Trends:** 7, 30 and 90 days of recovery, weight and VO2 max
- **Friends (optional):** see your friends' latest recovery, sleep, steps and workouts

## What you need

- A Mac
- A Garmin watch that syncs with the Garmin Connect app
- [Python 3.12 or newer](https://www.python.org/downloads/)

## Set it up

1. Click the green **Code** button above, then **Download ZIP**, and open the ZIP.
2. Move the `garmin-dashboard-main` folder to your **home folder** (in Finder: Go > Home). It can't run from Desktop, Documents or Downloads, because macOS blocks background programs there.
3. Open **Terminal**, paste this and press Return:

```bash
cd ~/garmin-dashboard-main && bash setup.sh
```

4. Sign in with your Garmin account. Your password stays invisible while you type.

The dashboard opens at [localhost:8799](http://localhost:8799). The first download of your last 90 days takes a few minutes. After that it updates every 20 minutes while your Mac is awake.

**Just want to look first?** This runs it with made-up data, no Garmin account needed:

```bash
cd ~/garmin-dashboard-main && bash setup.sh demo
```

## Put it on your iPhone

Setup copies a private link. Open it in **Safari** on your iPhone, on the same Wi-Fi as your Mac, then tap **Share > Add to Home Screen**.

## Add the iPhone widget (optional)

1. Install [Scriptable](https://apps.apple.com/app/scriptable/id1405459188) (free) on your iPhone and open it once. Your Mac and iPhone need the same iCloud account, with iCloud Drive on.
2. Run `bash setup.sh` on your Mac again. It adds a script called **Garmin** to Scriptable.
3. Open Scriptable, tap **Garmin**, and allow local network access if your iPhone asks.
4. On your Home Screen, add a **medium Scriptable widget**, tap it while the icons wiggle, and set **Script** to **Garmin**. It works on the Lock Screen too.

For the round Lock Screen widget, type `sleep` or `steps` as the **Parameter** to show those instead of readiness.

The widget updates on your home Wi-Fi while your Mac is awake. Anywhere else, it shows the last numbers it got.

## Friends (optional)

If a friend sends you an invite, open the **Friends** tab, paste it, type a name and pick what to share. Everyone in a group sees each other's latest numbers. You can change what you share or leave at any time, and leaving deletes your numbers from the group.

Numbers update while your Mac is awake. Each friend's card shows when their watch last synced.

**Start your own group:** each group runs on its owner's own small [Vercel](https://vercel.com) project, so you need to be comfortable setting one up. Deploy the `friends-server` folder, connect an Upstash Redis database, and set `OWNER_CODE` to a long random secret. Then join with `https://your-project.vercel.app/YOUR_OWNER_CODE`. Keep that link to yourself: it makes whoever uses it an owner. The Friends tab then gives you a separate invite to send to friends.

## Privacy

- Your password goes to Garmin and is never saved. The sign-in session is kept in `~/.garminconnect` on your Mac.
- Your health data is saved in this folder (`garmin.db`). It isn't sent to me or anyone else, unless you join a friends group.
- If you join one, only your name and the latest numbers you ticked are sent, to the group's owner's server. Everyone in the group can see them, and the owner can read what's stored. No history, locations or workout names are sent.
- **Don't share your private link, `access-key.txt`, `garmin.db` or `widget/Garmin.js`.** They open or contain your health data.
- It uses plain HTTP, so only use it on Wi-Fi you trust, and never open port 8799 to the internet.

## If something goes wrong

Open Terminal and run `cd ~/garmin-dashboard-main` first, then the command from the table.

| Problem | Try this |
|---|---|
| Garmin says too many requests | Wait an hour, then run `bash setup.sh login` |
| You're signed out | `bash setup.sh login` |
| It stopped getting new data | `./.venv/bin/python -m pip install -U garminconnect`, then `bash setup.sh` |
| You moved the folder | `bash setup.sh` |
| The widget is empty | Tap **Garmin** in Scriptable on your home Wi-Fi |

To turn it off, run `bash setup.sh off`. To remove everything, delete this folder and `~/.garminconnect` afterwards.

**Windows or Linux:** there's no installer, and I haven't tested it. If you know Python: create a virtual environment, install `requirements.txt`, then run `login.py` and `server.py`.

## Good to know

This is a personal project. It isn't made by, connected to or approved by Garmin. It uses the unofficial [garminconnect](https://github.com/cyberjunky/python-garminconnect) library, so a change on Garmin's side can break it, and you use it at your own risk. It isn't medical advice.

[MIT License](LICENSE)
