#!/usr/bin/env bash
# 에뮬레이터 검증: (1) 릴리스 APK 설치·실행·dex 검증, (2) 테스트 APK로 파일 선택창 → 선택 → JS 수신까지
set -u
PKG=com.rentmanager.app
OUT=emu-out; mkdir -p $OUT
fail=0
note(){ echo "== $*"; }
ui(){
  rm -f $OUT/ui.xml
  for i in 1 2 3 4 5 6; do
    adb shell uiautomator dump /sdcard/ui.xml > $OUT/dump-log.txt 2>&1
    adb pull /sdcard/ui.xml $OUT/ui.xml >/dev/null 2>&1
    [ -s $OUT/ui.xml ] && return 0
    cat $OUT/dump-log.txt | head -3; sleep 3
  done
  return 1
}
shot(){ adb exec-out screencap -p > "$OUT/$1.png" 2>/dev/null; }
# 텍스트(부분 일치)가 있는 노드의 중심 좌표로 탭. 성공 0
tap_text(){
  ui
  xy=$(python3 - "$1" <<'PY'
import sys,re,xml.etree.ElementTree as ET
t=sys.argv[1]
try: root=ET.parse('emu-out/ui.xml').getroot()
except Exception: sys.exit(1)
for n in root.iter('node'):
    if t in (n.get('text') or '') or t in (n.get('content-desc') or ''):
        m=re.findall(r'\d+',n.get('bounds'))
        x1,y1,x2,y2=map(int,m); print((x1+x2)//2,(y1+y2)//2); sys.exit(0)
sys.exit(1)
PY
  ) || return 1
  note "tap '$1' at $xy"; adb shell input tap $xy; return 0
}
has_text(){ ui; grep -q "$1" $OUT/ui.xml; }
# 소프트웨어 렌더링 에뮬레이터는 첫 실행이 느리므로 고정 sleep 대신 최대 $2 초까지 기다린다.
wait_text(){ local t=0; while [ $t -lt ${2:-60} ]; do ui && grep -q "$1" $OUT/ui.xml && return 0; sleep 3; t=$((t+3)); done; return 1; }
wait_top(){ local t=0; while [ $t -lt ${1:-60} ]; do top | grep -q "$PKG" && return 0; sleep 3; t=$((t+3)); done; return 1; }
dump_texts(){ python3 - <<'PY'
import xml.etree.ElementTree as ET
try:
    for n in ET.parse('emu-out/ui.xml').getroot().iter('node'):
        v=(n.get('text') or '')+'|'+(n.get('content-desc') or '')
        if v.strip('|'): print('   screen:',v[:120])
except Exception as e: print('   parse fail',e)
PY
}
top(){ adb shell dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -2; }

note "1) release APK"
adb install -r out/signed/rent-aligned-signed.apk || fail=1
# 앱이 죽었는지 로그에서 찾는다. "UiAutomation" 스레드는 화면을 읽는 uiautomator 도구의 것(앱에는 없음)이라, 그 도구가 끝나다 죽은 줄만 뺀다
crashes(){ grep -E "$@" | grep -vE "FATAL EXCEPTION: UiAutomation"; }
adb logcat -c
adb shell am start -n $PKG/.MainActivity
sleep 10
adb shell pidof $PKG >/dev/null || { echo "FAIL: app not running"; fail=1; }
adb logcat -d > $OUT/logcat-release.txt
if crashes "FATAL EXCEPTION|VerifyError|NoClassDefFoundError|Rejecting class" $OUT/logcat-release.txt; then echo "FAIL: crash/verify error"; fail=1; fi
note "dex verify"; adb shell cmd package compile -m verify -f $PKG | tee $OUT/verify.txt
grep -qi "success" $OUT/verify.txt || { echo "FAIL: dex verify"; fail=1; }
shot release

note "2) file chooser (test APK)"
python3 - <<'PY'
import zlib,struct
w=h=64; raw=b''.join(b'\x00'+bytes([30,120,200])*w for _ in range(h))
def ch(t,d): c=struct.pack('>I',len(d))+t+d; return c+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
open('emu-out/test.png','wb').write(b'\x89PNG\r\n\x1a\n'+ch(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+ch(b'IDAT',zlib.compress(raw))+ch(b'IEND',b''))
PY
adb push $OUT/test.png /sdcard/Download/test.png >/dev/null
adb push $OUT/test.png /sdcard/Pictures/test.png >/dev/null
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/test.png >/dev/null
adb shell content call --uri content://media/external_primary --method scan_volume --arg external_primary 2>&1 | head -2
adb shell content call --uri content://media --method scan_volume --arg external_primary 2>&1 | head -2
sleep 5
adb shell content query --uri content://media/external/images/media --projection _display_name 2>&1 | head -5
adb install -r out-test/signed/rent-aligned-signed.apk || fail=1
# 고르는 동안 시스템이 앱을 종료하면(예: 앱이 쓰는 글꼴 제공자인 Play 서비스가 재시작될 때 함께 종료) 고른 결과를 받을 화면이 사라진다.
# 그 종료가 로그에 남은 경우에만 단계를 처음부터 다시 한다(최대 3회). 앱 충돌이나 그냥 전달되지 않은 경우는 그대로 실패다.
# $1 = 단계에서 받은 로그 파일. 로그는 단계마다 비우므로 이 앱의 어느 pid 든 이번 단계의 것이다 (시작 직후 종료되면 pid 를 적기 전에 죽는다)
system_killed(){ grep -qE "ActivityManager: Killing [0-9]+:$PKG/.*depends on provider" "$1" && ! grep -A2 "FATAL EXCEPTION" "$1" | grep -q "Process: $PKG"; }
pick_step(){
adb logcat -c
adb shell am force-stop $PKG
adb shell am start -n $PKG/.MainActivity
wait_top 60 || echo "WARN: app not on top after 60s"
sleep 3
read W H <<< "$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1 | tr x ' ')"
note "screen ${W}x${H}; tapping WebView test bar"
PID0=$(adb shell pidof $PKG | tr -d '\r')
adb shell input tap $((W/2)) $((H/4))
sleep 4; shot picker; top | tee $OUT/top.txt
if grep -q "rentmanager" $OUT/top.txt; then echo "FAIL: picker did not open"; fail=1; fi
ui; cp $OUT/ui.xml $OUT/ui-picker.xml
note "picker texts"; python3 - <<'PY'
import xml.etree.ElementTree as ET
try:
    for n in ET.parse('emu-out/ui.xml').getroot().iter('node'):
        v=(n.get('text') or '')+'|'+(n.get('content-desc') or '')+'|'+(n.get('resource-id') or '')
        if v.strip('|'): print('  ',v)
except Exception as e: print('parse fail',e)
PY
# 파일 선택 시도 (이름이 안 보이면 Downloads 로 이동 후 재시도)
pick_tile(){  # test.png 타일의 지정 비율 위치를 탭. $1=x비율(%) $2=y비율(%)
  ui
  xy=$(python3 - "$1" "$2" <<'PY'
import sys,re,xml.etree.ElementTree as ET
fx,fy=int(sys.argv[1])/100,int(sys.argv[2])/100
try: root=ET.parse('emu-out/ui.xml').getroot()
except Exception: sys.exit(1)
for n in root.iter('node'):
    if (n.get('content-desc') or '').startswith('test.png') or (n.get('text') or '').startswith('test.png'):
        x1,y1,x2,y2=map(int,re.findall(r'\d+',n.get('bounds')))
        print(x1+int((x2-x1)*fx),y1+int((y2-y1)*fy)); sys.exit(0)
sys.exit(1)
PY
  ) || return 1
  note "tap tile at $xy (${1}%,${2}%)"; adb shell input tap $xy
}
for pos in "20 20" "80 80" "80 20" "20 80" "50 90"; do
  top | grep -q documentsui || break
  pick_tile $pos || { echo "WARN: tile not found"; break; }
  sleep 4
  if top | grep -q photos; then note "preview opened, going back"; adb shell input keyevent KEYCODE_BACK; sleep 3; fi
done
# 사진을 읽어 JS 로 넘기고 공유창이 뜨기까지 느린 에뮬레이터는 오래 걸린다: 고정 시간 대신 최대 60초까지 기다린다
for i in $(seq 1 20); do top | grep -Eqi "chooser|resolver|intentresolver" && break; sleep 3; done
shot after
top | tee $OUT/top-final.txt
# 다음 단계가 로그를 지우므로 실패 원인을 알 수 있게 여기서 남긴다
adb logcat -d > $OUT/logcat-picker.txt
echo "   app pid: before=$PID0 after=$(adb shell pidof $PKG | tr -d '\r')"
grep -E "ActivityTaskManager|ActivityManager: (Kill|Process|Start proc)|lowmemorykiller|chromium|SecurityException" $OUT/logcat-picker.txt | grep -E "rentmanager|documentsui|lowmemory|chromium|Security" | tail -25 | cut -c1-240
}
for try in 1 2 3; do
  pick_step
  grep -Eqi "chooser|resolver|intentresolver" $OUT/top-final.txt && break
  grep -qE "ActivityManager: Killing [0-9]+:$PKG/.*depends on provider" $OUT/logcat-picker.txt || break
  grep -A2 "FATAL EXCEPTION" $OUT/logcat-picker.txt | grep -q "Process: $PKG" && { echo "FAIL: crash in picker step"; fail=1; break; }
  echo "NOTE: system killed the app while the picker was open (try $try), running the step again"
done
if grep -Eqi "chooser|resolver|intentresolver" $OUT/top-final.txt; then echo "PASS: file delivered to WebView (JS called Android.share with test.png)"; else echo "FAIL: file not delivered"; fail=1; fi
shot final

note "2-2) 파일로 저장 (CREATE_DOCUMENT → 내용 쓰기 → window.__saved)"
# 앞 단계가 연 공유 창은 앱을 강제 종료해도 남아 앱을 가릴 수 있다: 닫힌 것을 확인하고 넘어간다
for i in $(seq 1 10); do top | grep -Eqi "chooser|resolver" || break; adb shell input keyevent KEYCODE_BACK; sleep 2; done
top | grep -Eqi "chooser|resolver" && echo "WARN: share sheet still open"
save_step(){
adb shell rm -f /sdcard/Download/ll-save-test.json
adb shell am force-stop $PKG
adb logcat -c
adb shell am start -n $PKG/.MainActivity
wait_top 60 || echo "WARN: app not on top after 60s"
sleep 3; PID0=$(adb shell pidof $PKG | tr -d '\r')
adb shell input tap $((W/2)) $((H*85/100))
sleep 5; shot save-picker
tap_text "SAVE" || tap_text "Save" || tap_text "저장" || { echo "WARN: save button not found"; dump_texts; }
# 화면 글자는 WebView 접근성 트리에 늦게 반영될 수 있어, 콘솔 로그로 콜백을 확인한다
saved=0
for i in $(seq 1 15); do
  adb logcat -d | grep -q "LL-SAVED:ok" && { saved=1; break; }
  sleep 2
  # 느린 에뮬레이터는 첫 터치를 놓치기도 한다: 저장 화면이 아직 떠 있으면 다시 누른다
  if top | grep -q documentsui; then tap_text "SAVE" || tap_text "Save" || true; fi
done
shot saved
adb logcat -d > $OUT/logcat-save.txt
adb shell cat /sdcard/Download/ll-save-test.json > $OUT/saved.json 2>&1
}
for try in 1 2 3; do
  save_step
  [ $saved = 1 ] && break
  system_killed $OUT/logcat-save.txt || break
  echo "NOTE: system killed the app while the save screen was open (try $try), running the step again"
done
if grep -q '"hello":"월세"' $OUT/saved.json && [ $saved = 1 ]; then echo "PASS: file saved with content"; else echo "FAIL: file save"; cat $OUT/saved.json; dump_texts; fail=1; fi

note "2-3) 자동 백업 폴더 (OPEN_DOCUMENT_TREE → 파일 쓰기 → 지우기)"
folder_step(){
adb shell am force-stop $PKG
adb shell rm -rf /sdcard/Download/llauto
adb logcat -c
adb shell am start -n $PKG/.MainActivity
wait_top 60 || echo "WARN: app not on top after 60s"
sleep 3; PID0=$(adb shell pidof $PKG | tr -d '\r')
adb shell input tap $((W/2)) $((H*65/100))
sleep 6; shot folder-picker; ui; dump_texts
# 다운로드 폴더 자체는 안드로이드가 막으므로 그 안에 새 폴더를 만들어 고른다
if ! grep -qi "use this folder" $OUT/ui.xml || grep -qi "can.t use this folder" $OUT/ui.xml; then
  tap_text "CREATE NEW FOLDER" || tap_text "Create new folder" || tap_text "New folder" || true
  sleep 3; adb shell input text llauto; sleep 1; tap_text "OK" || true; sleep 4
fi
shot folder-ready
tap_text "USE THIS FOLDER" || tap_text "Use this folder" || { echo "WARN: use button not found"; dump_texts; }
sleep 3; tap_text "ALLOW" || tap_text "Allow" || { echo "WARN: allow button not found"; dump_texts; }
for i in $(seq 1 20); do adb logcat -d | grep -q "LL-FOLDER:" && break; sleep 2; done
adb logcat -d > $OUT/logcat-folder.txt
grep -o "LL-FOLDER:.*" $OUT/logcat-folder.txt | head -2
}
for try in 1 2 3; do
  folder_step
  grep -q "LL-FOLDER:" $OUT/logcat-folder.txt && break
  system_killed $OUT/logcat-folder.txt || break
  echo "NOTE: system killed the app while the folder screen was open (try $try), running the step again"
done
if grep -q "LL-FOLDER:wrote=true,deleted=true" $OUT/logcat-folder.txt; then echo "PASS: folder backup written, old file deleted"; else echo "FAIL: folder backup"; shot folder-fail; ui; dump_texts; fail=1; fi

note "3) AI 비서 인텐트 (rentmanager://assistant) — 콜드 스타트 / 웜 스타트"
# 데이터가 없는 앱이므로 "없는 호실" 안내 화면이 뜨면 인텐트→네이티브→JS 브릿지→처리→렌더 전체 경로가 동작한 것이다.
mkcmd(){ python3 - "$1" "$2" <<'PY'
import sys,json,time,urllib.parse
c={"v":1,"id":sys.argv[1],"ts":int(time.time()*1000),"op":"record_payment","room":sys.argv[2],"amount":450000}
print('rentmanager://assistant?cmd='+urllib.parse.quote(json.dumps(c,separators=(',',':')),safe=''))
PY
}
adb install -r out/signed/rent-aligned-signed.apk || fail=1
adb shell am force-stop $PKG
adb logcat -c
adb shell am start -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d "$(mkcmd cold-1 777)" -p $PKG
wait_text "찾을 수 없어요" 90; shot assistant-cold
if grep -q "777" $OUT/ui.xml && grep -q "찾을 수 없어요" $OUT/ui.xml; then echo "PASS: cold-start assistant intent handled"; else echo "FAIL: cold-start assistant intent not handled"; top; dump_texts; fail=1; fi
adb shell am start -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d "$(mkcmd warm-2 888)" -p $PKG
wait_text "888" 90; shot assistant-warm
if grep -q "888" $OUT/ui.xml && ! grep -q "777" $OUT/ui.xml; then echo "PASS: warm-start assistant intent handled (replaced previous)"; else echo "FAIL: warm-start assistant intent not handled"; dump_texts; fail=1; fi
# 같은 id 재전송은 무시되어야 한다 (재시작 시 재실행 방지)
adb shell am start -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d "$(mkcmd warm-2 999)" -p $PKG
sleep 3; ui
if grep -q "999" $OUT/ui.xml; then echo "FAIL: duplicate id was processed"; fail=1; else echo "PASS: duplicate id ignored"; fi
# 잘못된 URI(불투명 URI)로도 앱이 죽지 않아야 한다
adb shell am start -n $PKG/.MainActivity -a android.intent.action.VIEW -d "rentmanager:opaque"
sleep 3
adb shell pidof $PKG >/dev/null || { echo "FAIL: app died on malformed intent"; fail=1; }
adb logcat -d > $OUT/logcat-assistant.txt
if crashes "FATAL EXCEPTION|VerifyError" $OUT/logcat-assistant.txt; then echo "FAIL: crash during assistant intents"; fail=1; fi

# 앱 아이콘 바로가기: 등록돼 있고, 누르면 납부 화면이 열린다
if adb shell dumpsys shortcut | grep -A400 "$PKG" | grep -q "id=unpaid"; then echo "PASS: shortcuts registered"; else echo "FAIL: shortcuts not registered"; fail=1; fi
adb shell am start -n $PKG/.MainActivity -a android.intent.action.VIEW -d "rentmanager://assistant?cmd=%7B%22shortcut%22%3A%22unpaid%22%7D"
if wait_text "납부 내역" 90; then echo "PASS: shortcut opened payments"; else echo "FAIL: shortcut did not open payments"; dump_texts; fail=1; fi

# 백그라운드 입력(rentmanager://assistant-bg): 투명 화면(AssistantActivity)이 떠서 처리하고 스스로 닫혀야 한다
mkbg(){ python3 - "$1" <<'PY'
import sys,json,time,urllib.parse
c={"v":1,"id":sys.argv[1],"ts":int(time.time()*1000),"op":"record_payment","auto":True,"bg":True,"room":"777","amount":450000}
print('rentmanager://assistant-bg?cmd='+urllib.parse.quote(json.dumps(c,separators=(',',':')),safe=''))
PY
}
adb shell am start -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d "$(mkbg bg-1)" -p $PKG
sleep 3
if adb shell dumpsys activity activities | grep -q "AssistantActivity"; then echo "OK: AssistantActivity started"; else echo "WARN: AssistantActivity not found in 3s (may have already finished)"; fi
sleep 9
if adb shell dumpsys activity activities | grep -q "AssistantActivity"; then echo "FAIL: AssistantActivity did not close itself"; fail=1; else echo "PASS: AssistantActivity closed itself"; fi
adb logcat -d | crashes "FATAL EXCEPTION|VerifyError" && { echo "FAIL: crash in assistant-bg"; fail=1; }

note "3-2) 비서 직접 저장 — 호실 추가 → 입주 → 계약서 → 퇴실이 투명 화면만으로 저장된다"
mkop(){ python3 - "$1" "$2" <<'PY'
import sys,json,time,urllib.parse
c={"v":1,"id":sys.argv[1],"ts":int(time.time()*1000),"auto":True,"bg":True}; c.update(json.loads(sys.argv[2]))
print('rentmanager://assistant-bg?cmd='+urllib.parse.quote(json.dumps(c,separators=(',',':')),safe=''))
PY
}
# 3-2-가) 릴리스 APK: 비서가 맡기지 않은 명령(다른 앱이 보낸 인텐트)은 저장하지 않고, shell 은 명령을 맡길 수 없다
adb shell am start -W -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d "$(mkop evil-1 '{"op":"add_room","room":"666","building":"EVIL"}')" -p $PKG >/dev/null
sleep 9
if adb shell "content call --uri content://com.rentmanager.app.assistant --method approve --arg '{}'" 2>&1 | grep -q "error=forbidden"; then echo "PASS: approve is assistant-only"; else echo "FAIL: approve answered a non-assistant caller"; fail=1; fi
adb shell am force-stop $PKG; adb shell am start -n $PKG/.MainActivity >/dev/null
if wait_text "처음 시작하기" 90 && ! grep -q "666" $OUT/ui.xml; then echo "PASS: unapproved command was not saved"; else echo "FAIL: unapproved command changed data"; dump_texts; fail=1; fi

# 3-2-나) shell 을 비서로 보는 시험용 APK: 맡긴 명령은 저장된다 (인텐트에는 내용 없이 id 만 보낸다)
adb install -r out-approve/signed/rent-aligned-signed.apk || fail=1
mkpair(){ python3 - "$1" "$2" <<'PY'
import sys,json,time,urllib.parse
h={"v":1,"id":sys.argv[1],"ts":int(time.time()*1000),"auto":True}; full=dict(h); full.update(json.loads(sys.argv[2])); h["bg"]=True
print(json.dumps(full,separators=(',',':')))
print('rentmanager://assistant-bg?cmd='+urllib.parse.quote(json.dumps(h,separators=(',',':')),safe=''))
PY
}
i=0
for body in '{"op":"add_room","room":"505","building":"CI"}' '{"op":"move_in","room":"505","name":"Tenant","rent":300000,"deposit":1000000,"start":"2026-01-10"}' '{"op":"contract_doc","room":"505","landlord":"Owner"}' '{"op":"move_out","room":"505"}'; do
  i=$((i+1)); pair=$(mkpair lease-$i "$body")
  adb shell "content call --uri content://com.rentmanager.app.assistant --method approve --arg '$(echo "$pair" | head -1)'" </dev/null
  adb shell am start -W -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d "$(echo "$pair" | tail -1)" -p $PKG >/dev/null </dev/null
  # 다음 요청이 앞 요청을 밀어내지 않게, 투명 화면이 스스로 닫힐 때까지 기다린다
  sleep 3; for n in $(seq 1 15); do adb shell dumpsys activity activities | grep -q "AssistantActivity" || break; sleep 1; done
done
adb shell am force-stop $PKG; adb shell am start -n $PKG/.MainActivity >/dev/null
# 네 단계가 모두 저장돼야 홈에 "돌려주지 않은 보증금"과 그 세입자가 나온다
if wait_text "돌려주지 않은 보증금" 90 && grep -q "Tenant" $OUT/ui.xml; then echo "PASS: lease operations saved in background"; else echo "FAIL: lease operations not saved"; dump_texts; fail=1; fi
shot lease-ops
adb install -r out/signed/rent-aligned-signed.apk || fail=1

note "4) AI 비서 조회 (op:query) — 비서 앱이 없어도 앱이 죽지 않고, 조회를 처리해 답을 보내려 시도한다"
mkq(){ python3 - "$1" "$2" <<'PY'
import sys,json,time,urllib.parse
c={"v":1,"id":sys.argv[1],"ts":int(time.time()*1000),"op":"query","what":sys.argv[2]}
print('rentmanager://assistant?cmd='+urllib.parse.quote(json.dumps(c,separators=(',',':')),safe=''))
PY
}
APPUID=$(adb shell pm list packages -U $PKG | tr -d '\r' | sed -n "s/^package:$PKG uid:\([0-9]*\).*/\1/p")
[ -n "$APPUID" ] || { echo "FAIL: app uid not found"; fail=1; }
adb shell am force-stop $PKG
adb logcat -c
adb shell am start -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d "$(mkq query-cold-1 overview)" -p $PKG
# 앱이 비서 패키지로 보낸 답장 인텐트를 로그에서 센다. 화면 안내("비서에 전달했어요")는 8초만 떠서 느린 에뮬레이터가 놓칠 수 있다(안내는 test/assistant.test.mjs 가 확인)
replies(){ adb logcat -d | grep "START u0" | grep "from uid $APPUID" | grep "dat=hwetassistant://result" | grep -cE "pkg=com\.hwetj\.assistant[ }]"; }
wait_replies(){ local t=0; while [ $t -lt $2 ]; do [ "$(replies)" -ge "$1" ] && return 0; sleep 2; t=$((t+2)); done; return 1; }
if wait_replies 1 90; then echo "PASS: cold-start query handled (reply sent to assistant package)"; else echo "FAIL: cold-start query not handled"; top; ui; dump_texts; fail=1; fi
adb shell am start -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d "$(mkq query-warm-2 rooms)" -p $PKG
if wait_replies 2 90; then echo "PASS: warm-start query handled"; else echo "FAIL: warm-start query not handled"; ui; dump_texts; fail=1; fi
sleep 3 # 답장 직후 죽는 경우도 잡는다
adb shell pidof $PKG >/dev/null || { echo "FAIL: app died on query"; fail=1; }
adb logcat -d > $OUT/logcat-query.txt
if crashes "FATAL EXCEPTION|VerifyError|NoSuchMethodError" $OUT/logcat-query.txt; then echo "FAIL: crash during query"; fail=1; fi
# 참고용(실패 아님): 답장 인텐트가 비서 패키지로만 향했는지
grep -E "hwetassistant://result" $OUT/logcat-query.txt | head -3 | sed 's/^/   reply-intent: /' || true

note "5) 백그라운드 읽기 제공자 (AssistantProvider) — 등록돼 있고, 비서 앱이 아닌 호출자(shell)는 거절된다"
adb logcat -c
adb shell content call --uri content://com.rentmanager.app.assistant --method snapshot > $OUT/provider-call.txt 2>&1 || true
cat $OUT/provider-call.txt | sed 's/^/   provider: /'
if grep -q "error=forbidden" $OUT/provider-call.txt; then echo "PASS: provider registered and caller-gated (shell -> forbidden)"; else echo "FAIL: provider did not answer forbidden"; fail=1; fi
if grep -q "json=" $OUT/provider-call.txt; then echo "FAIL: provider leaked snapshot to a non-assistant caller"; fail=1; fi
adb shell content call --uri content://com.rentmanager.app.assistant --method nope > $OUT/provider-call2.txt 2>&1 || true
# 호출자 검사가 먼저가 아니라 메서드 검사가 먼저이므로 unknown_method (어느 쪽이든 데이터는 없다)
grep -q "json=" $OUT/provider-call2.txt && { echo "FAIL: unknown method returned data"; fail=1; }
adb shell content query --uri content://com.rentmanager.app.assistant > $OUT/provider-query.txt 2>&1 || true
grep -qi "row" $OUT/provider-query.txt && { echo "FAIL: provider exposed rows via query"; fail=1; }
adb shell pidof $PKG >/dev/null || { echo "FAIL: app died on provider call"; fail=1; }
adb logcat -d > $OUT/logcat-provider.txt
if crashes "FATAL EXCEPTION|VerifyError|NoSuchMethodError" $OUT/logcat-provider.txt; then echo "FAIL: crash during provider calls"; fail=1; fi
adb logcat -d > $OUT/logcat-test.txt
crashes "FATAL EXCEPTION|VerifyError" $OUT/logcat-test.txt && fail=1
echo "RESULT fail=$fail"; exit $fail
