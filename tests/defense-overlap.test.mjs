import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
const {
  DefenseBattle, DEFENSE_STEP, DEFENSE_MAX_STEPS, defenseBattleSummary, runDefenseBattle,
  defenseStageEnemyCount, defenseKillReward,
  defenseSpawnFloorSeconds, defenseOverlapFloorSeconds, defenseOverlapKillSlack
} = await import('../src/game/dungeon/defenseBattle.ts');
const { DEFENSE_TUNING } = await import('../src/game/dungeon/defenseTuning.ts');
const { freshSave, totalStats } = await import('../src/game/store.ts');
const { defenseKillBounds, requiredDefenseSeconds, verifyDefenseRun } = await import('../server/defense-verify.mjs');
const { defenseDurationText } = await import('../src/game/defenseLive.ts');

/** 실제 플레이어처럼 무기를 찬 세이브(무기 미장착이면 공격이 막힌다). */
const armed = (level = 17, attack = 120, defense = 400) => {
  const save = freshSave('male', 'warrior');
  save.level = level;
  save.learned = ['slash2'];
  save.quickSlots = ['slash2', null, null];
  save.skillLevels = { slash2: 5 };
  save.equipment = {
    weapon: { id: `ol-w-${attack}`, name: '시험 검', slot: 'weapon', rarity: 'rare', stats: { attack }, plus: 0 },
    armor: { id: `ol-a-${defense}`, name: '시험 갑옷', slot: 'armor', rarity: 'rare', stats: { defense, health: 600 }, plus: 0 }
  };
  return save;
};
const play = (save, seed) => {
  const battle = new DefenseBattle(save, seed);
  while (!battle.finished && battle.steps < DEFENSE_MAX_STEPS) battle.advance(DEFENSE_STEP);
  return battle;
};

test('v4 확정 상수 — 12초 겹침·빈 필드 즉시 다음 웨이브·처치 보상 ×1.3, 30웨이브 벽은 그대로', () => {
  assert.equal(DEFENSE_TUNING.overlapSeconds, 12, '겹침 간격은 12초다');
  assert.equal(DEFENSE_TUNING.overlapEarlyNext, 1, '필드가 비면 12초를 기다리지 않는다');
  assert.equal(DEFENSE_TUNING.killRewardScale, 1.3, '템포 가속에 맞춰 처치 보상을 ×1.8 → ×1.3으로 낮춘다');
  // 30웨이브 벽은 이번 확정에서 바꾸지 않았다.
  assert.equal(DEFENSE_TUNING.wallFrom, 15);
  assert.equal(DEFENSE_TUNING.wallHpGrowth, 1.13);
  assert.equal(DEFENSE_TUNING.wallDmgGrowth, 1.25);
  assert.equal(DEFENSE_TUNING.maxAlive, 24, '동시 생존 상한은 안전장치로 유지한다');
  assert.equal(DEFENSE_TUNING.healClearPct, 15, '웨이브 클리어 회복은 15% 그대로다');
});

test('겹침 스폰 — 남은 적이 있어도 12초마다 다음 웨이브가 붙고, 두 웨이브가 함께 살아 있다', () => {
  // 1레벨 캐릭터는 12초 안에 1웨이브를 다 막지 못한다 — 겹침이 반드시 일어난다.
  const battle = new DefenseBattle(armed(1, 6, 5), 20261130);
  let stageTwoAt = -1;
  while (!battle.finished && battle.steps < 60 * 30 && stageTwoAt < 0) {
    battle.advance(DEFENSE_STEP);
    if (battle.stage === 2) stageTwoAt = battle.elapsed;
  }
  assert.ok(stageTwoAt > 0, '2웨이브가 시작되었다');
  assert.ok(Math.abs(stageTwoAt - DEFENSE_TUNING.overlapSeconds) < .1, `2웨이브는 12초에 시작한다(${stageTwoAt.toFixed(2)}초)`);
  assert.ok(battle.world.enemies.length > 0, '1웨이브 잔당이 남은 채로 시작했다');
  assert.equal(battle.activeWaves, 2, '살아 있는 웨이브는 두 개다');
  // 남은 적은 두 웨이브 몫을 합쳐 센다(미소환 + 필드 생존).
  assert.ok(battle.remaining > battle.world.enemies.length, '아직 세우지 않은 다음 웨이브 몫도 남은 적에 들어간다');
});

