import {account,assertSession,assertSessionId,transaction,fail} from './database.mjs';
import {dungeonSchema,DUNGEON_MAX_FLOOR} from './dungeon-schema.mjs';
import {verifyDungeonClear,DUNGEON_MIN_SECONDS,DUNGEON_DEFAULT_SEED} from './dungeon-verify.mjs';
import { randomSeed } from '../src/game/rng.ts';

// 순위 근거는 클라이언트가 보낸 층이 아니라 **서버가 들고 있는 계정 세이브의 최고층**이고, 그 세이브는
// 다시 **서버가 검증한 기록(+1층)**까지만 저장된다(`server/database.mjs` `writeSave`). 즉 최고층을 올리는
// 유일한 길은 이 파일의 `submit`이며, `submit`은 `start`로 받은 서버 시각과 시드로 리플레이한 최소
// 클리어 시간, 클라이언트가 보낸 전투 요약을 함께 본다(작업 209·210).
const floorOf = save => {
  const floor = Number(save?.dungeonFloor);
  return Number.isInteger(floor) && floor > 0 ? Math.min(DUNGEON_MAX_FLOOR, floor) : 0;
};
const recordFloorOf = row => {
  const floor = Number(row?.dungeon_record_floor);
  return Number.isInteger(floor) && floor > 0 ? Math.min(DUNGEON_MAX_FLOOR, floor) : 0;
};
/**
 * 아직 `submit`되지 않은 클리어의 도전 기록을 다음 층 `start`가 덮어쓰지 않는 유예 시간(2026-11-29).
 *
 * 화면은 클리어 결과에서 바로 다음 층으로 넘어가므로, 세이브는 이미 `N층 클리어`라고 적혔는데 순위 기록은
 * 아직 `N-1층`인 채로 `start(N+1)`이 먼저 도착할 수 있다. 그때 도전 기록(시드·시작 시각)을 덮어쓰면
 * `submit(N)`이 검증할 근거가 사라져 `DUNGEON_NOT_STARTED`로 클리어가 사라지고, 세이브의 `dungeonFloor`가
 * 기록+1로 잘려 이후 층까지 연쇄로 막힌다. 이 유예 안에서는 `pending`으로 답해 클라이언트가 클리어를 먼저
 * 올리게 하고, 유예가 지나면(앱을 닫아 전송이 사라진 경우) 새 도전을 그대로 받는다 — 영구히 막지 않는다.
 */
export const DUNGEON_PENDING_MS = 30_000;
const nameOf = (save,id) => typeof save?.name === 'string' && save.name.trim() ? save.name.slice(0,16) : id;
// 상위 10명 + 내 기록. 동률이면 서버가 먼저 기록한 사람(먼저 깬 사람)이 위로 온다.
async function standing(reader,id){
  const [rows,total] = await reader.batch([
    {sql:`WITH ranked AS (
      SELECT account_id,name,cleared_floor,cleared_at,ROW_NUMBER() OVER (ORDER BY cleared_floor DESC,cleared_at,account_id) AS rank
      FROM djrpg_dungeon_records WHERE cleared_floor>0
    ), mine AS (SELECT rank FROM ranked WHERE account_id=? COLLATE NOCASE)
    SELECT r.* FROM ranked r LEFT JOIN mine m ON 1=1 WHERE r.rank<=10 OR r.rank=m.rank ORDER BY r.rank`,args:[id]},
    {sql:'SELECT COUNT(*) AS n FROM djrpg_dungeon_records WHERE cleared_floor>0',args:[]}
  ],'read');
  const lower = String(id).toLowerCase();
  const map = row => ({rank:Number(row.rank),name:row.name,clearedFloor:Number(row.cleared_floor),clearedAt:Number(row.cleared_at),mine:String(row.account_id).toLowerCase()===lower});
  const own = rows.rows.find(row => String(row.account_id).toLowerCase() === lower);
  return {top:rows.rows.filter(row => Number(row.rank) <= 10).map(map),mine:own?map(own):undefined,total:Number(total.rows[0]?.n ?? 0)};
}
/**
 * 순위 조회는 **읽기 연결만** 쓴다 — 예전에는 list도 쓰기 트랜잭션을 열어 두 번째 인자(정산·쓰기)와
 * 같은 잠금을 두고 줄을 세웠다. 지금은 계정 한 줄과 순위 쿼리를 읽기 배치 한 번으로 끝낸다.
 */
