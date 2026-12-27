# 월세 관리 앱 (rent-manager)

임대인(집주인)용 월세 관리 Android 앱. WebView 안에서 `assets/index.html` 한 파일(바닐라 JS, 외부 의존성 없음)이 전부 동작하고,
Java 쪽은 얇은 껍데기(`MainActivity.smali`)만 있다. 데이터는 WebView `localStorage`(키 `rentapp.v1`)에 JSON으로 저장.

## 구조
- `assets/index.html` : 앱 전체 (UI, 데이터, 로직). 대부분의 수정은 여기서.
- `smali/com/rentmanager/app/MainActivity.smali` : WebView 생성, 뒤로가기(`window.__back()` 호출), JS 브릿지 `Android.{share,copy,openUri,exit,saveFile}` (`saveFile` 은 저장 위치 선택 후 `window.__saved('ok'|'cancel'|'fail')`)
- `AndroidManifest.xml`, `apktool.yml`(minSdk 26 / targetSdk 33 / versionCode·Name), `res/` (아이콘, 테마, 앱 이름)
- 빌드 방식: Gradle이 아니라 **apktool + uber-apk-signer** (제작 환경에서 Android SDK/Maven이 막혀 있어 이렇게 만듦)

## 빌드
`./build.sh` → `out/signed/rent-aligned-signed.apk`
- 필요: Java 11+, `tools/apktool.jar`(2.11.1), `tools/uber-signer.jar`(1.3.0). 없으면 build.sh가 GitHub에서 받음.
- 서명 키: `keys/rent-release.jks` (alias `rent`, 비밀번호 `rent1234`). **업데이트 설치(데이터 유지)를 하려면 반드시 같은 키로 서명.**
- 앱을 고칠 때마다 `apktool.yml`의 versionCode·versionName 을 올리고, `assets/index.html` 의 `APP_VERSION` 도 같은 값으로 맞출 것 (`test/version.test.mjs` 가 확인).

