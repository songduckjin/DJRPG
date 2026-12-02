# Android 앱 개발 환경

## PC 환경

- Android Studio: `C:\Program Files\Android\Android Studio`
- JDK: Android Studio 내장 `jbr` (`JAVA_HOME` 사용자 환경변수)
- Android SDK: `%LOCALAPPDATA%\Android\Sdk` (`ANDROID_HOME` 사용자 환경변수)
- SDK: Android 37.0, Build Tools 37.0.0, Platform Tools, Emulator, Google APIs x86_64 이미지
- AVD: `DJRPG_Pixel_7` (Pixel 7, Android 37.0)

새 터미널을 열면 사용자 환경변수가 반영된다. Android Studio의 **Device Manager**에서 `DJRPG_Pixel_7`을 실행할 수 있다.

2026-12-02 확인: 에뮬레이터 가속 `WHPX ... usable`, ADB 부팅 완료, `pnpm exec cap doctor`의 Android 점검 성공.

## 에뮬레이터 개발 실행

저장소의 별도 Android 작업 브랜치에서 다음을 실행한다.

```powershell
pnpm install --frozen-lockfile
pnpm run build
pnpm run android:dev
```

`android:dev`는 `DJRPG_ANDROID_DEV_URL=https://djrpg.pages.dev`를 해당 실행에만 설정한다. 따라서 에뮬레이터는 운영 웹 화면과 동일한 API·버전을 사용한다. 테스트 계정도 운영 DB에 기록되므로 실제 사용자 계정 대신 테스트용 계정으로 확인한다. 이 URL 설정은 개발용이며, 배포 패키지에 사용하지 않는다.

2026-12-02 확인: `pnpm run android:dev`가 에뮬레이터에 디버그 APK를 설치·실행했고, [로그인 화면 캡처](android-emulator-login.png)를 확인했다. 로그인 제출·게스트 생성·게임 진입은 아직 실행하지 않았다.

## 내장 자산 빌드

```powershell
pnpm run android:sync
cd android
.\gradlew.bat assembleDebug
```

APK는 `android/app/build/outputs/apk/debug/app-debug.apk`에 생긴다. `DJRPG_ANDROID_DEV_URL`이 없으면 Capacitor는 `dist`의 웹 자산을 앱에 넣는다. **현재 게임의 `/api/*` 및 `/maintenance.json` 요청은 웹 호스트 기준 상대 경로이며, 서버의 `X-App-Version`은 웹 배포 버전과 정확히 일치해야 한다.** 내장 자산 앱이 운영 서버에 접속하려면 앱용 API 주소·CORS·버전 호환 정책을 별도 작업으로 구현하고 검증해야 한다. 이 단계가 끝나기 전에는 내장 자산 APK를 배포하지 않는다.

2026-12-02 확인: `pnpm run build`와 `gradlew assembleDebug` 성공. 디버그 APK는 약 178 MB이며, 배포용 크기 최적화·전용 아이콘·스플래시·서명은 후속 작업이다.

## 운영 경계

- 서버와 저장소는 기존 Cloudflare Pages Functions 및 Turso를 사용한다. DB URL·토큰·서명 키를 앱에 넣지 않는다.
- Android 서명 키와 Google Play 등록은 디버그 환경에 필요하지 않다. 출시 전에는 앱 ID와 서명 키 보관 방식을 확정한다.
- 게임 코드·API 수정 또는 운영 배포는 `AGENTS.md`의 점검 순서를 따른다. 이 Android 작업은 운영 배포를 하지 않는다.
- 발열·버벅임은 [Android 성능 측정 계획](ANDROID_PERFORMANCE.md)에 따라 실기기에서 확인한다.