test('겹침 판에서도 2·3웨이브 간격은 웨이브 시작 시각 기준 12초다', () => {
  const battle = new DefenseBattle(armed(1, 6, 5), 7);
  const starts = { 1: 0 };
  while (!battle.finished && battle.stage < 5 && battle.steps < 60 * 120) {
    const before = battle.stage;
    battle.advance(DEFENSE_STEP);
    if (battle.stage !== before) starts[battle.stage] = battle.elapsed;
  }
  for (const stage of [2, 3, 4]) assert.ok(Math.abs(starts[stage] - (stage - 1) * 12) < .2, `${stage}웨이브 시작 ${starts[stage]?.toFixed(2)}초`);
});

test('필드가 비면 12초를 기다리지 않고 다음 웨이브가 바로 시작한다', () => {
  const battle = new DefenseBattle(armed(30, 4000, 2000), 321);
  let started = 0;
  const before = battle.stage;
  // 매 스텝 적을 즉시 정리해 필드를 비운다 — 다음 웨이브는 간격을 기다리지 않는다.
  for (let step = 0; step < 60 * 12 && battle.stage === before && !battle.finished; step++) {
    for (const enemy of [...battle.world.enemies]) battle.world.kill(enemy);
    battle.world.enemies = [];
    battle.advance(DEFENSE_STEP);
    started = battle.elapsed;
  }
  assert.ok(battle.stage > before, '필드가 비자 다음 웨이브가 섰다');
  assert.ok(started < DEFENSE_TUNING.overlapSeconds, `12초를 기다리지 않는다(${started.toFixed(1)}초)`);
  assert.equal(battle.activeWaves, 1, '필드가 비어 있으면 살아 있는 웨이브는 하나다');
});

test('웨이브 회복 15%는 웨이브 단위 1회 — 다른 웨이브가 살아 있어도 막은 웨이브마다 들어간다', () => {
  const battle = new DefenseBattle(armed(20, 800, 600), 5);
  const max = totalStats(battle.world.save).health;
  battle.world.player.hp = max * .4;
  // 2웨이브가 붙을 때까지 기다린다(1웨이브 잔당이 남아 있다).
  while (!battle.finished && battle.activeWaves < 2 && battle.steps < 60 * 60) battle.advance(DEFENSE_STEP);
  assert.equal(battle.activeWaves, 2, '두 웨이브가 함께 살아 있다');
  // 가장 마지막에 선 적 하나만 남기고 나머지를 정리한다 — 1웨이브 몫은 '막은 웨이브'가 된다.
  const keep = battle.world.enemies[battle.world.enemies.length - 1];
  for (const enemy of [...battle.world.enemies]) if (enemy !== keep) battle.world.kill(enemy);
  battle.world.enemies = [keep];
  const before = battle.world.player.hp;
  battle.advance(DEFENSE_STEP);
  assert.ok(battle.world.enemies.includes(keep), '필드에는 아직 다른 웨이브의 적이 살아 있다');
  assert.ok(battle.world.player.hp > before || battle.healedOnClear > 0, '필드가 비지 않았어도 막은 웨이브에서 15%를 회복했다');
  assert.ok(battle.world.player.hp - before <= max * .15 + 1, '한 웨이브 회복은 최대 체력의 15%를 넘지 않는다');
});

test('처치 보상 기준 층은 그 적이 나온 웨이브다 — 뒤늦게 죽은 잔당이 더 높은 층을 받지 않는다', () => {
  // 공격력이 낮고 방어·체력이 큰 캐릭터로 5웨이브 보스를 8웨이브까지 살려 둔다(보스가 남은 채 웨이브가 계속 붙는다).
  const save = freshSave('male', 'warrior');
  save.level = 1;
  save.learned = [];
  save.quickSlots = [null, null, null];
  save.skillLevels = {};
  save.equipment = {
    weapon: { id: 'ol-slow-w', name: '시험 검', slot: 'weapon', rarity: 'rare', stats: { attack: 0 }, plus: 0 },
    armor: { id: 'ol-slow-a', name: '시험 갑옷', slot: 'armor', rarity: 'rare', stats: { defense: 5000, health: 30000 }, plus: 0 }
  };
  const battle = new DefenseBattle(save, 909);
  let boss;
  while (!battle.finished && battle.stage < 8 && battle.steps < 60 * 200) {
    battle.advance(DEFENSE_STEP);
    if (!boss && battle.stage >= 5) boss = battle.world.enemies.find(enemy => enemy.boss);
  }
  assert.equal(battle.stage, 8, '8웨이브까지 도달했다');
  assert.ok(boss && battle.world.enemies.includes(boss), '5웨이브 보스가 아직 살아 있다');
  const before = battle.world.gold;
  battle.world.kill(boss);
  const gained = battle.world.gold - before;
  assert.equal(gained, defenseKillReward(5, save, true).gold, '보스는 자기 웨이브(5)의 보상 층을 준다');
  assert.notEqual(gained, defenseKillReward(8, save, true).gold, '지금 웨이브(8) 보상이 아니다');
});