## 데이터 모델 (localStorage `rentapp.v1`)
`{props[], rooms[], tenants[], contracts[], payments[], meta{lastBackup}}`
- props: 건물 (name, addr, account, memo)
- rooms: 호실 (propId, name, kind, notes[]) ← 호실 특이사항은 호실에 붙어 세입자가 바뀌어도 유지
- tenants: 세입자 (name, phone, resident, guardian, guardianRel, guardianPhone, job, car, notes[]) ← 세입자 특이사항
- contracts: (roomId, tenantId, status active|ended|renewed, deposit, rent, fee, start, end, endedOn, payDay, agency, agencyTel, memo, depositReturned)
- payments: (contractId, ym 'YYYY-MM', paidOn, amount, memo) — 월별 여러 건(부분 납부) 가능
- **후불·입주일 기준 (meta.schema=2)**: 청구키 `ym` = 사용기간이 시작되는 달. 기간 = `dayIn(c,ym)` ~ 다음 달 납부일 전날(`periodLabel`), 납부일 = 다음 달 납부일(`dueOf`; 퇴실 계약의 마지막 기간은 퇴실일로 당김). 납부일(payDay)은 기본값이 입주일의 날짜. `allMonths()`가 기간을 만들고 상태는 저장하지 않고 `mstat()`으로 계산(완납/일부/미납/예정). 홈·납부 탭의 '이번 달'은 납부일이 속한 달 기준.
- 스키마 마이그레이션: 선불(v1)의 payments.ym / changes.from을 한 달 앞으로 이동(`migrate()`), 원본은 localStorage `rentapp.v1.bak-v1`에 보관. 복원 시 구버전 백업도 자동 변환.
- **자투리 날 계산 (v1.18.0~, `contracts.pro`)**: 납부일이 입주일과 다르거나 중간에 퇴실·갱신하면 첫·마지막 기간은 한 달이 안 된다. `pro===true` 인 계약은 산 날짜만큼만 청구한다(`clipOf`·`proCut`, 하루 차이는 한 달로 보되, 첫 기간이 하루뿐이면 날짜대로 계산한다). 새 계약은 true. 값이 없는 예전 계약은 청구액이 달라지지 않으면 `stampPro` 가 true 로 두고, 달라지면 홈 안내 → `viewPro` 에서 사용자가 계약마다 고를 때까지 한 달치 그대로 둔다(false = 그대로 두기). 갱신한 새 계약의 `billFrom` 은 기존 계약이 이미 한 달치로 청구한 날을 다시 청구하지 않게 하는 청구 시작일, `prev` 는 앞 계약 id(갱신 취소에 사용).
- contracts.changes[]: 계약 중간 금액 변경 이력 `{from:'YYYY-MM',rent,fee}`. 계약의 rent/fee는 최초 금액이고, `termsAt(c,ym)`이 해당 청구기간에 적용되는 금액을 계산 (`from` 이하 중 가장 최근 값). 과거 청구월은 그대로 유지됨. 금액 표시는 `curTerms`/`lastTerms`/`s.rent` 사용.
- 보증금 분할: contracts.deposit(총액), downPay(계약금), downPaidOn, balPaidOn(잔금 입금일). 잔금 = deposit-downPay (`balanceOf`, downPay>0일 때만 추적). 잔금 입금일이 비면 홈에 '보증금 잔금 미입금' 표시. 갱신하면 새 계약이 세 값을 이어받는다(`carryDeposit`, v1.19.1~): 잔금을 못 받은 채 보증금이 바뀌면 계약금은 그대로 두고 나머지가 못 받은 잔금이 된다. 다 받은 보증금을 올리면(v1.20.0~) `depUp:true` 로 두고 이미 받은 돈을 downPay(화면 이름 '기존 보증금'), 올린 금액을 잔금('올린 보증금')으로 센다. 받은 날짜를 주면 받은 것, 없으면 미입금. 이 계약의 보증금을 비서로 낮추면(v1.20.1~) downPay 도 새 보증금까지 줄이고 줄어든 차액을 `notice` 로 알린다(계약금 계약은 거절). 갱신 취소로 사라지는 입금일은 옮기지 않고 `undoLost` 로 알린다.
- 계좌: props.accBank/accNo/accHolder (→ `account` 문자열 합성, 연체 문자에 사용), tenants.refundAcct(보증금 반환 계좌).
- 기간 표기: `periodLabel` → '11월분 (11/12-12/11)'.
- repairs[]: 수리·하자 `{id,propId,roomId('' = 건물 공용),title,kind,urgent,status req|sched|done|cancel,reportedOn,schedOn,doneOn,vendor,vendorTel,cost,payer none|owner|tenant,memo}`. 더보기 → 수리·하자(목록·필터·상태 변경), 호실 상세 카드, 홈 '처리 중인 수리·하자' 카드. 사진은 files[] 에 `ownerId=수리 id`, kind '하자 사진|수리 전|수리 후' (백업 미포함). 호실별·건물 공용 모두 이 앱 안에서 관리한다(별도 앱 없음).
- contracts.docs[]: 기록용 계약서 `{id,on,landlord,terms,rows[[항목,값]]}` (호실·계약 화면 「계약서」). 작성한 시점의 내용을 그대로 보관해 계약을 고쳐도 바뀌지 않는다. 보기·공유(글자)·파일 저장(HTML, `Android.saveFile`)·삭제. 임대인 이름은 `meta.landlord` 에 기억. 서명이 없어 법적 계약서를 대신하지 않는다고 문서에 표시한다.
- utils[]: 공과금 `{roomId,kind,ym,prev,cur,unit,amount,paidOn,note}` (더보기 → 공과금, 미수 건 문자 안내).
- files[]: 첨부 사진 메타 `{id,ownerId(계약),kind,date}`. 이미지 본문은 IndexedDB `rentapp-files`(JPEG dataURL, 최대 1600px)에 저장되어 글자 백업(공유·복사)에는 없고 **'파일로 저장' 백업에는 `images` 로 포함**(v1.15.0~). 파일 선택은 smali `MainActivity$Chrome.onShowFileChooser` → `MainActivity.pickFile/onActivityResult`.
- 내보내기: 탭 구분 텍스트를 복사/공유 (엑셀·구글시트 붙여넣기). 실제 .xlsx 파일 저장은 미구현(네이티브 파일 저장 필요).
- 갱신 = 기존 계약을 `renewed`로 닫고 새 계약 생성 (월세 변경 시 과거 청구액이 바뀌지 않도록).

## 화면 / 기능
홈(이번 달 현황, 미납, 7일 내 예정, 만기 임박, 공실, 백업 알림) · 호실 · 세입자 · 납부(월별) · 더보기(건물 관리, 월별 수입, 백업/복원)
계약 상세의 "금액 변경"으로 선택한 달부터 월세·관리비 변경 가능. 더보기 → 공지 문자: 세입자별 개별 문자 발송.
미납 건에서 전화/문자(연체 안내 문구 자동 작성), 백업은 JSON을 공유/복사, 복원은 붙여넣기.

