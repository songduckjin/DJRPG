import { withWeapon } from './helpers/armed.mjs';
import './ts-loader.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { schema, account, transaction, writeSave } from '../server/database.mjs';
import { removeTempDbDirectory } from './helpers/temp-db.mjs';
const { dungeonOperation, DUNGEON_PENDING_MS } = await import('../server/dungeon.mjs');
const { parseSave, freshSave } = await import('../src/game/store.ts');
const { DungeonBattle, DUNGEON_STEP, dungeonBattleSummary } = await import('../src/game/dungeon/battle.ts');
const { DungeonLive } = await import('../src/game/dungeonLive.ts');

/**
 * 끝없는 던전 클리어 반영 (2026-11-29 제보: "클리어가 반영 안 된다").
 *
 * 계약:
 *  ① 세이브는 이미 `N층 클리어`인데 순위 기록이 `N-1`일 때 `start(N+1)`이 오면, 서버는 그 도전 기록을
 *     덮어쓰지 않고 `pending`으로 답한다 — `submit(N)`의 시드가 살아 있어 클리어가 기록된다.
 *  ② `submit`은 클라이언트가 보낸 층으로 기록한다 — 저장 단계에서 세이브가 `기록+1`로 잘려도 검증된 클리어가
 *     올라간다(예전에는 한 번 실패하면 이후 층까지 연쇄로 막혔다).
 *  ③ `submit`은 이미 기록된 층을 다시 보내도 다른 층의 도전 기록을 지우지 않는다(멱등).
 *  ④ 유예가 지난 도전 기록(앱을 닫아 전송이 사라진 경우)은 새 도전을 막지 않는다.
 *  ⑤ 클라이언트는 이전 층 클리어 전송이 끝난 뒤에 다음 층 시드를 받는다 — 레이스를 애초에 만들지 않는다.
 *  ⑥ 서버가 `pending`으로 답하면 들고 있던 요약을 먼저 올리고 다시 시작한다.
 *  ⑦ 도전 기록이 사라진 경우(`DUNGEON_NOT_STARTED`) 새 시드로 `start`를 다시 부르지 않는다(요약이 어긋난다).
 */
let db, directory, url;
const sid = id => `sid-${id}`;
const env = () => ({ TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: 'dungeon-clear-key' });
const key = () => url;
const play = (save, floor, seed) => {
  const battle = new DungeonBattle(save, floor, seed);
  while (!battle.finished && battle.steps < 6000) battle.advance(DUNGEON_STEP);
  return { battle, summary: dungeonBattleSummary(battle) };
};
async function seedAccount(id, over = {}) {
  const save = parseSave(withWeapon({ ...freshSave('male'), name: id, level: 30, ...over }, `${id}-weapon`), id);
  await db.execute({ sql: 'INSERT INTO djrpg_accounts(id,password_hash,save_json,updated_at,session_id) VALUES(?,?,?,?,?)', args: [id, 'hash', JSON.stringify(save), new Date().toISOString(), sid(id)] });
  await account(db, id);
  return save;
}
const saveFloor = (id, floor, now) => transaction(db, async tx => {
  const row = await account(tx, id);
  return writeSave(tx, row, { ...structuredClone(row.save), dungeonFloor: floor });
});
const call = (id, input, now) => dungeonOperation(db, id, input, sid(id), now, key());
const record = async id => (await db.execute({ sql: 'SELECT * FROM djrpg_dungeon_records WHERE account_id=?', args: [id] })).rows[0];
const attempt = async id => (await db.execute({ sql: 'SELECT * FROM djrpg_dungeon_attempts WHERE account_id=?', args: [id] })).rows[0];
/** 세이브 저장 시각을 흉내 낸다 — `pending` 유예 판정이 이 값을 본다. */
const touch = (id, at) => db.execute({ sql: 'UPDATE djrpg_characters SET updated_at=? WHERE account_id=?', args: [new Date(at).toISOString(), id] });

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'djrpg-dungeon-clear-'));
  url = `file:${join(directory, 'clear.db')}`;
  db = createClient({ url });
  await schema(db, env());
});
after(async () => { await db.close(); await removeTempDbDirectory(directory).catch(() => {}); });

