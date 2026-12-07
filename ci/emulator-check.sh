#!/usr/bin/env bash
# Runs on the CI emulator: installs the test build, loads sample data, screenshots every tab,
# then sets a real alarm, turns the screen off and checks that the full-screen alarm appears.
set -uo pipefail
OUT=ci-out
mkdir -p "$OUT/screens"
PKG=com.angel.app.debug
ACT="$PKG/com.angel.app.MainActivity"
status=0

shot() { sleep "$2"; adb exec-out screencap -p > "$OUT/screens/$1.png"; }
go() { adb shell am start -n "$ACT" "$@" > /dev/null 2>&1; }

adb wait-for-device
adb install -r -g apks/AngelTest.apk > "$OUT/install.txt" 2>&1 || status=1
adb shell settings put system screen_off_timeout 600000 || true
adb logcat -c

go; shot 00-first-launch 10
go --ez demo true --es screen tasks; shot 01-tasks 14
go --es screen timeline; shot 02-timeline 4
go --es screen tasks; sleep 2
go --es screen newtask; shot 03-new-task 5
adb shell input keyevent KEYCODE_BACK; sleep 2
go --es screen note; shot 04-voice-note 5
adb shell input keyevent KEYCODE_BACK; sleep 2
go --es screen voice; shot 05-voice 3
go --es screen journal; shot 06-journal 4
go --es screen settings; shot 07-settings 4
adb shell input keyevent KEYCODE_BACK; sleep 2
adb shell cmd uimode night yes; sleep 4
go --es screen tasks; shot 08-tasks-dark 4
adb shell cmd uimode night no; sleep 4

# A real alarm, 20 seconds from now, with the app in the background and the screen off.
go --ei test_alarm 20 --es screen tasks; sleep 3
adb shell dumpsys alarm | grep -B2 -A8 "$PKG" | head -80 > "$OUT/alarm-scheduled.txt" || true
# Two alarms expected: the test alarm, and the sample task's alarm set from the page through the bridge.
n=$(grep -c "com.angel.app.action.FIRE" "$OUT/alarm-scheduled.txt" || true)
echo "alarms scheduled by Angel: $n" >> "$OUT/checks.txt"
if [ "${n:-0}" -lt 2 ]; then echo "Task alarm from the page was not scheduled" >> "$OUT/problems.txt"; fi
adb shell input keyevent KEYCODE_HOME; sleep 1
adb shell input keyevent KEYCODE_SLEEP; sleep 32
shot 09-alarm-ringing 0
adb shell dumpsys notification --noredact | grep -B2 -A30 "pkg=$PKG" | head -150 > "$OUT/notification.txt" || true
adb shell dumpsys power | grep -E "mWakefulness=|mHoldingDisplaySuspendBlocker" > "$OUT/power.txt" || true
adb shell dumpsys activity activities | grep -E "AlarmActivity|topResumedActivity" | head -10 > "$OUT/activities.txt" || true

adb logcat -d > "$OUT/logcat-full.txt" 2>/dev/null || true
grep -E "AngelWeb|Angel|AndroidRuntime|FATAL" "$OUT/logcat-full.txt" | tail -300 > "$OUT/logcat.txt" || true
grep -o "\[angel\][^\"]*" "$OUT/logcat-full.txt" | head -5 >> "$OUT/checks.txt" || true
if grep -q "FATAL EXCEPTION" "$OUT/logcat-full.txt"; then status=1; fi
if grep -q "AlarmActivity" "$OUT/activities.txt"; then echo "full-screen alarm shown: yes" >> "$OUT/checks.txt"; else echo "Full-screen alarm did not show" >> "$OUT/problems.txt"; fi
exit $status
