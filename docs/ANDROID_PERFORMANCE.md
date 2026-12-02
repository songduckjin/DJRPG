# Android 발열·프레임 안정화 준비

## 확인한 근거

- [Android 게임 전력 효율 안내](https://developer.android.com/games/optimize/power): CPU·GPU 사용량이 높으면 열이 나고, 기기가 클럭을 낮춰 프레임이 떨어질 수 있다. 따라서 짧은 FPS 측정보다 지속 플레이가 중요하다.
- [PixiJS 성능 안내](https://pixijs.com/8.x/guides/concepts/performance-tips): 낮은 내부 해상도, 안티앨리어싱 조정, 필터·마스크 수 축소, 작은 텍스처가 유효한 최적화 후보이다.
- [PixiJS Ticker 안내](https://pixijs.com/8.x/guides/components/ticker): `maxFPS`로 CPU·GPU 작업 빈도를 제한할 수 있다.
- [Android Studio Profiler](https://developer.android.com/studio/profile/)와 [Chrome WebView 디버깅](https://developer.chrome.com/docs/devtools/remote-debugging/webviews/): Android 프로세스의 CPU·메모리 및 WebView의 프레임 작업을 각각 관찰한다.

## 현행 DJRPG에서 확인한 값

| 지점 | 현행 | 측정할 영향 |
|---|---|---|
| `src/main.ts` 필드 Ticker | 평소 최대 60 FPS, 모달 또는 절전 모드에서 30 FPS | 60→30 FPS가 발열·프레임 안정성에 주는 차이 |
| `src/game/render.ts` 초기화 | `resolution: Math.min(devicePixelRatio, 2)`, `antialias: true` | Pixel 7 등 고밀도 화면에서 GPU 버퍼 크기와 안티앨리어싱 비용 |
| `src/game/preferences.ts` | 절전 모드 기본 꺼짐, 효과 전체 기본값 | 기본 설정의 지속 플레이 상태 |
| `src/game/render.ts` 효과 약하게 | VFX 레이어의 `alpha`를 낮춤 | **코드상 추론:** 생성·렌더 호출은 이어지므로 전력 절감이 제한적일 수 있음 |
| `src/game/render/entities.ts` | 장비 발광 마스크 사용 | 장비 등급·몬스터 수에 따라 마스크 비용 변화 |

이 값은 **발열 원인 확정 결과가 아니라 측정 후보**다. 현재 에뮬레이터 로그인 화면만 확인했고 실제 폰에서 게임 중 FPS·전력·온도는 아직 측정하지 않았다.

## 실제 폰 측정 순서

1. 중급 Android 실기기 한 대에서 화면 밝기·전원 연결·네트워크·사냥 층을 고정하고, 기본 설정으로 최소 20분 자동 사냥한다. 시작 직후와 10분·20분의 FPS, 끊긴 프레임, 기기 온도/열 상태, CPU·GPU·메모리를 기록한다.
2. 같은 조건으로 **절전 모드 30 FPS**를 켜서 비교한다. 이미 구현된 설정이므로 코드 수정 없이 첫 비교가 가능하다.
3. 전투 장면에서 Chrome DevTools의 WebView Performance와 Android Studio Profiler를 함께 본다. CPU가 높으면 `world.update`·HUD 갱신, GPU가 높으면 렌더 해상도·안티앨리어싱·마스크·VFX를 우선 조사한다.
4. 측정 결과가 GPU 병목을 가리킬 때만 해상도 2→1.5 또는 안티앨리어싱 해제 시안을 각각 별도 시험한다. 효과 약하게 모드는 `alpha`만 낮추는 대신 VFX 생성·그리기 수를 실제로 줄이는 방안을 검토한다. 화질과 스킬 판정 표시를 함께 확인한다.
5. 앱이 백그라운드일 때 저장·복귀는 유지하면서 렌더·폴링이 계속 도는지 측정한다. 숨김 상태의 동작은 기기별 WebView에서 확인한다.

FPS 목표는 60 FPS 모드에서 약 16.7 ms/프레임, 30 FPS 모드에서 약 33.3 ms/프레임이다. 평균만 보지 않고 지속 플레이 후 긴 프레임과 열 상태를 비교한다. 측정 전에는 기본 화질·FPS를 임의로 낮추지 않는다.