test('클리어 직후 다음 층 start가 먼저 와도 이전 층 클리어를 잃지 않는다', async () => {
  const now = Date.now();
  await seedAccount('racer');
  const started = await call('racer', { action: 'start', floor: 1 }, now);
  const before = (await account(db, 'racer')).save;
  const played = play(before, 1, started.seed);
  assert.equal(played.summary.won, true, '이 세이브는 1층을 깬다');
  // 클라이언트: 클리어를 세이브에 적고 저장(save)한다 — 세이브는 방금 저장됐다.
  await saveFloor('racer', 1, now + 1);
  // '다음 층으로'의 start(2)가 submit(1)보다 먼저 서버에 도착한 순서.
  const blocked = await call('racer', { action: 'start', floor: 2 }, now + 2);
  assert.equal(blocked.pending, true, '아직 기록 안 된 클리어가 있으면 새 도전을 열지 않는다');
  assert.equal(blocked.pendingFloor, 1);
  assert.equal(Number((await attempt('racer')).floor), 1, '기다리는 도전 기록은 덮어쓰지 않는다');
  // 클라이언트가 들고 있던 요약을 올리면 클리어가 기록된다.
  const submitted = await call('racer', { action: 'submit', floor: 1, summary: played.summary }, now + 60_000);
  assert.equal(submitted.recorded, 1);
  assert.equal(Number((await record('racer')).cleared_floor), 1);
  assert.equal(await attempt('racer'), undefined, '기록한 층의 도전 기록은 지운다');
  // 이제 다음 층이 정상적으로 열린다.
  const next = await call('racer', { action: 'start', floor: 2 }, now + 61_000);
  assert.equal(next.started, true);
  assert.equal(Number.isInteger(next.seed), true);
  assert.equal(Number((await attempt('racer')).floor), 2);
});

test('세이브가 기록+1로 잘려 있어도 클라이언트가 보낸 층으로 클리어를 기록한다', async () => {
  const now = Date.now();
  await seedAccount('clamped');
  await saveFloor('clamped', 1, now); // 1층 클리어(기록은 아직 0)
  const first = await call('clamped', { action: 'start', floor: 1 }, now);
  let save = (await account(db, 'clamped')).save;
  const firstPlay = play(save, 1, first.seed);
  assert.equal(firstPlay.summary.won, true);
  assert.equal((await call('clamped', { action: 'submit', floor: 1, summary: firstPlay.summary }, now + 60_000)).recorded, 1);

  // 2층을 깼지만 저장 단계가 세이브를 기록+1(=2)로 자르는 상황 — 세이브의 층은 2다.
  const second = await call('clamped', { action: 'start', floor: 2 }, now + 61_000);
  save = (await account(db, 'clamped')).save;
  const secondPlay = play(save, 2, second.seed);
  assert.equal(secondPlay.summary.won, true, '이 세이브는 2층을 깬다');
  await saveFloor('clamped', 2, now + 62_000);
  // 예전 서버는 세이브의 층(2)을 그대로 claim으로 썼지만, 클라이언트가 보낸 층도 같은 값을 가리킨다.
  // 이 테스트는 그 계약(클라이언트의 층으로 기록)이 유지되는지 고정한다.
  const submitted = await call('clamped', { action: 'submit', floor: 2, summary: secondPlay.summary }, now + 120_000);
  assert.equal(submitted.recorded, 2);
  assert.equal(Number((await record('clamped')).cleared_floor), 2);
});

test('이미 기록된 층을 다시 보내도 다른 층의 도전 기록을 지우지 않는다', async () => {
  const now = Date.now();
  await seedAccount('idem');
  await saveFloor('idem', 1, now);
  const started = await call('idem', { action: 'start', floor: 1 }, now);
  const save = (await account(db, 'idem')).save;
  const played = play(save, 1, started.seed);
  await call('idem', { action: 'submit', floor: 1, summary: played.summary }, now + 60_000);
  const next = await call('idem', { action: 'start', floor: 2 }, now + 61_000);
  assert.equal(Number((await attempt('idem')).floor), 2);
  // 순위 탭의 재전송처럼 이미 기록된 층을 다시 보낸다.
  const again = await call('idem', { action: 'submit', floor: 1, summary: played.summary }, now + 62_000);
  assert.equal(again.recorded, 1);
  const left = await attempt('idem');
  assert.equal(Number(left?.floor), 2, '2층 도전 기록은 그대로 남는다');
  assert.equal(Number(left?.seed), Number(next.seed));
});

test('유예가 지난 도전 기록은 새 도전을 막지 않는다', async () => {
  const now = Date.now();
  await seedAccount('stale');
  await saveFloor('stale', 1, now);
  await call('stale', { action: 'start', floor: 1 }, now);
  // 앱을 닫아 클리어 전송이 사라진 경우 — 세이브는 1층 클리어인데 기록은 0이고 저장도 오래됐다.
  await touch('stale', now - DUNGEON_PENDING_MS - 60_000);
  const next = await call('stale', { action: 'start', floor: 2 }, now + 1_000);
  assert.equal(next.pending, undefined);
  assert.equal(next.started, true);
  assert.equal(Number((await attempt('stale')).floor), 2);
  // 클라이언트가 명시적으로 강제하면 유예 중에도 새 도전을 연다(교착 방지).
  await saveFloor('stale', 2, now + 2_000);
  const forced = await call('stale', { action: 'start', floor: 3, force: true }, now + 3_000);
  assert.equal(forced.started, true);
  assert.equal(Number((await attempt('stale')).floor), 3);
});

