import './ts-loader.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { schema, account, transaction, reconcileItems } from '../server/database.mjs';
import { clampSaveProgress, itemWithinBounds, mintFloorFor, rewardBudget, MAX_FLOOR, DEFENSE_REWARD_FLOOR_CAP } from '../server/save-guard.mjs';
import { withRandom, seededRandom } from '../src/game/rng.ts';
const { defenseRewardFloor } = await import('../src/game/dungeon/defenseBattle.ts');
const { rollItem } = await import('../src/game/items.ts');
const { parseSave, freshSave } = await import('../src/game/store.ts');

/**
 * 새로 만들어지는 아이템의 능력치 상한 (보안 감사 2026-11-30, VULN-02).
 *
 * 예전 저장 경로는 상한의 근거 층을 `도달 층 + rewardBudget.bosses`로 잡았다. 그 보스 수는 마지막 저장
 * 이후 흐른 시간에 비례하므로(초당 6처치), 10분만 지나도 상한이 120층 넘게 열려 **실제 최고 층(`MAX_FLOOR`)** 과
 * 무관하게 공격력 1,400짜리 전설 무기가 `200 OK`로 저장·장착되고 전투력 순위 1위가 됐다.
 *
 * 지금의 계약:
 *  ① 상한의 근거 층(`mintFloorFor`)은 **서버가 아는 진행**(필드 도달 층 + 서버가 인정하는 보스 증가분, 던전
 *     최고층, 방어전 보상 층)에서만 나오고 `MAX_FLOOR`을 넘지 않는다.
 *  ② 시간이 흐르기만 해서는 상한이 열리지 않는다(같은 진행이면 60초든 12시간이든 같은 값).
 *  ③ 정상 드롭은 어느 층에서든 상한 안에 있다 — 오프라인 정산처럼 한 창에서 여러 층을 올려도 오탐이 없다.
 */
const weapon = attack => ({ id: `mint-weapon-${attack}`, name: '군주의 대검', slot: 'weapon', rarity: 'legendary', kind: 'equipment', stats: { attack }, plus: 0 });
/** 그 상한에서 통과하는 가장 큰 공격력(감사 스크립트와 같은 이진 탐색). */
const maxAcceptedAttack = mintFloor => {
  let lo = 0, hi = 100_000;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (itemWithinBounds({ ...weapon(mid) }, mintFloor)) lo = mid; else hi = mid - 1;
  }
  return lo;
};
const saveOf = over => ({ ...parseSave({ ...freshSave('male'), name: '장인' }, undefined), tutorial: 3, ...over });

test('상한의 근거 층은 경과 시간이 아니라 서버가 아는 진행이다', () => {
  const previous = saveOf({ floor: 1, maxFloor: 1, bossKills: 0 });
  const hours = [0, 60, 600, 3600, 43_200];
  assert.deepEqual(hours.map(seconds => mintFloorFor(previous, previous, seconds)), [1, 1, 1, 1, 1], '진행이 없으면 시간이 흘러도 1층');
  // 통과하는 최대 공격력도 시간과 무관하게 같은 값이다(감사 보고서의 회귀 기준).
  const ceiling = hours.map(seconds => maxAcceptedAttack(mintFloorFor(previous, previous, seconds)));
  assert.equal(new Set(ceiling).size, 1, `같은 상한이어야 한다: ${ceiling.join(', ')}`);
  // 감사 재현: 10분 경과 상태에서 공격력 1,400 전설 무기 — 예전에는 통과했다.
  assert.equal(itemWithinBounds(weapon(1_400), mintFloorFor(previous, previous, 600)), false, '1,400은 상한 밖');
  assert.ok(maxAcceptedAttack(mintFloorFor(previous, previous, 600)) < 300, '1층 진행의 상한은 300 미만');
});

test('상한은 필드 도달 층·던전 최고층·방어전 보상 층을 따른다', () => {
  assert.equal(mintFloorFor(saveOf({ maxFloor: 20, floor: 20, bossKills: 30 }), saveOf({ maxFloor: 20 }), 0), 20, '필드 20층');
  assert.equal(mintFloorFor(saveOf({ maxFloor: 40, floor: 40, bossKills: 90 }), saveOf({ maxFloor: 40 }), 0), MAX_FLOOR, '최고 층 상한');
  assert.equal(mintFloorFor(saveOf({ maxFloor: 1, dungeonFloor: 7 }), saveOf({ dungeonFloor: 7 }), 0), 8, '던전 7층 + 아직 안 올린 클리어 여유');
  assert.equal(mintFloorFor(saveOf({ maxFloor: 1, defenseStage: 99 }), saveOf({ defenseStage: 99 }), 0), DEFENSE_REWARD_FLOOR_CAP, '방어전 보상 층은 20에서 포화');
  // 방어전 보상 층의 원본(`defenseBattle.ts`)과 값이 같고, 모든 스테이지에서 상한 안에 들어간다.
  for (let stage = 1; stage <= 40; stage++) {
    assert.ok(defenseRewardFloor(stage) <= mintFloorFor(saveOf({ maxFloor: 1, defenseStage: stage }), saveOf({ defenseStage: stage }), 0), `${stage}스테이지 보상 층`);
  }
  // 세이브가 최고 층 40을 주장해도 **보스 처치 증가분**이 없으면 상한은 서버가 아는 층 그대로다.
  assert.equal(mintFloorFor(saveOf({ maxFloor: 3, bossKills: 2 }), saveOf({ maxFloor: 40, bossKills: 2 }), 60), 3);
  // 서버가 인정하는 보스 증가분(이 창의 예산)까지만 열린다 — 예산을 넘는 주장은 잘린다.
  const previous = saveOf({ maxFloor: 3, bossKills: 2 });
  const budget = rewardBudget(previous, 60).bosses;
  assert.equal(mintFloorFor(previous, saveOf({ bossKills: 2 + budget + 500 }), 60), Math.min(MAX_FLOOR, 3 + budget), '예산을 넘는 보스 주장은 잘린다');
  assert.equal(mintFloorFor(previous, saveOf({ bossKills: 2 + 1 }), 60), 4, '인정되는 만큼은 열린다(보스 1마리 = 1층)');
});

