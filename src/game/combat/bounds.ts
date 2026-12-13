/**
 * 아레나·필드 경계 (DOM-free 순수 기하).
 *
 * 전투가 서는 자리를 자르는 **좌표 규칙만** 여기 있다. 어떤 몹이 어디서 뜨는지(필드 스폰 밴드)는
 * 필드의 일이라 `game/arena.ts`에 남는다 — 던전·월드보스처럼 필드를 쓰지 않는 전투가 서버에서 돌 때
 * 스폰 표까지 끌고 들어오지 않게 하려고 경계 계산만 따로 내렸다(PR-2B).
 *
 * 좌표는 아이소메트릭 화면축(`.86`/`.43` 투영) **이전**의 월드 값이다.
 *
 * ## 상자 세 개 (2026-12-13 넓은 필드)
 * 이 파일은 서로 다른 세 개의 경계를 들고 있다. 부르는 쪽이 어느 것을 쓰는지가 곧 그 전투의 성격이다.
 *  · `arenaLimits`(120×180) — **던전·무한 방어전·월드보스**의 전투 상자. 넓은 필드 개편에서도
 *    **값을 바꾸지 않았다**(기존 계약·테스트 그대로).
 *  · `fieldArenaLimits`(520×900) — **일반 필드**에서 캐릭터·넉백이 서는 상자. 종전 120×180의 4~5배다.
 *    카메라가 캐릭터를 따라가므로 플레이어는 이 상자 안에서 넓게 움직이고 화면에는 그 일부만 보인다.
 *  · `fieldSpawnLimits`(1040×1800) — 일반 필드 몹이 **걸어 들어오는** 바깥 테두리(작업 230).
 */

/** 한 상자의 반폭(아이소메트릭 화면축 기준). */
export type ArenaBox = { horizontal: number; vertical: number };

// Limits are expressed in isometric screen axes before the .86/.43 projection.
// They leave room for the HUD, skill bar, and character art on narrow phones.
/** 던전·무한 방어전·월드보스가 함께 쓰는 전투 상자 — **넓은 필드 개편에서도 그대로**다. */
export const arenaLimits = { horizontal: 120, vertical: 180 } as const;

/** 일반 필드에서 캐릭터가 서는 상자 — 종전 120×180의 4~5배(2026-12-13 `넓은 맵·다수 젠`). */
export const fieldArenaLimits = { horizontal: 520, vertical: 900 } as const;

// 일반 필드 몹이 걸어 들어오는 **바깥 테두리**(작업 230, 사용자 요청 "몹들이 필드 멀리서 뜨도록
// 랜덤하게 뜨게좀 해줘"). 아레나는 플레이어와 전투가 머무는 가운데 상자이고, 이 상자는 화면
// 가장자리까지 잇는 필드다 — 세로 값이 큰 이유는 아이소메트릭 `.43` 압축 때문이다. 던전
// (`game/dungeon/battle.ts`)은 `arenaLimits`·`clampArenaPoint`만 쓰므로 이 상자를 넓혀도 던전 경계는 그대로다.
/** 일반 필드 몹의 바깥 테두리 — 넓은 필드 아레나의 두 배(화면 밖 사방에서 뜬다). */
export const fieldSpawnLimits = { horizontal: 1040, vertical: 1800 } as const;

export function projectArenaPoint(x: number, y: number, width: number, height: number): [number, number] {
  return [width / 2 + (x - y) * .86, height / 2 + (x + y) * .43];
}

function clampTo(x: number, y: number, limits: ArenaBox): { x: number; y: number } {
  const horizontal = Math.max(-limits.horizontal, Math.min(limits.horizontal, x - y));
  const vertical = Math.max(-limits.vertical, Math.min(limits.vertical, x + y));
  return { x: (horizontal + vertical) / 2, y: (vertical - horizontal) / 2 };
}

/** `limits`를 비우면 던전·방어전·월드보스의 계약인 `arenaLimits`다. */
export function clampArenaPoint(x: number, y: number, limits: ArenaBox = arenaLimits): { x: number; y: number } {
  return clampTo(x, y, limits);
}

/** 일반 필드 아레나(520×900)로 자른다 — 필드 캐릭터·넉백의 경계. */
export function clampFieldArenaPoint(x: number, y: number): { x: number; y: number } {
  return clampTo(x, y, fieldArenaLimits);
}

/** 플레이어가 머무는 아레나가 아니라 **필드 전체** 경계로 자른다 — 멀리서 스폰된 적이 첫 프레임에
 *  아레나 안으로 순간이동하지 않고 외곽에서 걸어 들어오게 하는 데 쓴다(작업 230). */
export function clampFieldPoint(x: number, y: number, limits: ArenaBox = fieldSpawnLimits): { x: number; y: number } {
  return clampTo(x, y, limits);
}

/** 그 상자에서 얼마나 벗어났는가 — 1 이하면 안쪽, 1보다 크면 그만큼 바깥이다(좌우·앞뒤 중 먼 쪽). */
function arenaOverflow(x: number, y: number, limits: ArenaBox): number {
  return Math.max(Math.abs(x - y) / limits.horizontal, Math.abs(x + y) / limits.vertical);
}

/**
 * 넉백이 몹을 데려갈 수 있는 자리 — **전투 경계(`limits`) 밖으로 밀려나지 않는다**(작업 264).
 *
 * `from`은 이번 프레임에 걸어온 자리(밀리기 전), `to`는 평타·스킬·블러드 레이지가 민 자리다.
 *
 * ① 아레나 안에 있던 몹: 민 자리가 경계를 넘으면 **경계 위에서 멈춘다**. 예전에는 필드 경계
 *    (`fieldSpawnLimits`)까지만 막아서, 맞은 몹이 아레나 밖으로 밀려나면 아레나에
 *    막힌 전사가 따라가지도 때리지도 못했다.
 * ② 아직 아레나 밖(필드 외곽 스폰 밴드)에서 걸어 들어오는 중인 몹: **더 바깥으로는 나가지 않는다**.
 *    제자리를 지키거나, 민 방향이 안쪽·옆이라면 그만큼은 움직인다 — 멀리서 뜬 몹이 걸어 들어오는
 *    동작(작업 230)은 그대로다.
 *
 * `limits`를 비우면 던전·방어전·월드보스의 `arenaLimits`다. 일반 필드는 자기 아레나(`fieldArenaLimits`)를
 * 넘긴다 — 넓은 필드에서 120×180 상자로 넉백을 자르면 모든 몹이 중앙에 갇힌다.
 */
export function clampKnockbackPoint(from: { x: number; y: number }, to: { x: number; y: number }, limits: ArenaBox = arenaLimits): { x: number; y: number } {
  if (arenaOverflow(from.x, from.y, limits) <= 1 + 1e-9) return clampTo(to.x, to.y, limits);
  return arenaOverflow(to.x, to.y, limits) > arenaOverflow(from.x, from.y, limits) ? { x: from.x, y: from.y } : { x: to.x, y: to.y };
}

export function arenaEdgePoint(angle: number, limits: ArenaBox = arenaLimits): { x: number; y: number } {
  const x = Math.cos(angle), y = Math.sin(angle);
  const horizontal = x - y, vertical = x + y;
  const scale = Math.min(limits.horizontal / Math.max(1e-6, Math.abs(horizontal)), limits.vertical / Math.max(1e-6, Math.abs(vertical)));
  return { x: x * scale, y: y * scale };
}