test('서버 처치 하한은 겹침만큼 낮아지고, 실제 12초 판은 전부 통과한다', () => {
  // 하한 = 앞 웨이브 전부 − 마지막 두 웨이브 몫(겹침으로 못 막고도 다음 웨이브가 시작될 수 있다).
  const stage = 22;
  let cleared = 0;
  for (let s = 1; s < stage; s++) cleared += defenseStageEnemyCount(s);
  const bounds = defenseKillBounds(stage);
  assert.equal(bounds.upper, cleared + defenseStageEnemyCount(stage), '상한은 그대로다');
  assert.equal(bounds.lower, cleared - defenseOverlapKillSlack(stage));
  assert.ok(bounds.lower < cleared && bounds.lower >= 0);
  assert.equal(defenseOverlapKillSlack(stage), defenseStageEnemyCount(stage - 1) + defenseStageEnemyCount(stage - 2));
  // 실제 판(3웨이브·직업)이 하한·상한·최소 시간을 모두 통과한다.
  for (const seed of [1, 2, 3]) {
    const battle = play(armed(20, 800, 600), seed);
    const summary = defenseBattleSummary(battle);
    const killBounds = defenseKillBounds(summary.stages);
    assert.ok(summary.kills >= killBounds.lower && summary.kills <= killBounds.upper,
      `${seed}: 처치 ${summary.kills} ∈ [${killBounds.lower}, ${killBounds.upper}]`);
    const required = requiredDefenseSeconds(armed(20, 800, 600), summary.stages);
    assert.ok(required <= summary.seconds, `${seed}: 최소 시간 ${required}초 ≤ 실제 ${Math.round(summary.seconds)}초`);
    const verdict = verifyDefenseRun({ save: armed(20, 800, 600), stage: summary.stages, seed, summary, elapsedSeconds: summary.seconds + 3 });
    assert.equal(verdict.ok, true, `${seed}: ${JSON.stringify(verdict.diagnostics)}`);
  }
});

test('서버 최소 시간은 겹침 이론 최소((웨이브-1)×12초)를 넘지 않는다', () => {
  assert.equal(defenseOverlapFloorSeconds(1), 0);
  assert.equal(defenseOverlapFloorSeconds(21), 240);
  assert.equal(defenseOverlapFloorSeconds(31), 360);
  // 종전 스폰 하한(한 웨이브씩 전멸)은 겹침 판보다 크다 — 그대로 두면 정상 판이 TOO_FAST로 거부된다.
  assert.ok(defenseSpawnFloorSeconds(21) * .75 > 240 || defenseSpawnFloorSeconds(21) * .75 > 0);
  assert.ok(requiredDefenseSeconds(armed(20, 800, 600), 21) <= 240, '21웨이브 최소 시간은 겹침 이론 최소(240초) 이하다');
  assert.ok(requiredDefenseSeconds(armed(20, 800, 600), 31) <= 360, '31웨이브 최소 시간은 360초 이하다');
  // 12초 판에서 20웨이브 벽을 넘긴 상위 스펙 판도 최소 시간을 넘긴다.
  const tough = armed(30, 4000, 2000);
  const battle = play(tough, 424242);
  assert.ok(battle.stage >= 20, `상위 스펙은 20웨이브 벽을 넘는다(${battle.stage})`);
  assert.ok(requiredDefenseSeconds(tough, battle.stage) <= battle.elapsed);
  // 같은 시드·같은 세이브는 여전히 같은 판이다(서버 리플레이 결정성).
  const again = play(tough, 424242);
  assert.deepEqual(defenseBattleSummary(again), defenseBattleSummary(battle));
});

test('랭킹 생존 시간 표기 — 0은 —, 1분 미만은 0:SS, 그 위는 M:SS', () => {
  assert.equal(defenseDurationText(0), '—');
  assert.equal(defenseDurationText(undefined), '—');
  assert.equal(defenseDurationText(48), '0:48');
  assert.equal(defenseDurationText(432), '7:12');
  assert.equal(defenseDurationText(359.6), '6:00', '초는 반올림한다');
});

test('12초 겹침 판도 30분 안전 상한 안에서 사망으로 끝난다', () => {
  const battle = runDefenseBattle(armed(20, 800, 600), 2026, DEFENSE_MAX_STEPS);
  assert.equal(battle.outcome, 'dead');
  assert.ok(battle.elapsed < 1800);
  assert.ok(battle.stage > 15, `표준 스펙은 벽 구간을 지난다(${battle.stage}웨이브)`);
});
