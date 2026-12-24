"""Drives Angel's voice typing on the emulator with the pretend speech engine (app/src/debug). Run after emulator-check.sh."""
import json, pathlib, re, subprocess, sys, time, urllib.request
import websocket  # pip install websocket-client
PKG = 'com.angel.app.debug'; ACT = f'{PKG}/com.angel.app.MainActivity'
OUT = pathlib.Path('ci-out'); (OUT / 'screens').mkdir(parents=True, exist_ok=True); results = []
def adb(*a, raw=False):
    r = subprocess.run(['adb', *a], capture_output=True, timeout=120); return r.stdout if raw else r.stdout.decode(errors='replace').strip()
sh = lambda c: adb('shell', c)
def shot(n): (OUT / 'screens' / f'{n}.png').write_bytes(adb('exec-out', 'screencap', '-p', raw=True))
def check(name, good, detail=''):
    results.append(bool(good)); line = f"{'PASS' if good else 'FAIL'} {name} {str(detail)[:300]}"; print(line, flush=True)
    with open(OUT / 'voice.txt', 'a') as f: f.write(line + '\n')
def until(f, secs=15):
    end = time.time() + secs
    while time.time() < end:
        v = f()
        if v: return v
        time.sleep(.3)
class Page:
    def __init__(s):
        for _ in range(40):
            pid = sh(f'pidof {PKG}')
            if pid:
                adb('forward', 'tcp:9223', f'localabstract:webview_devtools_remote_{pid.split()[0]}')
                try:
                    t = json.load(urllib.request.urlopen('http://127.0.0.1:9223/json', timeout=5))
                    if t: s.ws = websocket.create_connection(t[0]['webSocketDebuggerUrl'], suppress_origin=True, timeout=60); s.n = 0; return
                except Exception as e: print('waiting', e)
            time.sleep(1.5)
        raise SystemExit('no page')
    def js(s, code):
        s.n += 1; s.ws.send(json.dumps({'id': s.n, 'method': 'Runtime.evaluate', 'params': {'expression': code, 'returnByValue': True, 'awaitPromise': True, 'userGesture': True}}))
        while True:
            m = json.loads(s.ws.recv())
            if m.get('id') == s.n:
                r = m['result']; return 'JS ERROR ' + json.dumps(r['exceptionDetails'])[:300] if 'exceptionDetails' in r else r['result'].get('value')
awake = lambda: re.findall(r"SCREEN_BRIGHT_WAKE_LOCK +'WindowManager[^\n]*", sh('dumpsys power'))
def flags():
    name, out = '', []
    for l in sh('dumpsys window windows').splitlines():
        if re.search(r'Window #\d+ Window\{', l): name = l.strip()[:120]
        elif 'KEEP_SCREEN_ON' in l or 'mHoldScreenWindow' in l: out.append(name + ' :: ' + l.strip()[:160])
    return out
sh('input keyevent WAKEUP'); print('before anything', awake(), flags(), sh('settings get global stay_on_while_plugged_in')); sh('wm dismiss-keyguard'); sh(f'am force-stop {PKG}'); sh('logcat -c')
sh(f'am start -W -n {ACT}'); time.sleep(5); print('plain start', awake(), flags()); sh(f'am force-stop {PKG}'); time.sleep(1); print('stopped', awake(), flags())
sh(f'am start -W -n {ACT} --ez demo true --es screen voice --es fake_speech long'); p = Page(); time.sleep(6)
def scene(name, tab='voice'):
    sh(f'am start -n {ACT} --es screen {tab} --es fake_speech {name}'); time.sleep(1.5); sh('logcat -c')
def text(sel): return p.js(f"document.querySelector('{sel}')?.textContent.trim() ?? null")
def tap(sel): return p.js(f"(()=>{{const e=document.querySelector('{sel}'); if(!e) return false; e.click(); return true}})()")
starts = lambda: len(re.findall('FakeSpeech.*start scene', sh('logcat -d -s FakeSpeech')))
heard = lambda: text('.recorder #tx') or ''
status = lambda: text('.recorder #stt span')
def record(name): scene(name); tap('[data-act=record]'); time.sleep(.6)
def done():
    tap('.recorder [data-stop]'); until(lambda: not p.js("!!document.querySelector('.recorder')"), 6); time.sleep(1)
    v = p.js("document.querySelector('textarea#tx')?.value ?? null"); p.js("window.Angel.back()"); time.sleep(1.2); return v
