# Life OS 결제 알림 수집 앱 (Android)

휴대폰에 오는 카드 결제·입출금 알림을 Life OS 재정 모듈로 보내는 앱이다 (Phase 2.5).
설계와 서버 동작: [docs/PAYMENT_NOTIFICATION.md](../../docs/PAYMENT_NOTIFICATION.md)

- Kotlin, 외부 라이브러리 없음 (Android 프레임워크만 사용). minSdk 26 (Android 8.0), targetSdk 36
- 모든 앱 알림 중 "금액(원·₩) + 결제·입출금 단어"가 함께 있는 것만 고른다. 인증번호·OTP는 보내지 않는다
- 카드·계좌번호는 끝 4자리만 남기고 가린 뒤 저장·전송한다
- 보낼 알림은 SQLite 대기열에 두고, 알림이 오면 바로 보내고 실패하면 JobScheduler가 네트워크 연결 시 다시 보낸다
- 서버는 같은 알림(`dedupKey`)을 한 번만 반영하므로 재전송해도 거래가 중복되지 않는다

## 빌드

Android Studio의 JDK(`jbr`)와 Android SDK가 필요하다. `local.properties`에 SDK 경로를 적는다 (git에 올리지 않음).

```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
cd apps/capture-android
.\gradlew.bat testDebugUnitTest assembleRelease
```

결과: `app/build/outputs/apk/release/app-release.apk` (개인 배포용으로 debug 키 서명).
웹에서 바로 받을 수 있게 하려면 `apps/web/public/downloads/life-os-capture.apk`로 복사한 뒤 웹을 다시 배포한다
(이 폴더는 git에 올리지 않는다).

## 설치·연결

1. APK를 휴대폰에 설치한다. 한국에서는 Google Play 프로텍트 사기 방지(EFP)가 알림 접근 권한을 쓰는 앱을
   브라우저·메시지 앱으로 설치하는 것을 막는다 (2025-09부터). PC에서 USB로 설치한다:
   휴대폰 개발자 옵션 → USB 디버깅 켜고 연결 → `adb install -r app/build/outputs/apk/release/app-release.apk`.
2. 웹 재정 화면 → 결제 알림 연결 → 기기 연결에서 서버 주소와 연결 코드(10분, 1회용)를 확인한다.
   **웹을 공개 주소(Tailscale Funnel, `https://<PC이름>.<tailnet>.ts.net`)로 열고** 코드를 만들면 그 주소가 서버 주소로 나온다.
   이 주소는 LTE에서도 된다. 집 안 IP(`http://192.168.x.x:8080`)는 집 와이파이에서만 되고, `localhost`는 휴대폰에서 접속할 수 없다.
3. 앱에 서버 주소·코드를 넣고 연결 → "알림 접근 설정 열기"에서 Life OS 결제 알림 수집을 켠다.
4. 결제하면 재정 화면에 "확인 전" 거래로 들어온다. 결제한 곳·카테고리를 넣고 확인한다.

결제가 아닌 메시지(대화 앱 등)가 잡히면 앱의 "보내지 않을 앱"에서 체크한다.
배터리 최적화로 전송이 늦어지면 설정 → 앱 → Life OS 결제 알림 → 배터리 → 제한 없음으로 바꾼다.

## 확인한 것 (2026-12-11, 에뮬레이터 Android 16 / API 36.1)

- 코드로 연결 → 웹에 기기 표시
- `cmd notification post`로 카드 승인·급여 입금·인증번호·광고 알림 게시 → 승인·입금만 전송, 카드번호 마스킹, 입금은 수입·잔액 제외
- 네트워크를 끈 상태에서 받은 알림은 대기열에 남았다가 다시 연결 후 전송됨
