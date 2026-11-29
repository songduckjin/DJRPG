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

const { freshSave } = await import('../src/game/store.ts');
const { powerRecordOperation, powerRecordName, powerRecordJob, powerRecordLevel } = await import('../server/power-record.mjs');
const { rankingPower } = await import('../server/character-power.mjs');

const post = (path, body, token) => new Request(`https://example.test/api/${path}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) });

/**
 * 전투력 랭킹 **쓰기** 계약 (2026-11-29).
 *
 * ① 전투력이 그대로면 행 쓰기 0(유휴 사냥의 10초 flush가 표를 흔들지 않는다) ② 전투력이 바뀌면 그 시각을
 * `reached_at`에 적는다(동점 정렬) ③ 이름만 바뀌면 도달 시각은 그대로 ④ 게스트·미생성 슬롯은 문장 자체를
 * 만들지 않는다 ⑤ 저장이 실패하면 랭킹도 바뀌지 않는다(같은 트랜잭션).
 */
test('같은 전투력은 행을 쓰지 않고, 전투력이 바뀔 때만 도달 시각을 새로 적는다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'djrpg-power-save-'));
  const url = `file:${join(directory, 'power.db')}`;
  const db = createClient({ url });
  try {
    await schema(db, { TURSO_DATABASE_URL: url });
    const row = { id: 'power-save-197', slot: 1, password_hash: 'scrypt:test', save: {} };
    const base = { ...freshSave(), name: '가람', job: 'warrior', level: 10 };
    assert.equal(powerRecordName(base, row.id), '가람');
    assert.equal(powerRecordJob({ job: 'mage' }), 'mage');
    assert.equal(powerRecordJob({ job: 'rogue' }), 'warrior');
    assert.equal(powerRecordLevel({ level: 99 }), 30);
    assert.equal(powerRecordLevel({ level: 'x' }), 1);

    // ① 첫 저장 — 행 하나가 쓰인다.
    const first = await powerRecordOperation(row, base, 1_790_000_000_000);
    assert.ok(first, '정식 계정의 만들어진 캐릭터는 기록한다');
    const inserted = await db.execute(first);
    assert.equal(Number(inserted.rowsAffected), 1);
    const read = async () => (await db.execute({ sql: 'SELECT name,job,level,power,reached_at,updated_at FROM djrpg_power_records WHERE account_id=? AND slot=?', args: [row.id, 1] })).rows[0];
    const stored = await read();
    assert.equal(Number(stored.power), await rankingPower(base));
    assert.equal(Number(stored.reached_at), 1_790_000_000_000);

    // ② 같은 세이브를 다시 저장 — 값이 그대로면 행 쓰기 0(reached_at·updated_at 불변).
    const again = await powerRecordOperation(row, base, 1_790_000_010_000);
    const untouched = await db.execute(again);
    assert.equal(Number(untouched.rowsAffected), 0, '전투력이 그대로면 어떤 행도 쓰지 않는다');
    assert.deepEqual({ ...(await read()) }, { ...stored });

    // ③ 더 센 장비를 차면 전투력이 오르고, 도달 시각은 그때로 새로 적힌다.
    const stronger = { ...base, equipment: { weapon: { id: 'stronger-197', name: '전설의 검', slot: 'weapon', rarity: 'common', stats: { attack: 40 }, plus: 0 } } };
    const raised = await powerRecordOperation(row, stronger, 1_790_000_020_000);
    assert.equal(Number((await db.execute(raised)).rowsAffected), 1);
    const afterRaise = await read();
    assert.ok(Number(afterRaise.power) > Number(stored.power));
    assert.equal(Number(afterRaise.reached_at), 1_790_000_020_000, '더 센 전투력에 도달한 시각');
    assert.equal(Number(afterRaise.updated_at), 1_790_000_020_000);

    // ④ 이름만 바뀌면 이름은 따라가고 도달 시각은 그대로다(동점 정렬이 흔들리지 않는다).
    const renamed = await powerRecordOperation(row, { ...stronger, name: '가람2' }, 1_790_000_030_000);
    assert.equal(Number((await db.execute(renamed)).rowsAffected), 1);
    const afterRename = await read();
    assert.equal(afterRename.name, '가람2');
    assert.equal(Number(afterRename.reached_at), 1_790_000_020_000, '이름 변경은 도달 시각을 건드리지 않는다');
    assert.equal(Number(afterRename.updated_at), 1_790_000_030_000);

    // ⑤ 장비를 내려 입으면 전투력도 내려간다("현재 전투력" 기준 — 최고 기록이 아니다).
    const weaker = { ...base, name: '가람2' };
    assert.equal(Number((await db.execute(await powerRecordOperation(row, weaker, 1_790_000_040_000))).rowsAffected), 1);
    assert.equal(Number((await read()).power), await rankingPower(weaker));

    // ⑥ 게스트·미생성 슬롯은 문장을 만들지 않는다.
    assert.equal(await powerRecordOperation({ ...row, password_hash: 'guest' }, base, 1_790_000_050_000), undefined, '게스트는 순위에 기록하지 않는다');
    assert.equal(await powerRecordOperation(row, { ...base, uncreated: true }, 1_790_000_050_000), undefined, '만들지 않은 슬롯은 기록하지 않는다');
    assert.equal(await powerRecordOperation({ ...row, save: { uncreated: true } }, base, 1_790_000_050_000), undefined, '계정 행이 자리표시자여도 기록하지 않는다');
    // 깨진 세이브는 저장을 막지 않고 순위만 건너뛴다.
    assert.equal(await powerRecordOperation(row, null, 1_790_000_050_000), undefined);
    assert.equal(await powerRecordOperation(row, {}, 1_790_000_050_000), undefined);
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('세이브 flush가 순위를 갱신하고, 저장이 실패하면 순위도 그대로다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'djrpg-power-save-'));
  const env = { TURSO_DATABASE_URL: `file:${join(directory, 'power.db')}`, TURSO_AUTH_TOKEN: 'local-power-key' };
  const options = { env, createDbClient: ({ TURSO_DATABASE_URL }) => createClient({ url: TURSO_DATABASE_URL }) };
  let db;
  try {
    db = createClient({ url: env.TURSO_DATABASE_URL });
    const registered = await (await accountEndpoint(post('account', { action: 'register', loginId: 'powersave197', password: 'power-password-197' }), options)).json();
    const created = await (await accountEndpoint(post('account', { action: 'createCharacter', slot: 1, name: '가람', gender: 'male', job: 'warrior', revision: registered.revision }, registered.token), options)).json();
    const save = withWeapon({ ...created.save }, 'power-save-weapon');
    const stored = async () => (await db.execute({ sql: 'SELECT name,power,reached_at,updated_at FROM djrpg_power_records WHERE account_id=? AND slot=1', args: [registered.accountId] })).rows[0];

    const first = await (await accountEndpoint(post('account', { action: 'save', revision: created.revision, characterSlot: 1, save }, registered.token), options)).json();
    const afterFirst = await stored();
    assert.equal(Number(afterFirst.power), await rankingPower(first.save), '저장된 세이브로 계산한 전투력이 표에 있다');

    // 값이 그대로인 두 번째 저장 — 표의 updated_at이 그대로면 조건부 UPSERT가 행을 쓰지 않은 것이다.
    const second = await (await accountEndpoint(post('account', { action: 'save', revision: first.revision, characterSlot: 1, save }, registered.token), options)).json();
    assert.deepEqual({ ...(await stored()) }, { ...afterFirst }, '전투력이 그대로면 유휴 flush가 표를 건드리지 않는다');

    // 저장이 거부되면(금화 음수) 트랜잭션이 통째로 되돌아가고 순위도 바뀌지 않는다.
    const rejected = await accountEndpoint(post('account', { action: 'save', revision: second.revision, characterSlot: 1, save: { ...save, gold: -1, equipment: { weapon: { id: 'cheat-197', name: '전설의 검', slot: 'weapon', rarity: 'common', stats: { attack: 999 }, plus: 0 } } } }, registered.token), options);
    assert.equal(rejected.status, 400, (await rejected.clone().json()).code);
    assert.deepEqual({ ...(await stored()) }, { ...afterFirst }, '실패한 저장은 랭킹을 바꾸지 않는다');
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