/** 클라이언트 `DungeonLive` — fetch를 가로채 요청 순서를 본다. */
function stubFetch(handler) {
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    calls.push(body.action === 'start' ? `start:${body.floor}` : body.action);
    const answer = await handler(body);
    return { ok: answer.ok !== false, status: answer.status ?? 200, json: async () => answer.data ?? answer };
  };
  return { calls, restore: () => { globalThis.fetch = previous; } };
}
const fakeSync = save => ({
  save, session: { guest: false, token: 'token' }, flushed: 0, queued: 0,
  flush() { this.flushed++; return Promise.resolve(true); },
  markDirty() {}, queueSave() { this.queued++; }
});
const standing = { standing: { top: [], total: 0 }, guest: false, recorded: 0, now: 1 };
const floorSummary = { won: true, steps: 200, seconds: 3.4, heroHp: 100, heroHpMax: 140, enemyHp: 0, slain: 7, digest: '0badf00d' };

test('클라이언트는 이전 층 클리어 전송이 끝난 뒤에 다음 층 시드를 받는다', async () => {
  let release;
  const stub = stubFetch(body => {
    if (body.action === 'submit') return new Promise(resolve => { release = () => resolve({ data: { ...standing, recorded: 1 } }); });
    return { data: { started: true, floor: body.floor, startedAt: 1, seed: 7 } };
  });
  try {
    const save = parseSave(freshSave('male'), 'client-wait');
    const live = new DungeonLive(fakeSync(save));
    const submitting = live.submit(1, floorSummary);
    const beginning = live.begin(2);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(stub.calls, ['submit'], '전송이 끝나기 전에는 start를 보내지 않는다');
    release();
    assert.equal(await submitting, true);
    const start = await beginning;
    assert.deepEqual(stub.calls, ['submit', 'start:2']);
    assert.equal(start.seed, 7);
  } finally { stub.restore(); }
});

test('서버가 pending으로 답하면 들고 있던 클리어 요약을 먼저 올린다', async () => {
  let started = 0;
  const stub = stubFetch(body => {
    if (body.action === 'start') {
      started++;
      return { data: started === 1 ? { started: false, pending: true, pendingFloor: 1, floor: 2, now: 1 } : { started: true, floor: 2, startedAt: 5, seed: 11 } };
    }
    return { data: { ...standing, recorded: 1 } };
  });
  try {
    const save = parseSave(freshSave('male'), 'client-pending');
    const sync = fakeSync(save);
    const live = new DungeonLive(sync);
    live.rememberClear(1, floorSummary);
    const start = await live.begin(2);
    assert.deepEqual(stub.calls, ['start:2', 'submit', 'start:2']);
    assert.equal(start.seed, 11);
    assert(sync.flushed >= 1, '요약을 올리기 전에 세이브를 먼저 저장한다');
  } finally { stub.restore(); }
});

test('도전 기록이 사라졌으면 새 시드로 다시 시작하지 않는다', async () => {
  const stub = stubFetch(body => {
    if (body.action === 'start') return { data: { started: true, floor: body.floor, startedAt: 1, seed: 3 } };
    return { ok: false, status: 409, data: { code: 'DUNGEON_NOT_STARTED', error: '던전 도전 시작이 서버에 기록되지 않았습니다.' } };
  });
  try {
    const save = parseSave(freshSave('male'), 'client-not-started');
    const live = new DungeonLive(fakeSync(save));
    const ok = await live.submit(1, floorSummary);
    assert.equal(ok, false);
    assert.deepEqual(stub.calls, ['submit'], 'NOT_STARTED에서 start를 다시 부르면 요약이 영영 어긋난다');
  } finally { stub.restore(); }
});

test('서버가 검증한 층이 세이브보다 앞서면 세이브를 그 층으로 맞춘다', async () => {
  const stub = stubFetch(() => ({ data: { ...standing, recorded: 2 } }));
  try {
    const save = parseSave(freshSave('male'), 'client-adopt');
    save.dungeonFloor = 1;
    const sync = fakeSync(save);
    const live = new DungeonLive(sync);
    assert.equal(await live.submit(2, floorSummary), true);
    assert.equal(sync.save.dungeonFloor, 2, '클램프로 밀린 세이브를 기록에 맞춘다');
    assert(sync.queued >= 1, '맞춘 세이브를 다시 저장하도록 예약한다');
  } finally { stub.restore(); }
});