## 개발 / 테스트
- 브라우저에서 `assets/index.html`을 열어 바로 확인 가능 (`window.Android`가 없으면 브릿지 호출은 무시/대체됨).
- 모바일 폭(390px)에서 확인. 디버깅용 `window.__rent`(db, render, acts) 노출됨.
- `test/assistant.test.mjs` : 비서 연동 계층 테스트 (Node + Playwright)
- `test/flow.py` : Playwright E2E 흐름 테스트 (호실 일괄 추가 → 계약 → 납부 → 메모 → 퇴실 → 백업/복원).

## AI 비서 연동 (rentmanager://assistant)
내 AI 비서 앱(`com.hwetj.assistant`)이 `rentmanager://assistant?cmd=<URL인코딩된 JSON>` 으로 요청을 보내면, 이 앱이 **값이 채워진 기존 폼**을 연다.
- **기본은 자동 저장 없음**: 사용자가 폼의 저장 버튼을 눌러야 반영된다. 단 `op:'record_payment'`·`op:'register_repair'` 와 아래 '직접 저장' 작업에 `auto:true` 를 주면(v1.11.0~) 폼 없이 바로 저장하고, 결과(`{ok,what,data}`, 연락처·메모 없음)를 `Android.replyAssistant` 로 돌려준다. 같은 입금(같은 세입자·날짜·금액, `period` 를 주면 그 월분)·같은 날 같은 수리 제목은 중복 저장하지 않고 `duplicate:true` 로 알린다. `op:'register_tenant'` 는 폼(구버전 비서용). 폼/화면을 여는 요청은 데이터를 돌려주지 않고, 읽기는 `op:'query'` 로만 가능하다 (아래).
- 흐름: 인텐트 → `MainActivity.handleIntent`(smali)가 `pendingCmd` 에 보관 → `window.__assistantPoll()` 호출 → JS 브릿지 `Android.takeCommand()` 로 1회 소비 → `window.__assistant(cmd)`. 콜드 스타트는 JS 초기화 끝에서 poll.
- 요청 JSON: `{v:1, id, ts(ms), op, ...}`. `id` 가 직전 요청과 같거나 `ts` 가 10분 넘게 지나면 무시 (재시작 시 재실행 방지).
- `op:'record_payment'`: `room`(필수, "101"/"101호"), `building`(같은 이름 호실이 여러 건물일 때), `amount`(원, 정수), `paidOn`(YYYY-MM-DD, 생략 시 오늘), `period`(YYYY-MM 청구월, 생략 시 가장 오래된 미납월), `memo`, `tenant`(낸 사람. 끝난 계약의 밀린 월세도 기록), `again`(같은 날 같은 금액을 정말 두 번 받음). 이전 세입자도 1년 안에 밀린 돈이 있으면 짐작하지 않고 이름을 묻는다(`payWho`). → `openPay` 폼.
- **더 받은 돈 (v1.19.1~)**: 입금 한 건은 한 기간에만 넣고 다음 달로 나눠 넣지 않는다(중복 검사·입금 삭제·가계부 연동이 입금 한 건 기준이라서). 청구액을 넘은 금액은 `mstat().over` 로 화면에 보이고, 회신에는 `overpaid`·`notice` 로 알린다. 퇴실 회신의 `lastPeriod.overpaid` 도 같다.
- `op:'register_tenant'`: `name`(필수), `phone`, `guardian`, `guardianPhone`. `room` 이 있으면 입주 계약 폼(`contractForm`)을 열고 `deposit`, `rent`, `fee`, `start`, `end`, `payDay` 도 채운다. 이름+전화가 같은 기존 세입자는 재사용. `room` 이 없으면 세입자 폼만 연다.
- `op:'register_repair'`: `title`(필수), `room`(+`building`) 또는 `building`(건물 공용), `kind`(누수·전기·보일러·난방·수도·배관·도배·장판·창호·문·가전·시설·기타), `memo`, `urgent`. → 값이 채워진 수리·하자 등록 폼(`repairForm`), 자동 저장 없음.
- **보낸 앱 확인 (v1.19.0~)**: 인텐트는 어느 앱이나 보낼 수 있으므로 `auto:true` 는 비서가 먼저 `ContentResolver.call(content://com.rentmanager.app.assistant, "approve", <명령 JSON>)` 으로 맡긴 명령만 실행한다(제공자가 호출자를 `com.hwetj.assistant` 로 확인). 인텐트에는 `id`·`ts`·`auto`·`bg` 만 있으면 되고, 실제 내용은 맡긴 JSON 을 쓴다(`Android.takeApproved(id)` 로 한 번만 꺼냄). 맡긴 명령이 없으면 저장하지 않고 업데이트 안내로 답한다.
- **직접 저장 (`auto:true` 필수, v1.18.0~)**: 폼 없이 저장하고 결과를 돌려준다. 폼과 같은 규칙으로 검사하고, 실패하면 바꾸기 전으로 되돌린다(`aDirect`·`AOPS`). 계약은 `room`(+`building`)이나 `tenant`(이름)로 찾고, 둘 다 주면 둘 다 맞아야 한다.
  - `move_in`(`name`,`room`,`rent` 필수; `phone`,`guardian`,`guardianPhone`,`deposit`,`downPay`,`downPaidOn`,`balPaidOn`,`fee`,`start`,`end`,`payDay`,`memo`. `room` 이 없으면 세입자만) · `move_out`(`endedOn`,`depositReturned` → `unpaid`,`lastPeriod`) · `reopen`(퇴실 취소)
  - `edit_contract`(`start`,`end`,`payDay`,`deposit`,`downPay`,`downPaidOn`,`balPaidOn`; `endedOn`·`depositReturned` 를 주면 퇴실한 최근 계약. 이미 기록한 입금이 기간 밖으로 밀려나는 변경은 거절) · `change_terms`(`rent`,`fee`,`from`) · `renew`(`start`,`end`,`deposit`,`rent`,`fee`,`balPaidOn`=올린 보증금·남은 잔금을 받은 날)
  - `tenant_info`(`newName`,`phone`,`guardian`,`guardianPhone`,`note` 추가) · `add_room`(`room`,`building`,`kind`,`newBuilding`) · `repair_status`(`title`,`status`=req|sched|done|cancel,`date`,`cost`,`payer`) · `delete_payment`(`paidOn`,`amount`,`period` 중 하나 이상, 한 건일 때만)
  - 월세 0원은 `rentFree:true` 가 있을 때만 받는다(v1.19.0~, 잘못 들은 금액 방지).
  - `cancel_renew`(갱신 취소: 새 계약에 입금·사진·계약서가 있으면 거절)
  - 이미 처리된 `move_in`·`renew` 를 다시 받으면 `duplicate:true`. 이번에 보낸 값이 저장된 값과 다르면 바꾸지 않고 `differs`(항목 이름)로 알린다(v1.18.1~)
  - `contract_doc`(`date`,`landlord`,`terms`) → 기록용 계약서.
  - 결과에는 이름·호실·날짜·금액만 넣고 연락처·보호자·메모·특약·계좌는 돌려주지 않는다. 테스트: `test/lease.test.mjs`.
