/**
 * 전투력 랭킹 조회 (2026-11-29).
 *
 * `POST /api/power` 하나에 `action: 'list'`만 둔다(던전·방어전과 같은 골격). 표(`djrpg_power_records`)는
 * 세이브 flush가 채우므로(`server/power-record.mjs`) 이 파일에는 **쓰기 경로가 없다** — 읽기 연결만 쓴다.
 *
 * 표는 계정당 1행이 아니라 **캐릭터(`account_id`+`slot`)당 1행**이다. 전투력은 캐릭터의 속성이고(HUD·내 정보·
 * 캐릭터 카드가 모두 캐릭터 단위), 《내 순위》가 지금 조작 중인 캐릭터여야 화면이 거짓말을 하지 않는다.
 * 게스트와 아직 만들지 않은 슬롯은 애초에 행이 생기지 않는다(`server/power-record.mjs`).
 *
 * 동점은 **먼저 그 전투력에 도달한 캐릭터**가 위다(`reached_at` — 값이 바뀔 때만 갱신된다).
 */
import { assertSessionId, fail } from './database.mjs';
import { powerSchema } from './power-schema.mjs';

/** 표에 보이는 상위 인원 — 던전·방어전과 같은 10줄. */
export const POWER_TOP = 10;

/** 상위 10 + 내 순위 + 참가자 수. 열은 순위·이름·직업·레벨·전투력·도달 시각이다. */
async function standing(reader, id, slot) {
  const [rows, total] = await reader.batch([
    { sql: `WITH ranked AS (
      SELECT account_id,slot,name,job,level,power,reached_at,updated_at,
             ROW_NUMBER() OVER (ORDER BY power DESC, reached_at, account_id, slot) AS rank
      FROM djrpg_power_records WHERE power>0
    ), mine AS (SELECT rank FROM ranked WHERE account_id=? COLLATE NOCASE AND slot=?)
    SELECT r.* FROM ranked r LEFT JOIN mine m ON 1=1 WHERE r.rank<=? OR r.rank=m.rank ORDER BY r.rank`,
    args: [id, slot, POWER_TOP] },
    { sql: 'SELECT COUNT(*) AS n FROM djrpg_power_records WHERE power>0', args: [] }
  ], 'read');
  const lower = String(id).toLowerCase();
  const map = row => ({
    rank: Number(row.rank), name: row.name, job: row.job ?? 'warrior', level: Number(row.level ?? 1),
    power: Number(row.power), reachedAt: Number(row.reached_at), updatedAt: Number(row.updated_at),
    mine: String(row.account_id).toLowerCase() === lower && Number(row.slot) === Number(slot)
  });
  const own = rows.rows.find(row => String(row.account_id).toLowerCase() === lower && Number(row.slot) === Number(slot));
  return {
    top: rows.rows.filter(row => Number(row.rank) <= POWER_TOP).map(map),
    mine: own ? map(own) : undefined,
    total: Number(total.rows[0]?.n ?? 0)
  };
}

/** 지금 조작 중인 슬롯 — 클라이언트가 보낸 값이 아니라 서버가 들고 있는 활성 슬롯을 쓴다(사칭 방지). */
async function activeSlot(reader, id) {
  const row = (await reader.execute({ sql: 'SELECT active_slot FROM djrpg_account_profiles WHERE account_id=?', args: [id] })).rows[0];
  const slot = Number(row?.active_slot ?? 1);
  return Number.isInteger(slot) && slot > 0 ? slot : 1;
}

/** 목록 한 번 — 읽기 연결만 쓴다(쓰기 잠금을 잡지 않는다). */
async function listing(db, id, sid) {
  await assertSessionId(db, id, sid);
  const [account, slot] = [
    await db.execute({ sql: 'SELECT password_hash FROM djrpg_accounts WHERE id=?', args: [id] }),
    await activeSlot(db, id)
  ];
  const guest = account.rows[0]?.password_hash === 'guest';
  const page = await standing(db, id, slot);
  return { standing: page, guest, recorded: Math.max(0, Number(page.mine?.power ?? 0)), slot, now: Date.now() };
}

export async function powerOperation(db, id, input = {}, sid, now = Date.now(), schemaKey) {
  await powerSchema(db, schemaKey);
  const action = input?.action ?? 'list';
  if (action !== 'list') fail(400, 'INVALID_ACTION', '지원하지 않는 랭킹 요청입니다.');
  // `now`는 응답의 `집계` 시각에 쓴다 — 표는 세이브 저장 시각을 따로 들고 있다(`updatedAt`).
  const result = await listing(db, id, sid);
  return { ...result, now: Number.isFinite(now) ? now : result.now };
}