test('정상 드롭은 모든 층에서 상한 안에 있다(오탐 없음)', () => {
  const jobs = ['warrior', 'archer', 'mage'];
  for (let floor = 1; floor <= MAX_FLOOR; floor++) {
    const previous = saveOf({ floor, maxFloor: floor, bossKills: floor });
    const mintFloor = mintFloorFor(previous, saveOf({ floor, maxFloor: floor, bossKills: floor }), 0);
    const drops = [];
    withRandom(seededRandom(9000 + floor), () => {
      for (let index = 0; index < 80; index++) drops.push(rollItem(floor, false, index % 3 === 0, jobs[index % 3]));
    });
    for (const drop of drops) assert.equal(itemWithinBounds(drop, mintFloor), true, `${floor}층 ${drop.rarity} ${drop.slot}`);
  }
});

test('오프라인 정산처럼 한 창에서 여러 층을 올려도 그 층의 드롭이 통과한다', () => {
  // 12시간 방치: 세이브는 1층에서 20층까지 오르고 그 층들에서 드롭이 생긴다. 서버 기록(직전 세이브)은 1층이다.
  const previous = saveOf({ floor: 1, maxFloor: 1, bossKills: 0 });
  const incoming = saveOf({ floor: 20, maxFloor: 20, bossKills: 19, kills: 1200 });
  const mintFloor = mintFloorFor(previous, incoming, 43_200);
  assert.equal(mintFloor, 20, '보스 처치 증가분이 상한에 반영된다');
  // 저장 단계도 같은 20층을 인정해야 한다 — 두 값이 어긋나면 정상 보상이 거부된다.
  const clamped = structuredClone(incoming);
  clampSaveProgress(previous, clamped, { elapsedSeconds: 43_200 });
  assert.equal(clamped.maxFloor, 20, '저장 가드도 20층을 받아들인다');
  const drops = [];
  withRandom(seededRandom(4242), () => { for (let index = 0; index < 80; index++) drops.push(rollItem(20, false, index % 2 === 0, 'warrior')); });
  for (const drop of drops) assert.equal(itemWithinBounds(drop, mintFloor), true, `${drop.rarity} ${drop.slot}`);
});

// ── 저장 경로(색인·소유 기록)에서 직접 확인한다 ──────────────────────────────
let db, directory, url;
const env = () => ({ TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: 'item-mint-floor-key' });
const seed = async id => {
  const save = saveOf({ bag: [], dungeonFloor: 0 });
  await db.execute({ sql: 'INSERT INTO djrpg_accounts(id,password_hash,save_json,updated_at,session_id) VALUES(?,?,?,?,?)', args: [id, 'hash', JSON.stringify(save), new Date().toISOString(), `sid-${id}`] });
  await account(db, id);
};
const mint = (id, items, elapsedSeconds) => transaction(db, async tx => {
  const row = await account(tx, id);
  const next = saveOf({ bag: items });
  await reconcileItems(tx, id, row.save, next, { slot: row.slot, elapsedSeconds });
  return next;
});
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'djrpg-item-mint-floor-'));
  url = `file:${join(directory, 'floor.db')}`;
  db = createClient({ url });
  await schema(db, env());
});
after(async () => { await db.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {}); });

test('저장 경로는 10분이 지나도 상한 밖 장비를 받아 주지 않는다', async () => {
  await seed('mint-floor-cheat');
  await assert.rejects(mint('mint-floor-cheat', [weapon(1_400)], 600), error => error?.code === 'INVALID_ITEM', '공격력 1,400은 거부');
  await assert.rejects(mint('mint-floor-cheat', [weapon(60)], 43_200), error => error?.code === 'INVALID_ITEM', '12시간이 지나도 1층 상한 밖');
  assert.equal((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM djrpg_item_owners WHERE account_id=?', args: ['mint-floor-cheat'] })).rows[0].n, 0, '소유 기록이 생기지 않는다');
});

test('저장 경로는 그 층의 정상 드롭을 그대로 받아 준다', async () => {
  await seed('mint-floor-honest');
  const drop = withRandom(seededRandom(777), () => rollItem(1, false, false, 'warrior'));
  const saved = await mint('mint-floor-honest', [drop], 600);
  assert.equal(saved.bag.length, 1);
  assert.equal((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM djrpg_item_owners WHERE account_id=?', args: ['mint-floor-honest'] })).rows[0].n, 1);
});
