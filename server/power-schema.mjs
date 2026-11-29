/**
 * 전투력 랭킹 DDL 초기화 (2026-11-29).
 *
 * 표는 기본 스키마(`server/db/schema.mjs`의 `POWER_TABLE_STATEMENTS`)가 이미 만들지만, `/api/power`만
 * 도는 경로(오래 떠 있던 연결·새 DB)에서도 표를 보장하려고 던전·방어전과 같은 방식으로 한 번 더 실행한다.
 * 문장은 `server/db/schema.mjs` 한 곳에만 있고, 이 파일은 그것을 실행만 한다(DDL 문자열 중복 금지).
 */
import { POWER_TABLE_STATEMENTS } from './db/schema.mjs';

const schemas = new Map();

export async function powerSchema(db, key = db.url ?? db) {
  if (!schemas.has(key)) schemas.set(key, initialize(db).catch(error => { schemas.delete(key); throw error; }));
  await schemas.get(key);
}

async function initialize(db) {
  await db.batch([...POWER_TABLE_STATEMENTS], 'write');
}

export { POWER_TABLE_STATEMENTS };
