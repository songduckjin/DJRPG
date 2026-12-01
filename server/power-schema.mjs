/**
 * 전투력 랭킹 DDL 초기화 + **기존 캐릭터 1회 백필** (2026-11-29 / 백필 2026-12-01).
 *
 * 표는 기본 스키마(`server/db/schema.mjs`의 `POWER_TABLE_STATEMENTS`)가 이미 만들지만, `/api/power`만
 * 도는 경로(오래 떠 있던 연결·새 DB)에서도 표를 보장하려고 던전·방어전과 같은 방식으로 한 번 더 실행한다.
 * 문장은 `server/db/schema.mjs` 한 곳에만 있고, 이 파일은 그것을 실행만 한다(DDL 문자열 중복 금지).
 *
 * ## 백필이 필요한 이유
 * `djrpg_power_records`는 2026-11-30 통합 배포(`PR #408`)에서야 생겼고, 행은 **세이브를 저장할 때**
 * (`server/db/save.mjs` → `server/power-record.mjs`)만 쓰였다. 그래서 표를 만든 직후에는 그 뒤로 한 번도
 * 저장하지 않은 기존 캐릭터들이 순위에 없었다 — 랭킹을 열면 새로 만든 캐릭터 몇 명만 보였다.
 *
 * ## 한 번만 도는 방법
 * `djrpg_meta`(`key='power_records_backfill_v1'`) 마커가 없을 때만 전수 스캔한다. 마커를 먼저 읽고, 백필이
 * 끝난 뒤에 적으므로 중간에 실패하면 다음 워커 시작(또는 다음 `/api/power` 요청)에서 다시 시도한다.
 * 여러 워커가 동시에 돌아도 안전하다 — 삽입이 `ON CONFLICT DO NOTHING`이고 마커도 `INSERT OR IGNORE`다.
 *
 * ## 대상
 * `djrpg_accounts`의 **정식 계정**(`password_hash <> 'guest'`)이 가진 모든 캐릭터 행(`djrpg_characters`)과,
 * 아직 캐릭터 표로 옮겨지지 않은 계정 행(`slot=1`). 게스트·미생성 슬롯(`uncreated`)·깨진 JSON·전투력 0은
 * `server/power-record.mjs`의 공용 규칙이 걸러 낸다.
 *
 * 이 파일은 `initialize()` 안에서 돌기 때문에 **워커(스키마 캐시)당 한 번**이다. 백필이 실패해도 랭킹 조회는
 * 계속된다(표는 이미 만들어졌으므로) — 실패는 로그로 남기고 마커를 적지 않아 다음 기회에 다시 돈다.
 */
import { POWER_TABLE_STATEMENTS } from './db/schema.mjs';
import { powerRecordInsertOperation } from './power-record.mjs';

/** 백필 완료 마커 키 — 백필을 다시 돌려야 하면 `_v2`로 올린다. */
export const POWER_BACKFILL_KEY = 'power_records_backfill_v1';

const schemas = new Map();

/** `djrpg_meta` — 전역 키/값 표(시즌 epoch와 같은 표). 백필 마커를 적는 곳이라 없으면 만든다. */
const META_TABLE_STATEMENT = 'CREATE TABLE IF NOT EXISTS djrpg_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)';

/** 한 번에 보내는 문장 수 — 캐릭터가 많아도 배치 하나가 커지지 않게 나눈다. */
const BACKFILL_BATCH = 40;

export async function powerSchema(db, key = db.url ?? db) {
  if (!schemas.has(key)) schemas.set(key, initialize(db).catch(error => { schemas.delete(key); throw error; }));
  await schemas.get(key);
}

async function initialize(db) {
  await db.batch([...POWER_TABLE_STATEMENTS], 'write');
  await backfillPowerRecords(db);
}

/** 이 DB에 실제로 있는 표 — 백필 대상 표가 아직 없으면(부분 스키마·새 DB) 건너뛴다. */
async function tablesPresent(db) {
  const result = await db.execute({
    sql: "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('djrpg_accounts','djrpg_characters','djrpg_meta')",
    args: []
  });
  return new Set(result.rows.map(row => String(row.name)));
}

/**
 * 백필 대상 행 — 정식 계정의 캐릭터 전부(`djrpg_characters`), 그리고 아직 캐릭터 표에 없는 계정 행(slot=1).
 * 두 번째 조회는 계정 표만 있는 초기 DB(캐릭터 표 이관 전)를 위한 것이다.
 */
async function backfillRows(db, hasCharacters) {
  const selects = [];
  if (hasCharacters) {
    selects.push(`SELECT a.id AS account_id, a.password_hash AS password_hash, c.slot AS slot,
        c.save_json AS save_json, c.updated_at AS updated_at
      FROM djrpg_characters c JOIN djrpg_accounts a ON a.id = c.account_id
      WHERE a.password_hash <> 'guest'`);
  }
  selects.push(`SELECT a.id AS account_id, a.password_hash AS password_hash, 1 AS slot,
      a.save_json AS save_json, a.updated_at AS updated_at
    FROM djrpg_accounts a
    WHERE a.password_hash <> 'guest'${hasCharacters ? '\n      AND NOT EXISTS (SELECT 1 FROM djrpg_characters c WHERE c.account_id = a.id)' : ''}`);
  const result = await db.execute(selects.join('\nUNION ALL\n'));
  return result.rows;
}

/** `updated_at`(ISO 문자열)을 순위 표의 도달 시각으로 — 읽을 수 없으면 지금. */
function reachedAt(updatedAt) {
  const parsed = Date.parse(String(updatedAt ?? ''));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

async function backfillPowerRecords(db) {
  try {
    const present = await tablesPresent(db);
    if (!present.has('djrpg_meta')) await db.execute(META_TABLE_STATEMENT);
    const marker = await db.execute({ sql: 'SELECT value FROM djrpg_meta WHERE key=?', args: [POWER_BACKFILL_KEY] });
    if (marker.rows.length) return;
    // 계정 표가 아직 없는 DB(전투력 표만 있는 부분 스키마) — 할 일이 없다. 마커도 적지 않아 나중에 다시 본다.
    if (!present.has('djrpg_accounts')) return;

    const rows = await backfillRows(db, present.has('djrpg_characters'));
    const statements = [];
    for (const row of rows) {
      let save;
      try { save = JSON.parse(String(row.save_json)); } catch { continue; }   // 깨진 세이브는 건너뛴다
      const statement = await powerRecordInsertOperation(
        { id: String(row.account_id), password_hash: row.password_hash, slot: Number(row.slot), save },
        save,
        reachedAt(row.updated_at)
      );
      if (statement) statements.push(statement);
    }
    for (let index = 0; index < statements.length; index += BACKFILL_BATCH) {
      await db.batch(statements.slice(index, index + BACKFILL_BATCH), 'write');
    }
    // 마커는 **삽입이 모두 끝난 뒤**에 적는다 — 중간에 실패하면 다음 기회에 다시 돈다(삽입은 멱등).
    await db.execute({ sql: 'INSERT OR IGNORE INTO djrpg_meta(key,value) VALUES(?,?)', args: [POWER_BACKFILL_KEY, String(Date.now())] });
  } catch (error) {
    // 백필은 보조 작업이다 — 실패해도 전투력 랭킹 조회는 계속된다(표는 위에서 이미 만들었다).
    console.error(JSON.stringify({ event: 'power_backfill_failed', name: error?.name ?? 'Error', message: String(error?.message ?? error).slice(0, 160) }));
  }
}

export { POWER_TABLE_STATEMENTS };