def discard():
    p.js("document.querySelector('.recorder')?.querySelector('[data-x]').click()"); time.sleep(.7)
    p.js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Discard')?.click()"); time.sleep(.9)
WANT = 'I went to the market today and bought mangoes. Remind me to call Mom tomorrow.'
try:
    record('long'); ok = until(lambda: 'tomorrow' in heard()); shot('10-listening'); check('one long session: words arrive', ok, heard()); check('pauses do not restart it', starts() == 1, starts())
    v = done(); check('pieces join into sentences', v == WANT, v)
    record('short'); ok = until(lambda: 'tomorrow' in heard()); check('an engine that stops at pauses is started again', ok and starts() >= 4, starts()); v = done(); check('same text from it, nothing twice', v == WANT, v)
    record('refuse'); ok = until(lambda: 'anyway' in heard()); check('engine that refuses long sessions still works', ok, heard()); discard()
    record('offline'); ok = until(lambda: 'Offline works' in heard()); check('without internet it switches to the offline pack', ok, heard()); discard()
    record('dead'); ok = until(lambda: status() == 'Stopped', 12); shot('11-no-internet'); check('no internet and no pack: it says so instead of pretending to listen', ok, status()); check('the message tells what to do', 'offline speech pack' in (p.js('document.body.innerText') or '')); discard()
    record('mumble'); ok = until(lambda: 'no words' in (status() or '')); shot('12-hint'); check('sound but no words: a hint appears', ok, status()); discard()
    record('late'); until(lambda: 'last' in heard()); v = done(); check('last words after Done are kept, once', v == 'These are my last words.', v)
    record('long'); until(lambda: 'market' in heard()); tap('.recorder [data-pause]'); time.sleep(.15); tap('.recorder [data-pause]'); n = heard(); ok = until(lambda: heard().count('mangoes') >= 1 and heard().count('tomorrow') >= 1, 12)
    check('pause then play at once: the new session is heard', ok and status() == 'Listening…', (status(), heard()))
    sh('input keyevent HOME'); time.sleep(3); sh(f'am start -n {ACT}'); time.sleep(2); check('leaving the app pauses it and says so', 'Paused' in (status() or ''), status())
    b = heard(); tap('.recorder [data-pause]'); ok = until(lambda: len(heard()) > len(b) + 20, 12); check('play goes on after coming back', ok); discard()
    scene('short', 'newtask'); time.sleep(1); tap('#tmic'); ok = until(lambda: 'mangoes' in (p.js("document.querySelector('#tt')?.value || ''") or ''), 12); check('task mic waits through short pauses', ok, p.js("document.querySelector('#tt')?.value")); shot('13-task-mic')
    # the page's debugger keeps the screen on by itself, so it is unplugged for this part
    def unplugged(want):
        p.ws.close(); return bool(until(lambda: bool(awake()) == want, 12))
    time.sleep(4); off = unplugged(False); p = Page(); record('long'); time.sleep(1); on = unplugged(True); p = Page(); done(); off2 = unplugged(False); p = Page()
    check('screen may switch off before listening', off); check('screen stays on while listening', on); check('screen may switch off again after', off2, awake())
except Exception as e: check('the check ran to the end', False, repr(e)); shot('19-stuck')
log = adb('logcat', '-d'); (OUT / 'voice-logcat.txt').write_text('\n'.join(l for l in log.splitlines() if re.search('Angel|FakeSpeech|AndroidRuntime|SpeechRecog', l))[-60000:]); check('no crash', 'FATAL EXCEPTION' not in log)
print(f'{sum(results)} of {len(results)} voice checks passed'); sys.exit(0 if all(results) else 1)
