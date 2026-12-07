---
name: leaselog-workflow
description: LeaseLog(월세 관리 Android 앱, apktool+smali+WebView)를 수정·빌드·릴리스할 때 읽는 작업 규칙. 버전 올리기, 서명, 비서 연동, 커밋/PR 전에 사용.
---

# LeaseLog 작업 규칙
상세 구조·데이터 모델은 저장소 루트 `CLAUDE.md` 를 먼저 읽는다. 여기에는 반복해서 틀리기 쉬운 것만 적는다.

## 수정할 때
- 대부분의 수정은 `assets/index.html` (바닐라 JS 한 파일). Java 쪽은 `smali/` 의 얇은 껍데기.
- 앱을 고칠 때마다 `apktool.yml` 의 versionCode·versionName 을 올리고 `assets/index.html` 의 `APP_VERSION` 도 같은 값으로 맞춘다 (`test/version.test.mjs`).
- 서명 키는 항상 `keys/rent-release.jks` (같은 키여야 업데이트 설치로 데이터 유지). 키 비밀번호는 `CLAUDE.md` 참조, 다른 곳에 옮겨 적지 않는다.
- `android.permission.INTERNET` 은 버전 확인 용도만. 사용자 데이터를 네트워크로 보내지 않는다.
- 비서(`com.hwetj.assistant`)로 나가는 조회·스냅샷 결과에는 연락처·주민/보호자 정보·계좌·메모를 넣지 않는다 (`test/assistant.test.mjs` 가 검증).
- 같은 id 재전달·10분 경과 요청은 조용히 무시한다 (안내 창을 띄우지 않는다).

## 빌드·테스트
- `./build.sh` → `out/signed/rent-aligned-signed.apk` (apktool + uber-apk-signer, Gradle 아님).
- `node --test test/assistant.test.mjs`, `test/flow.py`, `test/emulator.sh`(CI). 에뮬레이터 테스트는 가끔 불안정하다: 실패 원인을 로그로 확인하고 1회만 재실행.
- 릴리스 자산 `rent-manager-v<버전>.apk` 가 `latest` 릴리스에 올라와야 앱 내 업데이트 확인이 동작한다.

## 커밋 / PR (반드시)
- 작성자는 정회창 / hwet-j (`81364742+hwet-j@users.noreply.github.com`). 로컬 git 설정이 다르면 `-c user.name=정회창 -c user.email=81364742+hwet-j@users.noreply.github.com` 로 지정.
- Claude 표기 금지: Co-Authored-By, 세션 링크, "Generated with" 문구, 모델 이름을 커밋·PR·코드 주석에 넣지 않는다.
- 브랜치 이름에 "claude" 금지. main 에 직접 푸시하지 않고 브랜치 → PR.
- GitHub 는 `gh api` REST 만 사용(GraphQL·`gh pr` 불가). 원격 브랜치 삭제 금지.
- PR 생성: `gh api repos/hwet-j/leaselog/pulls -f title=… -f head=… -f base=main -f body=…`
- CI 실패는 원인 분석 후 수정. 재실행은 1회까지. 테스트를 끄거나 건너뛰지 않는다.
- 사용자가 "머지해줘"라고 할 때만 머지: `gh api -X PUT repos/hwet-j/leaselog/pulls/N/merge -f merge_method=squash -f commit_title=…`
- 머지 후 main 빌드는 머지 커밋의 `head_sha` 로 찾아서 기다린다.

## 응답 방식
- 짧게. 시간은 KST. 확인한 것과 못 한 것을 구분하고, 실기기 확인이 없으면 한 줄로 밝힌다.
- 공식 문서 기준으로 답한다. 개인정보를 외부 서비스로 보내지 않는다.
