import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { accountEndpoint } from '../server/endpoints/account.mjs';
import { withWeapon } from './helpers/armed.mjs';

const { powerEndpoint } = await import('../server/endpoints/power.mjs');
const { onRequest: powerFunction } = await import('../functions/api/power.js');
const { rankingPower } = await import('../server/character-power.mjs');

const post = (path, body, token) => new Request(`https://example.test/api/${path}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) });

/**
 * 전투력 랭킹 API·조회 계약 (2026-11-29).
 *
 * 표(`djrpg_power_records`)는 세이브 flush가 채운다 — 이 파일은 ① 기록이 실제로 만들어지는지 ② 값이 서버가
 * 세이브에서 계산한 전투력과 같은지 ③ 정렬(동점은 먼저 도달) ④ 상위 10 + 내 순위 ⑤ 캐릭터별(슬롯별)
 * ⑥ 게스트·미생성 슬롯 제외 ⑦ 참가자 수를 고정한다. 쓰기 문장 자체의 조건부 동작은 `power-rank-save.test.mjs`.
 */
test('전투력 랭킹 API는 Pages Function으로 열리고 설정·토큰을 확인한다', async () => {
  assert.equal((await powerFunction({ request: new Request('https://example.test/api/power'), env: {} })).status, 405);
  const missing = await powerFunction({ request: post('power', { action: 'list' }), env: {} });
  assert.equal(missing.status, 503);
  assert.equal((await missing.json()).code, 'DB_NOT_CONFIGURED');
  const unauthorized = await powerFunction({ request: post('power', { action: 'list' }), env: { TURSO_DATABASE_URL: 'libsql://example.test', TURSO_AUTH_TOKEN: 'test' } });
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).code, 'INVALID_TOKEN');
});

test('세이브가 기록한 전투력이 순위에 오르고, 값은 서버 계산과 같다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'djrpg-power-rank-'));
  const env = { TURSO_DATABASE_URL: `file:${join(directory, 'power.db')}`, TURSO_AUTH_TOKEN: 'local-power-key' };
  const options = { env, createDbClient: ({ TURSO_DATABASE_URL }) => createClient({ url: TURSO_DATABASE_URL }) };
  let db;
  try {
    db = createClient({ url: env.TURSO_DATABASE_URL });
    const register = async (loginId, name, job = 'warrior') => {
      const body = await (await accountEndpoint(post('account', { action: 'register', loginId, password: 'power-password-197' }), options)).json();
      const created = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 1, name, gender: 'male', job, revision: body.revision }, body.token), options)).json();
      return { ...body, revision: created.revision, save: created.save };
    };
    const save = async (session, patch = {}) => {
      const response = await accountEndpoint(post('account', { action: 'save', revision: session.revision, characterSlot: 1, save: { ...session.save, ...patch } }, session.token), options);
      assert.equal(response.status, 200, '세이브는 성공해야 한다');
      const body = await response.json();
      session.revision = body.revision;
      session.save = body.save;
      return body;
    };

    const first = await register('power197a', '가람');
    // 아직 세이브가 없으면 행도 없다 — 가입·캐릭터 생성만으로는 순위에 오르지 않는다.
    assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM djrpg_power_records WHERE account_id=?', args: [first.accountId] })).rows[0].n), 0);
    await save(first, withWeapon({ ...first.save }, 'power-a-weapon'));

    const rows = (await db.execute({ sql: 'SELECT account_id,slot,name,job,level,power,reached_at,updated_at FROM djrpg_power_records WHERE account_id=?', args: [first.accountId] })).rows;
    assert.equal(rows.length, 1, '캐릭터 한 명에 한 행');
    assert.equal(Number(rows[0].slot), 1);
    assert.equal(rows[0].name, '가람');
    assert.equal(rows[0].job, 'warrior');
    assert.equal(Number(rows[0].power), await rankingPower(first.save), '표의 값은 서버가 세이브에서 계산한 현재 전투력');
    assert.ok(Number(rows[0].power) > 0);
    assert.ok(Number(rows[0].reached_at) > 0);

    const list = await (await powerEndpoint(post('power', { action: 'list' }, first.token), options)).json();
    assert.equal(list.guest, false);
    assert.equal(list.standing.total, 1);
    assert.deepEqual(list.standing.top.map(row => [row.rank, row.name, row.power, row.mine]), [[1, '가람', Number(rows[0].power), true]]);
    assert.equal(list.standing.mine.rank, 1);
    assert.equal(list.recorded, Number(rows[0].power));
    assert.ok(list.now > 0, '집계 시각을 함께 준다');
    // 지원하지 않는 action은 400.
    assert.equal((await powerEndpoint(post('power', { action: 'submit' }, first.token), options)).status, 400);
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('동점은 먼저 그 전투력에 도달한 캐릭터가 위에 오고, 상위 10 밖의 내 순위도 함께 준다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'djrpg-power-rank-'));
  const env = { TURSO_DATABASE_URL: `file:${join(directory, 'power.db')}`, TURSO_AUTH_TOKEN: 'local-power-key' };
  const options = { env, createDbClient: ({ TURSO_DATABASE_URL }) => createClient({ url: TURSO_DATABASE_URL }) };
  let db;
  try {
    db = createClient({ url: env.TURSO_DATABASE_URL });
    const registered = await (await accountEndpoint(post('account', { action: 'register', loginId: 'power197c', password: 'power-password-197' }), options)).json();
    const created = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 1, name: '나래', gender: 'female', job: 'mage', revision: registered.revision }, registered.token), options)).json();
    const saved = await (await accountEndpoint(post('account', { action: 'save', revision: created.revision, characterSlot: 1, save: withWeapon({ ...created.save }, 'power-c-weapon') }, registered.token), options)).json();
    const mine = Number((await db.execute({ sql: 'SELECT power FROM djrpg_power_records WHERE account_id=? AND slot=1', args: [registered.accountId] })).rows[0].power);

    // 다른 모험가 12명 — 표는 세이브 flush가 채우지만, 정렬·상위 10 경계는 행을 직접 놓아 확인한다.
    // 앞의 10명은 나보다 세고, 뒤의 2명은 나보다 약하다(내 순위가 상위 10 밖으로 떨어지게).
    for (let index = 0; index < 12; index++) {
      const power = index < 10 ? 5_000 - index : index - 9;
      await db.execute({ sql: 'INSERT INTO djrpg_power_records(account_id,slot,name,job,level,power,reached_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', args: [`rival${index}`, 1, `모험가${index}`, 'warrior', 30, power, 1_000 + index, 1_000 + index] });
    }
    // 1·2위와 3·4위를 각각 같은 전투력으로 맞추면 먼저 도달한(도달 시각이 작은) 쪽이 위다.
    await db.execute({ sql: 'UPDATE djrpg_power_records SET power=9000,reached_at=900 WHERE account_id=?', args: ['rival1'] });
    await db.execute({ sql: 'UPDATE djrpg_power_records SET power=9000,reached_at=1000 WHERE account_id=?', args: ['rival0'] });
    await db.execute({ sql: 'UPDATE djrpg_power_records SET power=8000,reached_at=500 WHERE account_id=?', args: ['rival2'] });
    await db.execute({ sql: 'UPDATE djrpg_power_records SET power=8000,reached_at=600 WHERE account_id=?', args: ['rival3'] });

    const list = await (await powerEndpoint(post('power', { action: 'list' }, registered.token), options)).json();
    assert.equal(list.standing.total, 13, '참가자 수는 캐릭터 행 수');
    assert.equal(list.standing.top.length, 10, '표는 10줄');
    assert.deepEqual(list.standing.top.slice(0, 4).map(row => [row.rank, row.name]), [[1, '모험가1'], [2, '모험가0'], [3, '모험가2'], [4, '모험가3']], '같은 전투력이면 먼저 도달한 쪽이 위');
    assert.equal(list.standing.mine.rank, 11, '내 순위는 상위 10 밖이어도 함께 온다');
    assert.equal(list.standing.mine.name, '나래');
    assert.equal(list.standing.mine.job, 'mage');
    assert.equal(list.standing.mine.power, mine);
    assert.equal(list.standing.top.some(row => row.mine), false, '상위 10에 없으면 top에는 내 행이 없다');

    // 내가 1위가 되면 내 행이 top 안에 있고 mine으로 표시된다.
    await db.execute({ sql: 'UPDATE djrpg_power_records SET power=99999,reached_at=1 WHERE account_id=?', args: [registered.accountId] });
    const top = await (await powerEndpoint(post('power', { action: 'list' }, registered.token), options)).json();
    assert.equal(top.standing.mine.rank, 1);
    assert.equal(top.standing.top[0].mine, true);
    assert.equal(top.standing.top.length, 10);
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('캐릭터(슬롯)별로 기록되고, 게스트·미생성 슬롯은 순위에 오르지 않는다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'djrpg-power-rank-'));
  const env = { TURSO_DATABASE_URL: `file:${join(directory, 'power.db')}`, TURSO_AUTH_TOKEN: 'local-power-key' };
  const options = { env, createDbClient: ({ TURSO_DATABASE_URL }) => createClient({ url: TURSO_DATABASE_URL }) };
  let db;
  try {
    db = createClient({ url: env.TURSO_DATABASE_URL });
    const registered = await (await accountEndpoint(post('account', { action: 'register', loginId: 'power197d', password: 'power-password-197' }), options)).json();
    // 가입 직후의 1번 슬롯은 아직 만들지 않은 자리표시자다 — 세이브도 순위도 없다.
    assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM djrpg_power_records WHERE account_id=?', args: [registered.accountId] })).rows[0].n), 0);
    const first = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 1, name: '본캐', gender: 'male', job: 'warrior', revision: registered.revision }, registered.token), options)).json();
    const savedFirst = await (await accountEndpoint(post('account', { action: 'save', revision: first.revision, characterSlot: 1, save: withWeapon({ ...first.save }, 'power-d-1') }, registered.token), options)).json();

    // 2번 슬롯(부캐)을 만들고 전환한 뒤 저장한다 — 두 행이 슬롯으로 구분되어야 한다.
    const second = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 2, name: '부캐', gender: 'female', job: 'archer', revision: savedFirst.revision }, registered.token), options)).json();
    assert.equal(second.characterSlot, 2);
    const saveSecond = { ...second.save, level: second.save.level };
    const savedSecond = await (await accountEndpoint(post('account', { action: 'save', revision: second.revision, characterSlot: 2, save: withWeapon(saveSecond, 'power-d-2') }, registered.token), options)).json();
    assert.ok(savedSecond.revision > second.revision);

    const rows = (await db.execute({ sql: 'SELECT slot,name,job FROM djrpg_power_records WHERE account_id=? ORDER BY slot', args: [registered.accountId] })).rows;
    assert.deepEqual(rows.map(row => [Number(row.slot), row.name, row.job]), [[1, '본캐', 'warrior'], [2, '부캐', 'archer']]);

    // 목록의 《내 순위》는 지금 조작 중인 캐릭터(2번 슬롯)다.
    const list = await (await powerEndpoint(post('power', { action: 'list' }, registered.token), options)).json();
    assert.equal(list.standing.mine.name, '부캐');
    assert.equal(list.standing.mine.job, 'archer');
    assert.equal(list.standing.total, 2);

    // 게스트 — 목록은 보이고 기록은 없다(세이브해도 행이 생기지 않는다).
    const guest = await (await accountEndpoint(post('account', { action: 'guest' }), options)).json();
    assert.equal(guest.guest, true);
    const guestList = await (await powerEndpoint(post('power', { action: 'list' }, guest.token), options)).json();
    assert.equal(guestList.guest, true);
    assert.equal(guestList.standing.mine, undefined);
    assert.equal(guestList.recorded, 0);
    assert.equal(guestList.standing.total, 2, '게스트는 남의 기록만 본다');
    const guestSave = await accountEndpoint(post('account', { action: 'save', revision: guest.revision, characterSlot: guest.characterSlot, save: withWeapon({ ...guest.save }, 'power-guest-weapon') }, guest.token), options);
    assert.equal(guestSave.status, 200, '게스트 세이브 자체는 정상이다');
    assert.equal(Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM djrpg_power_records WHERE account_id=?', args: [guest.accountId] })).rows[0].n), 0, '게스트는 순위에 기록되지 않는다');
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('캐릭터를 지우면 그 슬롯의 순위 행도 함께 지운다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'djrpg-power-rank-'));
  const env = { TURSO_DATABASE_URL: `file:${join(directory, 'power.db')}`, TURSO_AUTH_TOKEN: 'local-power-key' };
  const options = { env, createDbClient: ({ TURSO_DATABASE_URL }) => createClient({ url: TURSO_DATABASE_URL }) };
  let db;
  try {
    db = createClient({ url: env.TURSO_DATABASE_URL });
    const registered = await (await accountEndpoint(post('account', { action: 'register', loginId: 'power197e', password: 'power-password-197' }), options)).json();
    const first = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 1, name: '남는캐', gender: 'male', job: 'warrior', revision: registered.revision }, registered.token), options)).json();
    const savedFirst = await (await accountEndpoint(post('account', { action: 'save', revision: first.revision, characterSlot: 1, save: withWeapon({ ...first.save }, 'power-e-1') }, registered.token), options)).json();
    const second = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 2, name: '지울캐', gender: 'female', job: 'mage', revision: savedFirst.revision }, registered.token), options)).json();
    const savedSecond = await (await accountEndpoint(post('account', { action: 'save', revision: second.revision, characterSlot: 2, save: withWeapon({ ...second.save }, 'power-e-2') }, registered.token), options)).json();
    // 지금 조작 중인 2번은 삭제할 수 없으므로 1번으로 전환한 뒤 2번을 지운다.
    const switched = await (await accountEndpoint(post('account', { action: 'selectCharacter', slot: 1, revision: savedSecond.revision }, registered.token), options)).json();
    const deleted = await accountEndpoint(post('account', { action: 'deleteCharacter', slot: 2, name: '지울캐', revision: switched.revision }, registered.token), options);
    assert.equal(deleted.status, 200);
    const rows = (await db.execute({ sql: 'SELECT slot FROM djrpg_power_records WHERE account_id=? ORDER BY slot', args: [registered.accountId] })).rows;
    assert.deepEqual(rows.map(row => Number(row.slot)), [1], '지운 캐릭터의 행만 사라진다');
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