- `op:'show'` (조회용 화면 열기, 데이터 변경·응답 없음): `screen` = `income`(월별 수입, `year` 또는 `ym` 으로 연도 지정, `ym` 을 주면 그 달 막대 강조) · `payments`(납부 내역, `ym`, `filter`=all|unpaid|paid) · `home` · `rooms` · `tenants` · `utilities` · `repairs`(`status`=open|done|all). 열려 있던 폼은 닫는다.
- `op:'query'` (**읽기 전용 조회**, 폼·화면 이동 없음, 열려 있는 폼도 닫지 않음): `what` = `overview`(이번 달 수금/청구, 호실·공실, 미납 건수·합계, 60일 내 만기, `depositBalanceUnpaid` 못 받은 잔금, `depositNotReturned` 돌려주지 않은 보증금: 잔금을 받은 기록이 없으면 `amount` 는 계약금까지만 세고 `balanceNotRecorded` 로 그 잔금을 알린다) · `income`(`year`, 월별 입금/청구) · `unpaid`(미납·일부납부 건, `overdue`) · `payments`(`ym`, 그 달에 입금된 내역. `id` 는 가계부가 이름이 바뀐 입금을 알아보는 데 쓴다) · `rooms`(호실 현황) · `tenants`(계약 목록: 이름·호실·상태·기간) · `repairs`(`status`=open|done|all: 위치·제목·분류·상태·날짜·비용·부담, 업체·연락처·메모 제외). overview 에는 `openRepairs`(처리 중 건수). 결과는 JS 가 `Android.replyAssistant(id, json)` 으로 넘기고, smali 가 `hwetassistant://result?id=<id>&app=leaselog&data=<URL인코딩 JSON>` 인텐트를 **패키지 `com.hwetj.assistant` 로 고정**해 보낸다(요청에서 받은 값으로 대상을 바꾸지 않음, 비서 앱이 없으면 조용히 무시). JSON = `{ok:true,what,data}` 또는 `{ok:false,error}`, 40KB 미만, 목록은 150건까지(`truncated`). **연락처·주민/보호자 정보·계좌·메모/특이사항은 어떤 결과에도 넣지 않는다** (`test/assistant.test.mjs` 의 개인정보 테스트가 검증). 같은 id 재전송·10분 경과 요청은 답하지 않는다.
- 모든 입력은 `aStr/aDate/aMoney/aYm` 으로 검증하고, 화면에는 `esc()` 로만 출력한다. 오류는 `infoBox` 로 안내하고 데이터를 바꾸지 않는다.
- 인텐트 필터는 `VIEW + DEFAULT` 만 (BROWSABLE 없음 → 웹 페이지가 링크로 호출할 수 없음).
- 테스트: `node --test test/assistant.test.mjs` (Playwright, 웹 로직) · `test/emulator.sh` 3~4단계 (실제 인텐트·조회, CI 에뮬레이터).

