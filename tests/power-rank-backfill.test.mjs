import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { schema } from '../server/database.mjs';
import { accountEndpoint } from '../server/endpoints/account.mjs';
import { withWeapon } from './helpers/armed.mjs';

const { powerEndpoint } = await import('../server/endpoints/power.mjs');
const { powerSchema, POWER_BACKFILL_KEY } = await import('../server/power-schema.mjs');
const { rankingPower } = await import('../server/character-power.mjs');
const { freshSave } = await import('../src/game/store.ts');

const post = (path, body, token) => new Request(`https://example.test/api/${path}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) });

/**
 * 전투력 랭킹 **기존 캐릭터 백필** (2026-12-01).
 *
 * `djrpg_power_records`는 2026-11-30 배포에서야 생겼고 행은 세이브 저장 때만 쓰였다 — 그래서 표를 만든
 * 직후에는 그 뒤로 저장하지 않은 기존 캐릭터가 순위에 없었다. 이 파일은 그 백필의 계약을 고정한다:
 *  ① 첫 `/api/power` 요청이 정식 계정의 캐릭터 전부를 표에 넣는다(멀티 슬롯·캐릭터 표만 있는 행 포함)
 *  ② 게스트·미생성 슬롯·깨진 JSON은 넣지 않는다
 *  ③ **이미 있는 행은 덮어쓰지 않는다**(저장 흐름이 적은 최신 전투력·도달 시각 보존)
 *  ④ 완료 마커를 적어 다시 전수 스캔하지 않는다
 *  ⑤ 계정 표가 아직 없는 부분 스키마에서도 크래시하지 않는다
 */
const makeEnv = directory => ({ TURSO_DATABASE_URL: `file:${join(directory, 'power.db')}`, TURSO_AUTH_TOKEN: 'local-power-key' });
const optionsOf = env => ({ env, createDbClient: ({ TURSO_DATABASE_URL }) => createClient({ url: TURSO_DATABASE_URL }) });
const characterInsert = (db, accountId, slot, save, updatedAt) => db.execute({
  sql: 'INSERT INTO djrpg_characters(account_id,slot,save_json,updated_at) VALUES (?,?,?,?)',
  args: [accountId, slot, typeof save === 'string' ? save : JSON.stringify(save), updatedAt]
});
const accountInsert = (db, id, passwordHash, save, updatedAt) => db.execute({
  sql: 'INSERT INTO djrpg_accounts(id,password_hash,save_json,updated_at) VALUES (?,?,?,?)',
  args: [id, passwordHash, typeof save === 'string' ? save : JSON.stringify(save), updatedAt]
});
const powerRows = async (db, accountId) => (await db.execute({
  sql: 'SELECT slot,name,job,level,power,reached_at FROM djrpg_power_records WHERE account_id=? ORDER BY slot',
  args: [accountId]
})).rows;

test('첫 랭킹 요청이 기존 정식 계정 캐릭터를 모두 올리고, 게스트·미생성·깨진 세이브는 빼며 기존 행은 보존한다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'djrpg-power-backfill-'));
  const env = makeEnv(directory);
  const options = optionsOf(env);
  let db;
  try {
    db = createClient({ url: env.TURSO_DATABASE_URL });
    await schema(db, env);

    // ① 실제 계정 흐름으로 1번 슬롯을 만든 계정 — 이 시점에는 저장이 순위 행을 이미 남긴다.
    const registered = await (await accountEndpoint(post('account', { action: 'register', loginId: 'powerbacka', password: 'power-password-197' }), options)).json();
    const created = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 1, name: '가람', gender: 'male', job: 'warrior', revision: registered.revision }, registered.token), options)).json();
    await accountEndpoint(post('account', { action: 'save', revision: created.revision, characterSlot: 1, save: withWeapon({ ...created.save }, 'power-back-a1') }, registered.token), options);

    // ② 다른 정식 계정 — 이 캐릭터도 표에 이미 있다.
    const other = await (await accountEndpoint(post('account', { action: 'register', loginId: 'powerbackb', password: 'power-password-197' }), options)).json();
    const otherCreated = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 1, name: '나래', gender: 'female', job: 'mage', revision: other.revision }, other.token), options)).json();
    await accountEndpoint(post('account', { action: 'save', revision: otherCreated.revision, characterSlot: 1, save: withWeapon({ ...otherCreated.save }, 'power-back-b1') }, other.token), options);

    // ③ 캐릭터 표에만 있고 순위 표에는 없는 캐릭터(멀티 슬롯) — 백필의 본래 대상.
    const secondSlot = withWeapon({ ...freshSave('female', 'archer'), name: '그림자', level: 12 }, 'power-back-a2');
    const secondSlotAt = '2026-11-28T05:00:00.000Z';
    await characterInsert(db, registered.accountId, 2, secondSlot, secondSlotAt);

    // ④ 게스트 — 계정·캐릭터 행이 있어도 순위에는 오르지 않는다.
    const guestSave = withWeapon({ ...freshSave(), name: '게스트', level: 5 }, 'power-back-guest');
    await accountInsert(db, 'guest-backfill', 'guest', guestSave, '2026-11-29T00:00:00.000Z');
    await characterInsert(db, 'guest-backfill', 1, guestSave, '2026-11-29T00:00:00.000Z');

    // ⑤ 미생성 슬롯(`uncreated`)과 깨진 세이브 — 조용히 건너뛴다.
    await accountInsert(db, 'empty-backfill', 'scrypt:test', { ...freshSave(), uncreated: true }, '2026-11-29T00:00:00.000Z');
    await characterInsert(db, 'empty-backfill', 1, { uncreated: true }, '2026-11-29T00:00:00.000Z');
    await accountInsert(db, 'broken-backfill', 'scrypt:test', '{깨진 json', '2026-11-29T00:00:00.000Z');
    await characterInsert(db, 'broken-backfill', 1, '{깨진 json', '2026-11-29T00:00:00.000Z');

    // ⑥ 표를 새로 만든 상황을 흉내 낸다 — 모든 행을 지우고, 이미 기록돼 있던 한 행만 옛 값으로 되돌린다.
    await db.execute('DELETE FROM djrpg_power_records');
    await db.execute({
      sql: 'INSERT INTO djrpg_power_records(account_id,slot,name,job,level,power,reached_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
      args: [registered.accountId, 1, '옛이름', 'warrior', 3, 12, 777, 777]
    });
    assert.equal(Number((await db.execute('SELECT COUNT(*) AS n FROM djrpg_power_records')).rows[0].n), 1, '백필 전에는 기존 행 하나뿐');

    // ⑦ 첫 랭킹 요청 — 여기서 백필이 돈다.
    const list = await (await powerEndpoint(post('power', { action: 'list' }, registered.token), options)).json();
    assert.equal(list.standing.total, 3, '기존 정식 계정 캐릭터 3명(가람·나래·그림자)이 참가자 수에 들어간다');

    const mine = await powerRows(db, registered.accountId);
    assert.deepEqual(mine.map(row => [Number(row.slot), row.name, row.job]), [[1, '옛이름', 'warrior'], [2, '그림자', 'archer']],
      '이미 있던 1번 행은 저장 흐름의 값 그대로이고, 2번 슬롯은 백필로 들어온다');
    assert.equal(Number(mine[0].power), 12, '기존 행의 전투력은 덮어쓰지 않는다');
    assert.equal(Number(mine[0].reached_at), 777, '기존 행의 도달 시각(동점 정렬 근거)도 보존한다');
    assert.equal(Number(mine[1].power), await rankingPower(secondSlot), '백필 값은 서버가 세이브에서 계산한 전투력');
    assert.equal(Number(mine[1].reached_at), Date.parse(secondSlotAt), '도달 시각은 캐릭터 행의 갱신 시각');

    const otherRows = await powerRows(db, other.accountId);
    assert.deepEqual(otherRows.map(row => [Number(row.slot), row.name, row.job]), [[1, '나래', 'mage']]);

    for (const id of ['guest-backfill', 'empty-backfill', 'broken-backfill']) {
      assert.equal((await powerRows(db, id)).length, 0, `${id}는 순위에 오르지 않는다`);
    }

    // ⑧ 이름·직업·레벨도 세이브에서 온다 — 화면이 보는 값과 같은 규칙.
    const listTop = list.standing.top.map(row => row.name).sort();
    assert.deepEqual(listTop, ['나래', '그림자', '옛이름'].sort());

    // ⑨ 완료 마커 — 다음 워커는 전수 스캔을 다시 하지 않는다.
    const marker = (await db.execute({ sql: 'SELECT value FROM djrpg_meta WHERE key=?', args: [POWER_BACKFILL_KEY] })).rows;
    assert.equal(marker.length, 1, '백필 완료 마커를 적는다');

    // ⑩ 지운 행은 마커 때문에 다시 채워지지 않는다(재스캔 없음 — 비용이 캐릭터 수에 비례하지 않는다).
    await db.execute({ sql: 'DELETE FROM djrpg_power_records WHERE account_id=? AND slot=2', args: [registered.accountId] });
    const again = await (await powerEndpoint(post('power', { action: 'list' }, registered.token), options)).json();
    assert.equal(again.standing.total, 2, '마커가 있으면 백필을 다시 돌지 않는다');
    assert.equal((await powerRows(db, registered.accountId)).length, 1);
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('계정 표가 아직 없는 부분 스키마에서는 크래시하지 않고, 계정 표만 있으면 slot=1 세이브로 백필한다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'djrpg-power-backfill-partial-'));
  const env = makeEnv(directory);
  let db;
  try {
    db = createClient({ url: env.TURSO_DATABASE_URL });
    // 전투력 표만 있는 DB — 표를 만들고 마커 없이 조용히 돌아와야 한다(다음 기회에 다시 본다).
    await assert.doesNotReject(powerSchema(db, 'partial-only-power'));
    const markerAfterPartial = (await db.execute({ sql: 'SELECT value FROM djrpg_meta WHERE key=?', args: [POWER_BACKFILL_KEY] })).rows;
    assert.equal(markerAfterPartial.length, 0, '할 일이 없던 DB에는 마커를 적지 않는다');

    // 캐릭터 표 없이 계정 표만 있는 초기 DB — 계정 행(slot=1)의 세이브로 백필한다.
    await db.execute('CREATE TABLE djrpg_accounts (id TEXT PRIMARY KEY COLLATE NOCASE, password_hash TEXT NOT NULL, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
    const save = withWeapon({ ...freshSave(), name: '대장', level: 9 }, 'power-back-fallback');
    await accountInsert(db, 'fallback-backfill', 'scrypt:test', save, '2026-11-27T01:02:03.000Z');
    await powerSchema(db, 'partial-accounts-only');

    const rows = await powerRows(db, 'fallback-backfill');
    assert.equal(rows.length, 1, '캐릭터 표에 아직 옮겨지지 않은 계정도 slot=1로 들어간다');
    assert.equal(Number(rows[0].slot), 1);
    assert.equal(rows[0].name, '대장');
    assert.equal(Number(rows[0].power), await rankingPower(save));
    assert.equal(Number(rows[0].reached_at), Date.parse('2026-11-27T01:02:03.000Z'));
    assert.equal((await db.execute({ sql: 'SELECT value FROM djrpg_meta WHERE key=?', args: [POWER_BACKFILL_KEY] })).rows.length, 1);
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
