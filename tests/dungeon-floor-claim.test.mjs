import './ts-loader.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { account } from '../server/database.mjs';
import { accountEndpoint } from '../server/endpoints/account.mjs';
import { withWeapon } from './helpers/armed.mjs';
const { dungeonOperation } = await import('../server/dungeon.mjs');
const { tokenPayload } = await import('../server/auth.mjs');
const { parseSave, freshSave } = await import('../src/game/store.ts');
const { DungeonBattle, DUNGEON_STEP, dungeonBattleSummary } = await import('../src/game/dungeon/battle.ts');

/**
 * 끝없는 던전 클리어의 **기록 가능 층** (보안 감사 2026-11-30, VULN-01).
 *
 * 예전 `submit`은 클라이언트가 보낸 `floor`를 그대로 claim으로 삼았고, 순위 기록이 비어 있는 계정
 * (`current===0`)이면 `기록+1`보다 깊은 층도 **검증·도전 기록 없이** 그대로 기록했다. 그래서 새 계정이
 * ① 세이브에 `dungeonFloor:1`을 적고(서버가 기록+1까지 허용) ② `start` 없이 `submit(floor:10)`을 보내면
 * 두 번의 요청으로 순위 1위가 됐다(공개 감사 보고서 `work/djrpg-security-audit-2026-11-30.md`의 로컬 재현).
 *
 * 지금의 계약:
 *  ① claim은 **세이브가 주장하는 층**을 넘지 않고, 세이브의 층은 저장 단계가 `기록+1`까지만 올린다.
 *  ② 한 층 이상 뛰는 주장은 `DUNGEON_OUT_OF_ORDER`으로 거부한다(따라잡기 예외는 세이브가 이미 2층 이상을
 *     주장하는 배포 이전 계정뿐 — 새 계정은 그런 세이브를 만들 수 없다).
 *  ③ 정상 플레이는 그대로다: `start` → (충분한 시간) → `submit(층)`이 기록되고, 층을 보내지 않는 예전
 *     클라이언트도 세이브의 층으로 같은 결과를 얻는다.
 */