### 백그라운드 읽기: 스냅샷 + ContentProvider (앱을 열지 않음, v1.8.0~)
비서가 이 앱을 화면에 띄우지 않고도 읽을 수 있도록, 이 앱이 조회 결과를 **스냅샷 파일**로 미리 만들어 두고 읽기 전용 ContentProvider 로 내준다. (위의 `op:'query'` 왕복은 스냅샷이 없는 구버전·첫 실행용 폴백으로 그대로 남아 있다.)
- **스냅샷 생성**(`assets/index.html` `buildSnapshot()`): `{v:1, app:'leaselog', ts, data:{overview, income:{"<연도>":…}(올해+입금 있는 연도 최대 5), unpaid, payments:{"YYYY-MM":…}(최근 24개월+이번 달), rooms, tenants, repairs}}`. 각 값은 `op:'query'` 의 `data` 와 **정확히 같은 모양**(`{items,truncated}` 포함)이고, 연락처·주민번호·보호자·계좌·메모는 넣지 않는다. 전체 350KB(UTF-8 바이트) 이하(넘으면 오래된 월부터 뺌).
- **저장 시점**: 데이터를 저장할 때마다(`save()`, 1초 디바운스), 앱 시작 후, 화면이 다시 보일 때(`visibilitychange`/`focus`). 날짜에 따라 달라지는 값(연체, 만기 임박, 이번 달)을 최신으로 맞추기 위함. 브릿지 `Android.saveSnapshot(json)` 이 `filesDir/assistant_snapshot.json` 에 임시 파일 → rename 으로 원자적으로 쓴다(400KB 초과는 거부).
- **제공자**: `com.rentmanager.app.AssistantProvider`, authority `com.rentmanager.app.assistant`, `exported=true`(권한 없음, 호출자 검사로 막음). `ContentResolver.call(content://com.rentmanager.app.assistant, "snapshot", null, null)` → `Bundle{json:String, ts:long(파일 수정시각)}` 또는 `Bundle{error:…}`. error = `forbidden`(호출자가 `com.hwetj.assistant` 또는 `com.hwetj.flowledger` 가 아님 — 가계부 앱이 월세 입금을 자동 반영하려고 읽는다, v1.9.0~) · `no_snapshot`(아직 안 만들어짐: 앱을 한 번 실행해야 함) · `unknown_method` · `read_failed`. 호출자는 `getCallingPackage()` 가 `com.hwetj.assistant`/`com.hwetj.flowledger` 이거나, 아니면 호출 uid 의 패키지 중에 있어야 한다.
- query/insert/update/delete/getType 은 아무것도 노출하지 않는다(null/0). 쓰기 경로 없음.
- 한계: 스냅샷은 마지막으로 앱이 실행·저장된 시점의 값이다. 앱을 오래 안 열면 날짜 기준 값(이번 달, 연체 일수)이 낡을 수 있으므로 `ts` 로 신선도를 판단한다.
- 테스트: `node --test test/assistant.test.mjs`(스냅샷 개인정보·query 와 동일성·크기·디바운스·브릿지 없음) · `test/emulator.sh` 5단계(shell 호출자는 `forbidden`).

