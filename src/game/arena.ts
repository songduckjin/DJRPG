/**
 * 필드 아레나 — 경계(기하)는 `game/combat/bounds.ts`로 내려가고, 여기에는 **필드 스폰**만 남는다.
 *
 * 던전·월드보스는 `clampArenaPoint`/`clampFieldPoint`만 필요하므로 이 파일을 import하지 않는다
 * (서버 클로저 = 필드 스폰 표를 끌고 오지 않는다 — PR-2B). 기존 import 경로(`game/arena`)가
 * 깨지지 않도록 경계 값·함수는 그대로 re-export한다.
 */
import { fieldSpawnLimits, type ArenaBox } from './combat/bounds';

export {
  arenaLimits, arenaEdgePoint, clampArenaPoint, clampFieldArenaPoint, clampFieldPoint,
  fieldArenaLimits, fieldSpawnLimits, projectArenaPoint, type ArenaBox
} from './combat/bounds';

/**
 * 스폰 지점은 플레이어에서 적어도 이만큼(월드 단위) 떨어진다 — 화면 중앙 코앞에 튀어나오지 않게.
 * 넓은 필드에서도 이 값은 그대로다(가장 짧은 화면 방향의 밖 거리보다도 멀다).
 */
export const fieldSpawnMinDistance = 170;

/**
 * 스폰 밴드 — 화면 가장자리를 넘어선 **추가 거리의 비율**이다(2026-12-13 넓은 맵).
 *
 * 0이면 화면 가장자리 바로 밖, 1이면 `fieldSpawnExtraDistance`만큼 더 밖이다. 예전에는 플레이어에서
 * 필드 경계까지의 비율이었는데, 아레나가 4~5배로 넓어지고 카메라가 캐릭터를 따라가면서 "경계"가
 * 화면 밖으로 사라졌다 — 이제 기준은 **지금 보이는 화면**이다. 매번 같은 선이 아니라 거리도 흔들린다.
 */
export const fieldSpawnBand = { near: 0, far: 1 } as const;

/** 밴드 `far`가 더해 주는 거리(월드 단위) — 화면 밖 140까지 벌어진다. */
export const fieldSpawnExtraDistance = 140;
/** 화면 밖으로 이만큼 더 나간 자리에서 뜬다(px) — 가장자리에 딱 붙어 나타나지 않게. */
const FIELD_SPAWN_MARGIN_X = 30;
const FIELD_SPAWN_MARGIN_Y = 46;
/** 뷰포트를 아직 모를 때 쓰는 기본 화면(px) — 모바일 세로 셸과 같은 비율이다. */
const DEFAULT_FIELD_VIEWPORT = { width: 540, height: 914 };

let fieldViewport: { width: number; height: number } = { ...DEFAULT_FIELD_VIEWPORT };

/**
 * 지금 필드 화면 크기(px). 렌더러(`GameView.draw`)가 매 프레임 알려 준다 — 몹이 **화면 바로 밖**에서
 * 뜨도록 스폰 밴드가 이 값을 쓴다. 스폰 지점은 월드 좌표라 다음 스폰부터 반영된다.
 */
export function setFieldViewport(width: number, height: number): void {
  if (!(width > 0) || !(height > 0)) return;
  fieldViewport = { width, height };
}
export function fieldViewportSize(): { width: number; height: number } {
  return { ...fieldViewport };
}

/** 단위 방향 `(dx, dy)`의 화면 성분 — 아이소메트릭 `.86`/`.43` 투영. */
function screenDirection(dx: number, dy: number): { x: number; y: number } {
  return { x: (dx - dy) * .86, y: (dx + dy) * .43 };
}

/**
 * 방향 `(dx, dy)`(단위 벡터)로 **화면 테두리**를 지나는 월드 거리.
 * 화면은 두 축 중 하나만 넘어도 벗어나므로 두 축의 출발 거리 중 짧은 쪽이다.
 */
