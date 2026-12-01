/**
 * 전투력 랭킹 **쓰기 한 문장** (2026-11-29).
 *
 * 순위 표(`djrpg_power_records`)의 값은 클라이언트가 보낸 숫자가 아니라 **서버가 세이브 원문에서 계산한 현재
 * 전투력**이다(`server/character-power.mjs`의 `rankingPower` — 기념 버프 제외). 이 모듈은 그 값을 세이브 저장
 * 트랜잭션(`server/db/save.mjs` `writeSave`)에 끼워 넣을 한 문장으로 만든다.
 *
 * 조건부 UPSERT의 핵심은 `ON CONFLICT ... DO UPDATE ... WHERE`다. 값이 그대로면 **아무 행도 쓰지 않고**(유휴
 * 사냥의 10초 flush가 표를 흔들지 않는다), 전투력이 바뀌면 `reached_at`에 그때 시각을 적는다 — 동점 정렬
 * (`power DESC, reached_at`)이 "같은 전투력은 먼저 도달한 모험가 순"이 되는 근거다. 이름·직업·레벨만 바뀐
 * 경우(이름 변경·레벨업 없이 직업 표기 바뀜)는 `reached_at`을 그대로 둔다.
 *
 * 이 파일은 `server/database.mjs`를 import하지 않는다 — `server/db/save.mjs`가 이 모듈을 쓰므로, 계정·트랜잭션
 * 계약을 끌어오면 순환 import가 된다.
 */
import { rankingPower } from './character-power.mjs';

/** 순위 표의 이름 규칙 — 던전·방어전과 같다(16자 컷, 없으면 아이디). */
export function powerRecordName(save, id) {
  const name = typeof save?.name === 'string' ? save.name.trim() : '';
  return (name || String(id)).slice(0, 16);
}

/** 직업 표기 — 세 직업 밖의 값은 전사로 본다(다른 순위 표와 같은 규칙). */
export function powerRecordJob(save) {
  return save?.job === 'archer' || save?.job === 'mage' ? save.job : 'warrior';
}

/** 레벨 — 1~30 정수(최고 레벨은 `src/game/progress.ts` `MAX_LEVEL`). */
export function powerRecordLevel(save) {
  return Number.isSafeInteger(Number(save?.level)) ? Math.max(1, Math.min(30, Number(save.level))) : 1;
}

/**
 * 순위 행의 **값**(열 순서 그대로) — 기록하지 않는 캐릭터(게스트·미생성 슬롯·깨진 세이브·전투력 0)면 `undefined`.
 *
 * UPSERT(`powerRecordOperation`)와 백필(`powerRecordInsertOperation`)이 이 한 곳을 함께 쓰므로, 이름·직업·
 * 레벨 규칙과 전투력 계산이 두 문장에서 갈릴 자리가 없다.
 */
async function powerRecordValues(row, save, at) {
  if (!row || row.password_hash === 'guest') return undefined;
  if (save?.uncreated === true || row.save?.uncreated === true) return undefined;
  const slot = Number(row.slot);
  if (!row.id || !Number.isInteger(slot) || slot < 1) return undefined;
  let power;
  try { power = await rankingPower(save); } catch { return undefined; }
  if (!Number.isFinite(power) || power <= 0) return undefined;
  const now = Number.isFinite(at) ? Math.floor(at) : Date.now();
  return [row.id, slot, powerRecordName(save, row.id), powerRecordJob(save), powerRecordLevel(save), power, now, now];
}

/**
 * 세이브 한 건의 순위 행 문장 — 기록하지 않는 캐릭터(게스트·아직 만들지 않은 슬롯·깨진 세이브)면 `undefined`.
 *
 * `row`는 `server/db/accounts.mjs` `account()`가 돌려주는 계정·캐릭터 행이다(`password_hash`·`slot`·`save`).
 * 저장을 막지 않는 것이 원칙이라, 전투력을 계산할 수 없는 세이브는 조용히 건너뛴다(그 세이브는 어차피
 * 다른 검증에서 걸리거나 화면이 고치게 된다).
 */
export async function powerRecordOperation(row, save, at = Date.now()) {
  const args = await powerRecordValues(row, save, at);
  if (!args) return undefined;
  return {
    sql: `INSERT INTO djrpg_power_records(account_id,slot,name,job,level,power,reached_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(account_id,slot) DO UPDATE SET
        name=excluded.name, job=excluded.job, level=excluded.level,
        reached_at = CASE WHEN excluded.power = djrpg_power_records.power
                          THEN djrpg_power_records.reached_at ELSE excluded.reached_at END,
        power=excluded.power, updated_at=excluded.updated_at
      WHERE excluded.power <> djrpg_power_records.power
         OR excluded.name  <> djrpg_power_records.name
         OR excluded.job   <> djrpg_power_records.job
         OR excluded.level <> djrpg_power_records.level`,
    args
  };
}

/**
 * 기존 캐릭터 백필용 **삽입 전용** 문장 (2026-12-01).
 *
 * 표를 처음 만든 뒤 한 번 도는 백필은 **이미 있는 행을 절대 덮어쓰지 않는다** — 지금 저장 흐름이 적어 둔
 * `reached_at`(동점 정렬의 근거)과 최신 전투력이 오래된 세이브 사본으로 되돌아가면 안 되기 때문이다.
 * 그래서 UPSERT 대신 `ON CONFLICT DO NOTHING`을 쓴다(동시에 두 워커가 백필해도 결과가 같다).
 */
export async function powerRecordInsertOperation(row, save, at = Date.now()) {
  const args = await powerRecordValues(row, save, at);
  if (!args) return undefined;
  return {
    sql: `INSERT INTO djrpg_power_records(account_id,slot,name,job,level,power,reached_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(account_id,slot) DO NOTHING`,
    args
  };
}
