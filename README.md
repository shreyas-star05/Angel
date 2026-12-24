# Angel

A bold, playful to-do app for Android with alarms, voice notes and a private journal. Everything stays on the phone: the app has **no internet permission**, no account and no ads.

## Install on a phone
1. Open **Releases** in this repo and pick the newest "Angel build".
2. Download **Angel.apk** on the Android phone (Android 8 or newer) and open it.
3. Allow "Install unknown apps" for the browser if asked.

Every push to `main` builds a new APK automatically. A new build installs over the old one and keeps all data.

## What it does
| | |
|---|---|
| **Smart order** | Give each task a priority, a deadline and the time it needs. Angel puts the tasks in the best order, shows the top one in a big "Up next" card with its deadline, and lists the rest with the deadline beside each. A timeline view plans them inside "my day" hours and warns when something will run late. |
| **Quick add** | Type or say "Submit report Friday 5pm high priority takes 2 hours" and the deadline, priority and time fill themselves in. Hinglish works too: "kal shaam 6 baje". |
| **Alarms** | Real alarms that ring with the app closed and the phone locked, with Done and Snooze 10 min. They come back after a restart. Settings has a 10-second test and fixes for phones that kill background apps. |
| **Voice notes** | Speak and watch the words appear. Pauses to think are fine, the screen stays on, and it switches to the offline pack by itself when there's no internet. Then **Summarise** gives the gist, key points, to-dos (one tap adds them as tasks) and the dates mentioned. The summary is made on the phone, offline. |
| **Journal** | Locked with a password. Entries and journal photos are encrypted (AES-256-GCM, key from PBKDF2-SHA256). Moods, photos and voice typing. Locks itself when you leave. |
| **Photos** | Camera or gallery photos on tasks and journal entries. |
| **Backup** | Save one file with everything (the journal stays encrypted) and restore it on any phone. |

## How it is built
- `app/src/main/assets/www/` is the app's screens: plain HTML, CSS and JavaScript modules, no build step. Open `index.html?demo=1` from a local web server to try it in a browser.
- `app/src/main/java/com/angel/app/` is the Android side (Kotlin): the WebView host, alarms (`setAlarmClock` + a full-screen ringing page), the speech recogniser, camera and gallery, backup files.
- `ci/emulator-check.sh` runs on every push: it installs the test build on an Android 14 emulator, takes screenshots of every tab, rings a real alarm with the screen off, and runs voice typing against a pretend speech engine (`ci/voice-check.py`). Screenshots land on the `ci-results-emulator` branch.

## Credits
Open-source pieces bundled inside the app: [chrono](https://github.com/wanasit/chrono) for reading dates (MIT), [canvas-confetti](https://github.com/catdad/canvas-confetti) (ISC), [Lucide](https://lucide.dev) icons (ISC), and the Fredoka and Nunito fonts (SIL Open Font License). The alarm and speech code follows the approach tested in the Dusk Lab app.

Made by Shreyas.