## 백그라운드 입력 (v1.14.0~)
- 비서가 `record_payment`·`register_repair` 를 `auto:true, bg:true` 로 보낼 때는 `rentmanager://assistant-bg?cmd=…` 로 연다. 이 주소는 **`AssistantActivity`**(MainActivity 를 상속한 투명 화면, `Theme.Translucent.NoTitleBar`, alpha 0, 터치 안 받음, 최근 작업에 안 뜸, 별도 task)가 받아 같은 WebView 코드로 저장하고, `qSend` 로 비서에 회신한 뒤 0.3초 뒤 스스로 `exit()` 한다(응답이 없어도 6초 뒤 닫음). 사용자는 비서 화면을 그대로 본다.
- 같은 `localStorage` 를 쓰는 메인 화면이 떠 있을 수 있으므로, 메인은 다시 보일 때(`visibilitychange`/`focus`) `syncFromStorage()` 로 저장소 원문이 달라졌으면 다시 읽는다(`lastRaw` 와 비교).
- 구버전 LeaseLog(1.14.0 미만)에는 `assistant-bg` 주소가 없어서 비서가 기존 `rentmanager://assistant`(앱이 잠깐 열림)로 되돌아간다.
- `test/emulator.sh` 3단계에서 투명 화면이 떠서 스스로 닫히는지 확인. **실기기에서의 체감(깜빡임 여부)은 아직 확인 못 함.**

## 자동 백업 · 앱 바로가기 (v1.17.0~)
- 더보기 → 백업 → 자동 백업: `Android.pickFolder()`(OPEN_DOCUMENT_TREE, 권한 유지) → `window.__folder(uri)`. 이후 앱을 열거나 다시 볼 때 하루 한 번 `autoBackup()` 이 사진 포함 백업을 `Android.writeToFolder(uri,name,json)` 로 쓴다. 내용이 그대로면 건너뛰고 최근 7개만 남긴다(`Android.deleteDoc`, 이 앱이 만든 파일만). 데이터가 비었거나 읽기에 실패한 상태, 비서의 투명 화면에서는 하지 않는다.
- 폴더 주소·상태는 localStorage `rentapp.auto` 에 따로 두고 백업에는 담지 않는다. 앱이 꺼져 있을 때는 저장하지 않는다(WebView 저장소라 앱이 떠 있어야 읽힘).
- 앱 아이콘 바로가기: `res/xml/shortcuts.xml` → `rentmanager://assistant?cmd={"shortcut":"unpaid|repair|income"}` → `openShortcut()`. 화면만 열고 데이터를 바꾸지 않는다.
- 테스트: `test/autobackup.test.mjs`, `test/emulator.sh` 2-3·3단계.

## 앱 업데이트 확인 (v1.13.0~)
- 더보기 → 📲 앱 업데이트: `새 버전 확인` 이 `https://api.github.com/repos/hwet-j/leaselog/releases/tags/latest` (공개 릴리스 정보) 한 곳만 읽어 자산 이름 `rent-manager-v<버전>.apk` 의 버전을 `APP_VERSION` 과 비교(`cmpVer`/`parseLatest`). 새 버전이면 `⬇️ 최신 APK 받기` 가 그 APK 주소(`https://github.com/` 만 허용)를 브라우저로 연다. 확인 전이면 릴리스 페이지를 연다.
- **v1.13.0 부터 `android.permission.INTERNET` 이 매니페스트에 있다** (버전 확인용). 이 앱의 데이터는 어디로도 보내지 않으며, 요청에는 사용자 데이터가 들어가지 않는다. 다른 용도로 네트워크를 쓰지 말 것.
- 테스트: `test/assistant.test.mjs` (Playwright 로 GitHub API 응답을 가로채 확인).

## 알려진 한계 / 다음에 해볼 것
- 실기기 설치 테스트는 아직 안 함 (환경에 에뮬레이터 없음). 스모크 테스트 필요: 설치, 데이터 유지, 뒤로가기, 전화/문자 연결, 공유.
- 데이터가 앱 내부 저장소에만 있음 → 앱 삭제 시 소멸 (백업 기능으로 보완).
- 아이디어: 납부일 알림(푸시), 공과금/수도 검침, 엑셀 내보내기, 영수증/계약서 사진 첨부.
- Android SDK가 있는 PC라면 Capacitor 등으로 옮겨 Gradle 빌드로 전환하는 것도 선택지.