function screenExitDistance(dx: number, dy: number, viewport: { width: number; height: number }): number {
  const screen = screenDirection(dx, dy);
  const halfWidth = viewport.width / 2 + FIELD_SPAWN_MARGIN_X;
  const halfHeight = viewport.height / 2 + FIELD_SPAWN_MARGIN_Y;
  let exit = Infinity;
  if (Math.abs(screen.x) > 1e-6) exit = Math.min(exit, halfWidth / Math.abs(screen.x));
  if (Math.abs(screen.y) > 1e-6) exit = Math.min(exit, halfHeight / Math.abs(screen.y));
  return Number.isFinite(exit) ? exit : 0;
}

/** `(px, py)`에서 방향 `(dx, dy)`(단위 벡터)로 필드 경계까지 남은 거리. 경계 밖이면 0이다. */
function fieldReachAt(px: number, py: number, dx: number, dy: number, limits: ArenaBox = fieldSpawnLimits): number {
  const horizontal = px - py, vertical = px + py;
  const alongHorizontal = dx - dy, alongVertical = dx + dy;
  let reach = Infinity;
  if (Math.abs(alongHorizontal) > 1e-9) {
    const target = alongHorizontal > 0 ? limits.horizontal : -limits.horizontal;
    const distance = (target - horizontal) / alongHorizontal;
    if (distance > 0) reach = Math.min(reach, distance);
  }
  if (Math.abs(alongVertical) > 1e-9) {
    const target = alongVertical > 0 ? limits.vertical : -limits.vertical;
    const distance = (target - vertical) / alongVertical;
    if (distance > 0) reach = Math.min(reach, distance);
  }
  return Number.isFinite(reach) ? Math.max(0, reach) : 0;
}

/**
 * 일반 필드 몹이 뜨는 자리(작업 230 → 2026-12-13 넓은 맵).
 *
 * `angle` 방향으로 **화면 밖**(테두리 + `distanceRatio`만큼 더)을 고르고, 그 지점이
 * `fieldSpawnMinDistance`보다 가까우면 같은 방향의 필드 외곽까지 밀어 본 뒤
 * **반대편 → 가장 먼 외곽** 순서로 보정한다. 반환점은 항상 필드 경계 안이다.
 *
 * `distanceRatio`는 화면 테두리에서 더 나가는 비율(0~1, 기본 밴드 가운데) — 화면 크기를 모르면
 * 기본 뷰포트(540×914)를 쓴다.
 */
export function spawnArenaEnemy(
  player: { x: number; y: number },
  angle: number,
  distanceRatio: number = (fieldSpawnBand.near + fieldSpawnBand.far) / 2
): { x: number; y: number } {
  const ratio = Math.max(0, Math.min(1, distanceRatio));
  const viewport = fieldViewport;
  const spawnAlong = (direction: number) => {
    const dx = Math.cos(direction), dy = Math.sin(direction);
    const reach = fieldReachAt(player.x, player.y, dx, dy);
    // 화면 밖 + 밴드만큼 더 나가되, 최소 거리 밑으로는 내려가지 않는다(경계 밖으로는 나가지 않는다).
    const outside = screenExitDistance(dx, dy, viewport) + fieldSpawnExtraDistance * ratio;
    const distance = Math.min(reach, Math.max(outside, fieldSpawnMinDistance));
    return { x: player.x + dx * distance, y: player.y + dy * distance, reach };
  };
  const straight = spawnAlong(angle);
  if (straight.reach >= fieldSpawnMinDistance) return { x: straight.x, y: straight.y };
  // 플레이어가 외곽에 치우쳐 그 방향이 너무 가깝다 — 반대편에서 뜬다.
  const opposite = spawnAlong(angle + Math.PI);
  if (opposite.reach >= fieldSpawnMinDistance) return { x: opposite.x, y: opposite.y };
  // 양쪽 다 가까울 만큼 구석이라면 가장 먼 외곽을 고른다.
  let farthest = straight;
  for (let step = 1; step < 24; step++) {
    const candidate = spawnAlong(angle + step * Math.PI / 12);
    if (candidate.reach > farthest.reach) farthest = candidate;
  }
  return { x: farthest.x, y: farthest.y };
}