let db, directory, url;
const env = () => ({ TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: 'dungeon-floor-key' });
const options = () => ({ env: env(), createDbClient: ({ TURSO_DATABASE_URL }) => createClient({ url: TURSO_DATABASE_URL }) });
const post = (path, body, token) => new Request(`https://example.test/api/${path}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) });
const record = async id => (await db.execute({ sql: 'SELECT * FROM djrpg_dungeon_records WHERE account_id=?', args: [id] })).rows[0];
const attempt = async id => (await db.execute({ sql: 'SELECT * FROM djrpg_dungeon_attempts WHERE account_id=?', args: [id] })).rows[0];
/** 가입 → 캐릭터 생성까지 실제 API로 (감사 재현과 같은 입구). */
const register = async (loginId, name) => {
  const created = await (await accountEndpoint(post('account', { action: 'register', loginId, password: 'audit-password-197' }), options())).json();
  const character = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 1, name, gender: 'male', job: 'warrior', revision: created.revision }, created.token), options())).json();
  return { ...created, revision: character.revision, save: withWeapon(character.save, `floor-${loginId}-weapon`) };
};
/** 세이브 액션 — 보낸 `dungeonFloor`가 서버에서 어떻게 저장되는지 본다. */
const save = async (session, patch, now) => {
  const response = await accountEndpoint(post('account', { action: 'save', revision: session.revision, characterSlot: 1, save: { ...session.save, ...patch } }, session.token), options());
  const body = await response.json();
  if (body.revision) session.revision = body.revision;
  if (body.save) session.save = body.save;
  return { status: response.status, body, now: now ?? Date.now() };
};
const submit = (session, input, at) => dungeonOperation(db, session.accountId, input, tokenPayload(post('dungeon', {}, session.token), env()).sid, at, url);
const play = (save, floor, seed) => {
  const battle = new DungeonBattle(save, floor, seed);
  while (!battle.finished && battle.steps < 6000) battle.advance(DUNGEON_STEP);
  return dungeonBattleSummary(battle);
};

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'djrpg-dungeon-floor-'));
  url = `file:${join(directory, 'floor.db')}`;
  db = createClient({ url });
});
after(async () => { await db.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {}); });

test('세이브가 1층인 새 계정은 10층 클리어를 주장해도 기록되지 않는다', async () => {
  const session = await register('auditfloor', '감사관');
  const saved = await save(session, { dungeonFloor: 1 });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.save.dungeonFloor, 1, '기록이 비어 있으면 세이브는 1층까지만');
  // 감사 보고서의 재현: `start` 없이 10층을 주장한다. 요약도 함께 보내 본다.
  await assert.rejects(
    submit(session, { action: 'submit', floor: 10, summary: { won: true, steps: 400, seconds: 9, heroHp: 120, heroHpMax: 140, enemyHp: 0, slain: 7, digest: 'c0ffee00' } }),
    error => error.code === 'DUNGEON_NOT_STARTED' || error.code === 'DUNGEON_OUT_OF_ORDER',
    '도전 기록·리플레이 없이 깊은 층을 기록하지 않는다'
  );
  assert.equal(await record(session.accountId), undefined, '순위 기록이 생기지 않는다');
  const listed = await dungeonOperation(db, session.accountId, { action: 'list' }, tokenPayload(post('dungeon', {}, session.token), env()).sid, Date.now(), url);
  assert.equal(listed.recorded, 0);
  assert.deepEqual(listed.standing.top, []);
});

test('세이브의 층보다 깊은 층은 한 층이라도 주장할 수 없다', async () => {
  const session = await register('auditjump', '뛰기');
  await save(session, { dungeonFloor: 1 });
  await assert.rejects(submit(session, { action: 'submit', floor: 2 }, Date.now() + 600_000),
    error => error.code === 'DUNGEON_OUT_OF_ORDER' || error.code === 'DUNGEON_NOT_STARTED');
  assert.equal(await record(session.accountId), undefined);
  assert.equal(await attempt(session.accountId), undefined);
});

test('정상 플레이(start → submit)는 그대로 기록되고 층을 보내지 않아도 같은 결과다', async () => {
  const session = await register('auditclimb', '등반가');
  const now = Date.now();
  const started = await submit(session, { action: 'start', floor: 1 }, now);
  assert.equal(started.started, true);
  // 클라이언트처럼 클리어를 세이브에 적는다(저장 단계가 기록+1까지만 허용한다).
  await save(session, { dungeonFloor: 1 }, now + 1_000);
  const summary = play(session.save, 1, started.seed);
  assert.equal(summary.won, true, '이 세이브는 1층을 깬다');
  const cleared = await submit(session, { action: 'submit', floor: 1, summary }, now + 600_000);
  assert.equal(cleared.recorded, 1);
  assert.equal(cleared.verified, true, '리플레이와 요약이 맞은 클리어는 검증 표시가 남는다');
  assert.equal(Number((await record(session.accountId)).cleared_floor), 1);

  // 층을 보내지 않는 예전 클라이언트 — 세이브의 층(1)을 claim으로 쓴다(이미 기록된 층이라 멱등).
  const legacy = await submit(session, { action: 'submit' }, now + 900_000);
  assert.equal(legacy.recorded, 1);
});

test('검증된 기록이 있으면 세이브를 고쳐 여러 층을 뛸 수 없다', async () => {
  const session = await register('auditforge', '위조');
  const now = Date.now();
  const started = await submit(session, { action: 'start', floor: 1 }, now);
  await save(session, { dungeonFloor: 1 }, now + 1_000);
  const summary = play(session.save, 1, started.seed);
  assert.equal((await submit(session, { action: 'submit', floor: 1, summary }, now + 600_000)).recorded, 1);
  // 세이브를 DB에서 직접 올려도(클라이언트는 할 수 없지만, 방어선은 한 겹 더) 검증·도전 기록 없이는 기록되지 않는다.
  await db.execute({ sql: "UPDATE djrpg_characters SET save_json=json_set(save_json,'$.dungeonFloor',5) WHERE account_id=?", args: [session.accountId] });
  await assert.rejects(submit(session, { action: 'submit', floor: 5 }, now + 700_000), error => error.code === 'DUNGEON_OUT_OF_ORDER');
  assert.equal(Number((await record(session.accountId)).cleared_floor), 1, '기록은 검증된 1층 그대로다');
  // 계정 행이 그대로인지(부수 쓰기 없음) 확인한다.
  const row = await account(db, session.accountId);
  assert.equal(Number(row.dungeon_record_floor), 1);
});