async function listing(db,id,sid){
  await assertSessionId(db,id,sid);
  const [rows] = await db.batch([
    {sql:'SELECT password_hash FROM djrpg_accounts WHERE id=?',args:[id]}
  ],'read');
  const guest = rows.rows[0]?.password_hash === 'guest';
  const page = await standing(db,id);
  return {standing:page,guest,recorded:Math.max(page.mine?.clearedFloor ?? 0,0),now:Date.now()};
}
export async function dungeonOperation(db,id,input={},sid,now=Date.now(),schemaKey){
  await dungeonSchema(db,schemaKey);
  const action = input.action ?? 'list';
  if(!['list','start','submit'].includes(action))fail(400,'INVALID_ACTION','지원하지 않는 던전 요청입니다.');
  if(action==='list')return listing(db,id,sid);
  return transaction(db,async tx=>{
    const owner = await account(tx,id);assertSession(owner,sid);
    const guest = owner.password_hash === 'guest';
    if(guest)fail(403,'GUEST_READ_ONLY','던전 순위는 정식 계정으로 로그인하면 기록됩니다.');
    if(action==='start'){
      // 도전 시작 시각과 **시드**는 서버가 정한다(작업 211). 같은 층을 다시 열면 이미 적힌 시각·시드를 그대로
      // 두어, 화면을 다시 그렸다는 이유로 검증 시간이 초기화되거나 전투 난수가 바뀌지 않게 한다.
      const claimed = Number(input.floor);
      const floor = Number.isInteger(claimed) ? Math.min(DUNGEON_MAX_FLOOR, Math.max(1, claimed)) : Math.min(DUNGEON_MAX_FLOOR, floorOf(owner.save) + 1);
      const existing = (await tx.execute({sql:'SELECT floor,started_at,updated_at,seed FROM djrpg_dungeon_attempts WHERE account_id=?',args:[id]})).rows[0];
      const sameFloor = Boolean(existing && Number(existing.floor) === floor);
      // 아직 기록되지 않은 클리어(세이브는 그 층을 클리어했다고 적혀 있는데 순위 기록은 뒤처짐)가 방금 저장됐으면
      // 그 도전 기록을 지키고 `pending`으로 답한다 — 클라이언트는 들고 있는 요약을 먼저 올린 뒤 다시 시작한다.
      if(existing && !sameFloor && input.force !== true){
        const pendingFloor = Number(existing.floor);
        const savedAt = Date.parse(String(owner.character_updated_at ?? ''));
        const fresh = Number.isFinite(savedAt) && now - savedAt < DUNGEON_PENDING_MS;
        if(Number.isInteger(pendingFloor) && pendingFloor > 0 && pendingFloor <= DUNGEON_MAX_FLOOR
          && floorOf(owner.save) === pendingFloor && recordFloorOf(owner) < pendingFloor && fresh)
          return {started:false,pending:true,pendingFloor,floor,now};
      }
      const startedAt = sameFloor ? Number(existing.started_at) : now;
      const storedSeed = sameFloor && Number.isSafeInteger(Number(existing.seed)) && existing.seed !== null ? Number(existing.seed) >>> 0 : undefined;
      const seed = storedSeed ?? randomSeed();
      await tx.execute({sql:'INSERT INTO djrpg_dungeon_attempts(account_id,floor,started_at,updated_at,seed) VALUES (?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET floor=excluded.floor,started_at=excluded.started_at,updated_at=excluded.updated_at,seed=excluded.seed',args:[id,floor,startedAt,now,seed]});
      return {started:true,floor,startedAt,now,seed};
    }
    const savedFloor = floorOf(owner.save);
    const row = (await tx.execute({sql:'SELECT cleared_floor,cleared_at FROM djrpg_dungeon_records WHERE account_id=?',args:[id]})).rows[0];
    const current = Math.max(0, Number(row?.cleared_floor ?? 0));
    // 클리어한 층은 클라이언트가 함께 보낸다(2026-11-29). 예전에는 세이브의 `dungeonFloor`만 근거로 삼아,
    // 저장 단계에서 `기록+1`로 잘린 뒤에는 검증된 전투가 있어도 한 층도 올릴 수 없었다(연쇄 실패).
    // 층을 보내지 않는 예전 클라이언트는 지금까지처럼 세이브의 층을 쓴다.
    const askedFloor = Number(input.floor);
    const wanted = Number.isInteger(askedFloor) ? Math.min(DUNGEON_MAX_FLOOR, Math.max(1, askedFloor)) : savedFloor;
    // **기록 가능한 층은 서버가 아는 진행에서만 나온다**(보안 감사 2026-11-30, VULN-01). 예전에는 `input.floor`를
    // 그대로 claim으로 써서, 기록이 빈 계정(`current===0`)이면 세이브를 1층으로만 적어 두고 10층을 주장해도 검증
    // 없이 그대로 기록됐다(가입 → 세이브 1회 → submit 1회로 순위 1위). 이제 claim은 **세이브가 주장하는 층을 넘지
    // 않고**, 그 세이브의 층은 저장 단계가 `기록+1`까지만 올려 준다(`clampSaveProgress`의 `dungeonCap`). 한 층
    // 이상 뛰는 주장은 아래에서 `DUNGEON_OUT_OF_ORDER`으로 거부하고, 아래의 따라잡기(`catchUp`)만 예외다.
    const catchUp = current === 0 && savedFloor > 1 && wanted >= savedFloor;
    const claim = catchUp ? savedFloor : Math.min(wanted, savedFloor);
    let recorded = current;
    // 서버 리플레이가 요약까지 확인했는지 — 응답과 로그에 남긴다(작업 211).
    let verified = false;
    if(savedFloor===0){
      // 계정 초기화처럼 세이브의 진행이 지워졌으면 순위 기록도 남기지 않는다.
      if(row)await tx.execute({sql:'DELETE FROM djrpg_dungeon_records WHERE account_id=?',args:[id]});
      await tx.execute({sql:'DELETE FROM djrpg_dungeon_attempts WHERE account_id=?',args:[id]});
      recorded = 0;
    }else if(claim<=current){
      // 이미 검증된 층 — 다시 보내도 기록은 그대로이고 경과 시간을 요구하지 않는다(멱등).
      if(nameOf(owner.save,id)!==row.name)await tx.execute({sql:'UPDATE djrpg_dungeon_records SET name=?,updated_at=? WHERE account_id=?',args:[nameOf(owner.save,id),now,id]});
      recorded = current;
    }else if(catchUp){
      // 배포 전에 이미 더 깊이 간 계정: 서버 기록이 세이브를 따라오지 못한 경우다(순위·검증이 없던 시절의 세이브,
      // 시즌 초기화로 기록만 지워진 계정). **기록이 비어 있고 세이브가 그 깊이를 주장할 때 딱 한 번** 인정해
      // 따라잡게 한다 — 그러지 않으면 그 계정은 한 층씩 올리는 규칙에 걸려 영원히 순위에 오르지 못한다.
      // 새 계정은 세이브의 `dungeonFloor`가 `기록+1`까지만 저장되므로 `savedFloor > 1`인 세이브를 만들 수 없어
      // 이 자리에 오지 못한다(그래서 세이브 1 + submit 1로 순위를 올리는 우회가 막힌다).
      await tx.execute({sql:'INSERT INTO djrpg_dungeon_records VALUES (?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET name=excluded.name,cleared_floor=excluded.cleared_floor,cleared_at=excluded.cleared_at,updated_at=excluded.updated_at',args:[id,nameOf(owner.save,id),claim,now,now]});
      await tx.execute({sql:'DELETE FROM djrpg_dungeon_attempts WHERE account_id=?',args:[id]});
      recorded = claim;
    }else{
      // 클라이언트가 세이브보다 깊은 층을 주장했다(예전에는 이 값이 그대로 기록됐다) — 한 층씩만 기록한다.
      if(claim>current+1)fail(409,'DUNGEON_OUT_OF_ORDER','던전은 한 층씩만 기록할 수 있습니다. 최신 진행을 다시 불러오세요.');
      const attempt = (await tx.execute({sql:'SELECT floor,started_at,seed FROM djrpg_dungeon_attempts WHERE account_id=?',args:[id]})).rows[0];
      if(!attempt||Number(attempt.floor)!==claim)fail(409,'DUNGEON_NOT_STARTED','던전 도전 시작이 서버에 기록되지 않았습니다. 층에 다시 들어가 주세요.');
      // 시드·경과 시간·클라이언트가 보낸 전투 요약을 같은 잣대로 본다(작업 211). 시간만 흘려보낸 요청은
      // 실제 전투 결과(스텝 수·남은 체력)를 알 수 없어 통과하지 못한다.
      const seed = attempt.seed === null || attempt.seed === undefined ? DUNGEON_DEFAULT_SEED : Number(attempt.seed) >>> 0;
      const elapsed = (now-Number(attempt.started_at))/1000;
      const verdict = verifyDungeonClear({save:owner.save,floor:claim,seed,summary:input.summary,elapsedSeconds:elapsed});
      // 세이브 본문·토큰 없이 판정 근거만 남긴다(metrics 정책과 같다).
      try{console.log(JSON.stringify({event:'dungeon_verify',floor:claim,ok:verdict.ok,code:verdict.code??'',...verdict.diagnostics}));}catch{}
      if(!verdict.ok)fail(409,verdict.code,verdict.code==='DUNGEON_TOO_FAST'?`${claim}층 클리어로 확인하기에 시간이 부족합니다. 잠시 뒤 다시 시도해 주세요.`
        :verdict.code==='DUNGEON_SUMMARY_REQUIRED'?'전투 결과가 없어 클리어를 확인할 수 없습니다. 층에 다시 들어가 도전해 주세요.'
        :'전투 기록이 서버 검증과 맞지 않습니다. 층에 다시 들어가 도전해 주세요.');
      // 최고층은 오르기만 하고, 같은 층을 다시 올리면 처음 기록한 시각을 그대로 둔다(동률 순서 보존).
      await tx.execute({sql:'INSERT INTO djrpg_dungeon_records VALUES (?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET name=excluded.name,cleared_floor=excluded.cleared_floor,cleared_at=excluded.cleared_at,updated_at=excluded.updated_at',args:[id,nameOf(owner.save,id),claim,now,now]});
      // 이 층의 도전 기록만 지운다 — 다음 층의 `start`가 이미 새 도전을 적어 두었을 수 있다.
      await tx.execute({sql:'DELETE FROM djrpg_dungeon_attempts WHERE account_id=? AND floor=?',args:[id,claim]});
      recorded = claim;
      verified = verdict.verified;
    }
    return {standing:await standing(tx,id),guest,recorded,now,verified:verified&&recorded>current,summaryVerified:verified};
  });
}
export {replayDungeonFloor,requiredClearSeconds,DUNGEON_MIN_SECONDS} from './dungeon-verify.mjs';
