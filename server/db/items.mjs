/**
 * 아이템 소유권·가방 규칙 (작업 260 — `server/database.mjs` 5분할).
 *
 * 규칙은 종전과 같다. 여기서 지키는 계약:
 *  - 가방 40칸: 장비 1개 = 1칸, **보물 주머니는 수량 무관 1칸**, 영구 스탯북은 종류당 1칸(주머니 스택형).
 *  - 이미 서버 세이브가 들고 있는 수까지는 인정한다(`bagCapacityLimit`, 작업 246) — 넘친 계정이
 *    `400 INVALID_SAVE`로 영구 잠기면 거래소·우편이 통째로 막히던 사고(`#20869`)의 재발 방지다.
 *  - 아이템 소유는 두 표(`djrpg_item_owners` 위치·`djrpg_character_item_owners` 슬롯)의 미러다.
 *    어긋나면 `409 ITEM_CONFLICT` — 통합은 후속 단계(PR-6)다.
 *  - **슬롯 매핑 누락은 복구한다**(2026-11-24): 소유 기록이 이 계정 `inventory`이고 그 아이템이 그 캐릭터의
 *    직전 서버 세이브에 들어 있으면, 매핑이 없어도(또는 `0`=창고·거래 표시여도) **지금 슬롯으로 다시 적는다**.
 *    부캐릭(2번 이상)만 "1번 캐릭터로 저장한 뒤 다시 시도하세요"로 막던 규칙이 창고 왕복·구세이브에서
 *    영구 409가 되던 자리다. 다른 슬롯 번호가 적힌 진짜 중복·남의 계정 아이템은 종전대로 막는다.
 */
import { ApiError, fail } from './errors.mjs';
import { validateSave } from './save.mjs';
import { itemWithinBounds, mintFloorFor, rewardBudget, secondaryStatCeiling, POUCH_MAX_GOLD } from '../save-guard.mjs';
import { extraOptionsWithin, normalizeExtraOptions } from '../extra-options.mjs';
import { statBookValid } from '../stat-books.mjs';
import { bagSlotCount } from '../core/rewardGrant.mjs';

export const itemsOf = save => [...(save.bag ?? []), ...Object.values(save.equipment ?? {}).filter(Boolean)];

/** 가방 40칸 — `src/game/bagCapacity.ts`와 같은 규칙(장비 1개=1칸, 주머니 수량 무관 1칸, 책 종류당 1칸). */
export const EQUIPMENT_BAG_LIMIT = 40;
/** 가방 40칸에 세는 수. 배열이 아니면 0. 규칙은 `server/core/rewardGrant.mjs` 한 곳에 있다. */
export const countedBagItems = (bag, job) => bagSlotCount({ bag: Array.isArray(bag) ? bag : [], job });

/**
 * 이 세이브에 허용하는 가방 상한(작업 246).
 *
 * 서버는 보상(우편·일일·주간·업적 스킬북)과 거래 수령에서 **칸 검사 없이** 아이템을 넣는다. 그래서 서버
 * 세이브 자체가 40칸을 넘는 경우가 생기는데, 저장까지 40칸으로 막으면 그 뒤로 클라이언트의 모든 `save`가
 * `400 INVALID_SAVE`("가방 또는 장비 데이터가 올바르지 않습니다.")로 거절되고, `sync.flush()`가 실패해
 * **거래소·우편 수령 전체가 영구히 잠긴다**(사용자 제보 `#20869`·`#20887`·`#20915`).
 *
 * 그래서 상한은 **이미 서버 세이브가 들고 있는 수**까지 인정하고, 클라이언트가 그 위로 더 넣는 것만 거절한다.
 * 넘친 계정은 아이템을 잃지 않고 저장이 풀리며, 분해·판매로 40칸 아래로 내려오면 종전 규칙으로 돌아간다.
 */
export const bagCapacityLimit = save => Math.max(EQUIPMENT_BAG_LIMIT, countedBagItems(save?.bag, save?.job));

// Fetch both persisted and incoming inventory owners alongside the trade's other reads.
export function inventoryOwnerQuery(id, incoming) {
  const bag = Array.isArray(incoming?.bag) ? incoming.bag : [];
  const equipment = incoming?.equipment && typeof incoming.equipment === 'object' ? Object.values(incoming.equipment) : [];
  if (incoming !== undefined) validateSave(incoming);
  // 가방 40칸은 **장비·타직업 스킬북·보물 주머니**를 세고 내 직업 스킬북은 세지 않는다(작업 253·248).
  // 최종 판정은 `before`를 아는 `reconcileItems` 한 곳에서 한다(작업 246) — 이 함수는 트랜잭션의 첫 배치에서
  // 서버 세이브를 읽기 전에 불리므로, 여기서는 장비 칸 수만 본다. 넘친 가방을 400으로 막으면 서버가 스스로
  // 만든 초과분 때문에 거래·우편이 영구히 잠긴다.
  if (equipment.length > 10) fail(400, 'INVALID_SAVE', '가방 또는 장비 데이터가 올바르지 않습니다.');
  const ids = [...bag, ...equipment].map(item => item?.id).filter(value => typeof value === 'string');
  return { sql: `SELECT o.*, m.slot AS character_slot FROM djrpg_item_owners o LEFT JOIN djrpg_character_item_owners m ON m.item_id=o.item_id WHERE o.item_id IN (
    SELECT json_extract(j.value,'$.id') FROM djrpg_characters c, json_each(c.save_json,'$.bag') j WHERE c.account_id=?
    UNION SELECT json_extract(j.value,'$.id') FROM djrpg_characters c, json_each(c.save_json,'$.equipment') j WHERE c.account_id=?
    UNION SELECT value FROM json_each(?)
  )`, args: [id, id, JSON.stringify(ids)] };
}

function itemValid(item) {
  // 'pouch' = 무작위 보물 주머니(작업 207), 'statbook' = 영구 스탯북(파트 B) — 장비와 같은 이름·등급·stats 형식의
  // 소모품이다. 스킬북(`skillbook`)은 폐지되어 더 이상 저장을 받지 않는다 — 남은 세이브는 클라이언트
  // `migrateItem`이 버리고, 소유 기록만 `consumed`로 정리된다.
  const slots = ['weapon','offhand','helmet','armor','necklace','gloves','belt','boots','ring1','ring2','statbook','pouch'];
  return item && (item.locked === undefined || typeof item.locked === 'boolean') && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 100 && typeof item.name === 'string' && item.name.length <= 100 && slots.includes(item.slot) && ['common','magic','rare','epic','unique','legendary'].includes(item.rarity) && item.stats && typeof item.stats === 'object' && !Array.isArray(item.stats) && Object.entries(item.stats).every(([key, value]) => ['attack','defense','health','crit','speed','cdr'].includes(key) && Number.isFinite(value) && value >= 0 && value <= 100000) && (item.slot !== 'statbook' || statBookValid(item)) && (item.slot !== 'pouch' || item.kind === 'pouch')
    // 추가옵션(작업 238): 에픽 1·유니크 2·전설 3개, 허용 키 10종·키별 1~3% 정수만.
    && extraOptionsWithin(item)
    // 2차 스탯 척도 버전(밸런스 v2) — 2만 허용한다(옛 값은 클라이언트가 2로 바꿔 보낸다).
    && (item.sec === undefined || item.sec === 2);
}
const ringSlot = item => typeof item?.slot === 'string' && item.slot.startsWith('ring') ? 'ring' : item?.slot;
const itemStats = ['attack','defense','health','crit','speed','cdr'];
// 강화 단계(`plus`, 작업 201)는 **표시 전용**이다. 능력치는 이미 각 스탯에 8%씩 반영되어 stats에 들어 있으므로
// identity·sameItemBody는 plus를 보지 않는다 — 옛 장비가 로드 때 보수적으로 역산한 plus를 얻어도, 값이 없는
// 클라이언트가 plus: 0을 보내도 409 ITEM_CONFLICT가 나지 않는다(이름·스탯·등급 검사는 그대로).
const normalizePlus = item => {
  if (item && item.plus !== undefined) {
    const plus = Math.floor(Number(item.plus));
    item.plus = Number.isFinite(plus) ? Math.min(7, Math.max(0, plus)) : 0;
  }
  return item;
};
const identity = item => JSON.stringify([item.name, ringSlot(item), item.rarity, item.kind ?? 'equipment', item.skillId ?? '', ...itemStats.map(key => item.stats?.[key] ?? 0)]);
// 이름만 다른 같은 아이템인지(구버전 클라이언트가 저장 이름을 마이그레이션하며 바꾼 경우) 판정한다.
// stats·rarity·slot·kind·skillId가 달라지면 거짓이므로 능력치·등급 변조 차단은 그대로 유지된다.
const sameItemBody = (a, b) => Boolean(a && b) && a.id === b.id && ringSlot(a) === ringSlot(b) && a.rarity === b.rarity && (a.kind ?? 'equipment') === (b.kind ?? 'equipment') && (a.skillId ?? '') === (b.skillId ?? '') && itemStats.every(key => (a.stats?.[key] ?? 0) === (b.stats?.[key] ?? 0));
// 2차 스탯(치명·공속·쿨감)은 밸런스 v2에서 생성식이 바뀌었다. 저장된 옛 장비(sec<2)는 클라이언트가 새 척도로
// 한 번만 바꿔 보낼 수 있고, 그 값이 서버가 아는 상한 안이면 받아들여 서버 사본을 새 값으로 바꾼다.
// 이후로는 `sec:2` 사본과 정확히 같아야 하므로 변조는 계속 409로 막힌다.
const legacySecondaryMatch = (stored, item) => {
  if (!stored || item?.sec !== 2 || (stored.sec ?? 1) >= 2) return false;
  if (ringSlot(stored) !== ringSlot(item) || stored.rarity !== item.rarity) return false;
  if ((stored.kind ?? 'equipment') !== (item.kind ?? 'equipment') || (stored.skillId ?? '') !== (item.skillId ?? '')) return false;
  if (stored.name !== item.name) return false;
  for (const key of ['attack', 'defense', 'health']) if ((stored.stats?.[key] ?? 0) !== (item.stats?.[key] ?? 0)) return false;
  const ceiling = secondaryStatCeiling(item);
  if (!ceiling) return false;
  return ['crit', 'speed', 'cdr'].every(key => {
    const value = item.stats?.[key] ?? 0;
    return value >= 0 && value <= ceiling[key];
  });
};
// 소유권 테이블의 사본이 깨졌을 수 있으므로 해석 실패는 예외가 아니라 '불일치'로 다룬다.
const ownerItem = owner => { try { const value = JSON.parse(owner.item_json); return value && typeof value === 'object' ? value : undefined; } catch { return undefined; } };
/**
 * 화면이 저장된 2차 스탯을 **다시 계산하며 깎인** 경우를 받아 주는가(2026-11-24).
 *
 * 저장 목록(`sec:2` 장비)은 처음 저장될 때의 치명·공속·쿨감을 그대로 들고 있는데, 클라이언트가 로드 때
 * 등급·티어로 다시 계산하면서 강화(`plus`)·쯔바이핸드 보너스를 빼고 깎는 바람에 두 값이 어긋났다.
 * 그 상태로는 `identity`가 영원히 달라 그 캐릭터의 모든 저장이 `409 ITEM_CONFLICT`가 되고(관우 슬롯 5 벨트·
 * sim 슬롯 2 쯔바이핸드), 재접속해도 같은 화면을 다시 받아 빠져나올 수 없다.
 *
 * 그래서 **내려가는 방향만** 한 번 받아 서버 사본을 새 값으로 바꿔 준다. 올리는 값은 드롭 공식만 만들 수
 * 있으므로 받지 않고, 공결·방여·체력·이름·등급·부위가 다르면 종전대로 막는다.
 */
const secondaryDriftMatch = (stored, item) => {
  if (!stored || item?.sec !== 2 || (stored.sec ?? 1) < 2) return false;
  if (stored.id !== item.id || stored.name !== item.name) return false;
  if (ringSlot(stored) !== ringSlot(item) || stored.rarity !== item.rarity) return false;
  if ((stored.kind ?? 'equipment') !== (item.kind ?? 'equipment') || (stored.skillId ?? '') !== (item.skillId ?? '')) return false;
  for (const key of ['attack', 'defense', 'health']) if ((stored.stats?.[key] ?? 0) !== (item.stats?.[key] ?? 0)) return false;
  const ceiling = secondaryStatCeiling(item);
  if (!ceiling) return false;
  let dropped = false;
  for (const key of ['crit', 'speed', 'cdr']) {
    const before = stored.stats?.[key] ?? 0, after = item.stats?.[key] ?? 0;
    if (after > before || after < 0 || after > ceiling[key]) return false;
    if (after !== before) dropped = true;
  }
  return dropped;
};

export async function reconcileItems(tx, id, before, after, options = {}) {
  const next = itemsOf(after), previous = itemsOf(before), ids = new Set();
  // 가방 40칸은 장비 1개=1칸, 보물 주머니 수량 무관 1칸, 영구 스탯북 종류당 1칸으로 센다(주머니 스택형).
  // 이미 40칸을 넘긴 세이브(예전 규칙에서 받아 둔 아이템)는 저장을 거부하면 게임이
  // 통째로 잠기므로 **지금 개수 이하를 유지하는 저장은 허용**하고, 늘리는 저장만 막는다.
  // 새로 만들어지는 아이템(소유 기록 없는 id)의 상한 — **서버가 아는 도달 진행**으로만 정한다(보안 감사
  // 2026-11-30, VULN-02). 예전에는 `도달 층 + 이 창의 보스 수`였고, 보스 수가 경과 시간에 비례해 10분만
  // 지나도 상한이 120층 넘게 열려 공격력 수천의 장비가 통과했다. 지금은 시간이 아니라 진행이 상한을 연다.
  const guard = rewardBudget(before, options.elapsedSeconds);
  const mintFloor = mintFloorFor(before, after, options.elapsedSeconds);
  let minted = 0;
  // 상한은 **이미 서버가 들고 있는 수**(`max(40, 현재 칸)`)까지 — 서버가 보상으로 넣어 준 초과분을 저장에서
  // 막지 않고, 클라이언트가 그 위로 더 넣는 것만 거절한다(작업 246·248, 가방은 모든 아이템을 센다).
  const bagLimit = bagCapacityLimit(before);
  if (!Array.isArray(after.bag) || !after.equipment || typeof after.equipment !== 'object' || Object.values(after.equipment).length > 10) fail(400, 'INVALID_SAVE', '가방 또는 장비 데이터가 올바르지 않습니다.');
  if (countedBagItems(after.bag, after.job) > bagLimit) fail(400, 'INVALID_SAVE', `가방이 ${bagLimit}칸까지입니다. 장비를 분해하거나 거래소에 올려 자리를 비워 주세요(보물 주머니는 수량과 상관없이 한 칸입니다).`);
  const previousValid = previous.filter(itemValid);
  const previousById = new Map(previousValid.map(item => [item.id, item]));
  const allIds = [...new Set([...previousValid, ...next].map(item => item?.id).filter(id => typeof id === 'string'))];
  const owned = options.owned ?? (allIds.length ? (await tx.execute({ sql: `SELECT * FROM djrpg_item_owners WHERE item_id IN (${allIds.map(() => '?').join(',')})`, args: allIds })).rows : []);
  const owners = new Map(owned.map(owner => [owner.item_id, owner]));
  const slot = Number(options.slot ?? 1);
  const mapped = options.owned ? options.owned.filter(row => row.character_slot !== null && row.character_slot !== undefined).map(row => ({ item_id: row.item_id, slot: row.character_slot }))
    : allIds.length ? (await tx.execute({ sql: `SELECT item_id,slot FROM djrpg_character_item_owners WHERE account_id=? AND item_id IN (${allIds.map(() => '?').join(',')})`, args: [id, ...allIds] })).rows : [];
  const slotsByItem = new Map(mapped.map(row => [row.item_id, Number(row.slot)]));
  const writes = [];
  for (const item of next) {
    normalizePlus(item);
    // 추가옵션(작업 238)은 `id`에서 다시 계산해 덮어쓴다 — 클라이언트가 보낸 값을 믿지 않는다.
    normalizeExtraOptions(item);
    if (!itemValid(item) || ids.has(item.id)) fail(400, 'INVALID_ITEM', '중복되었거나 잘못된 아이템입니다.');
    ids.add(item.id);
    const owner = owners.get(item.id);
    if (owner) {
      const stored = ownerItem(owner);
      if (String(owner.account_id).toLowerCase() !== id.toLowerCase()) fail(409, 'ITEM_CONFLICT', '다른 계정 소유의 아이템입니다. 최신 데이터를 다시 불러오세요.');
      if (owner.location !== 'inventory') fail(409, 'ITEM_CONFLICT', '창고·거래 중이거나 이미 소모된 아이템입니다. 최신 데이터를 다시 불러오세요.');
      if (!stored || identity(stored) !== identity(item)) {
        // 2차 스탯 척도 마이그레이션(밸런스 v2) — 옛 장비의 치명·공속을 새 척도로 바꾼 한 번의 저장을 받는다.
        if (legacySecondaryMatch(stored, item)) {
          writes.push({ sql: 'UPDATE djrpg_item_owners SET item_json=? WHERE item_id=?', args: [JSON.stringify(item), item.id] });
        } else if (secondaryDriftMatch(stored, item)) {
          // 화면이 저장값을 다시 계산하며 깎은 2차 스탯 — 서버 사본을 이 값으로 바꿔 다음 저장부터 맞춘다.
          writes.push({ sql: 'UPDATE djrpg_item_owners SET item_json=? WHERE item_id=?', args: [JSON.stringify(item), item.id] });
        } else {
          // latest.save(before)에 같은 id가 같은 능력치로 이미 있고 이름만 달라졌다면,
          // 구버전 클라이언트의 아이템 이름 마이그레이션으로 보고 서버 세이브 이름으로 되돌려 통과시킨다.
          const known = previousById.get(item.id);
          if (!known || !sameItemBody(known, item)) fail(409, 'ITEM_CONFLICT', '아이템 정보가 서버 기록과 다릅니다. 최신 데이터를 다시 불러오세요.');
          if (item.name !== known.name) item.name = known.name;
          if (!stored || stored.name !== item.name || (item.sec ?? 0) !== (stored.sec ?? 0)) writes.push({ sql: 'UPDATE djrpg_item_owners SET item_json=? WHERE item_id=?', args: [JSON.stringify(item), item.id] });
        }
      }
    }
    if (!owner && !previousById.has(item.id)) {
      // 서버 기록에 없는, **이번에 처음 보이는** 아이템. 개수와 능력치를 드롭 공식 상한으로 제한한다.
      // 이미 저장돼 있던 아이템(`previousById`)은 예전에 받아들인 것이므로 소유 기록만 채우고 넘긴다
      // — 그러지 않으면 이 경계를 처음 배포한 날 기존 계정의 가방이 통째로 거부된다.
      if (++minted > guard.items) fail(400, 'INVALID_ITEM', '아이템 생성이 서버 허용 범위를 넘었습니다.');
      if (!itemWithinBounds(item, mintFloor)) fail(400, 'INVALID_ITEM', '아이템 능력치가 서버 기록과 다릅니다. 최신 데이터를 다시 불러오세요.');
    }
    // 슬롯 매핑의 `0`은 "어느 캐릭터도 아니다"(창고·거래 이동 표시)다 — 누락과 함께 **미지정**으로 보고,
    // 다른 슬롯 번호만 충돌로 다룬다.
    const assigned = slotsByItem.has(item.id) && slotsByItem.get(item.id) !== 0 ? slotsByItem.get(item.id) : undefined;
    if (assigned !== undefined && assigned !== slot) fail(409, 'ITEM_CONFLICT', '다른 캐릭터가 가진 아이템입니다. 그 캐릭터로 접속해 사용하세요.');
    if (assigned === undefined) {
      // 1번 캐릭터는 종전대로 소유 기록만 있으면 받아 준다. 부캐릭은 **직전 서버 세이브에 있던 아이템**이면
      // 지금 캐릭터 소유로 복구한다 — 창고에서 꺼낸 아이템·구세이브처럼 매핑 행만 빠진 정상 아이템이다.
      // 서버가 들고 있던 세이브가 근거이므로 클라이언트가 아이템을 끌어올 수 없다(새 id는 아래 minted 검사를 지난다).
      if (owner && slot !== 1 && !previousById.has(item.id)) fail(409, 'ITEM_CONFLICT', '기존 아이템의 소유 캐릭터를 확인할 수 없습니다. 1번 캐릭터로 한 번 저장한 뒤 다시 시도하세요.');
      writes.push({ sql: 'INSERT INTO djrpg_character_item_owners(item_id,account_id,slot) VALUES (?,?,?) ON CONFLICT(item_id) DO UPDATE SET account_id=excluded.account_id, slot=excluded.slot', args: [item.id, id, slot] });
    }
  }
  // Include removed legacy items, preventing resurrection after consumption.
  const unregistered = new Map([...previousValid, ...next].filter(item => !owners.has(item.id)).map(item => [item.id, item]));
  for (const item of unregistered.values()) writes.push({ sql: 'INSERT INTO djrpg_item_owners VALUES (?,?,?,?)', args: [item.id, id, ids.has(item.id) ? 'inventory' : 'consumed', JSON.stringify(item)] });
  for (const item of previousValid) if (!ids.has(item.id) && owners.has(item.id)) writes.push({ sql: "UPDATE djrpg_item_owners SET location='consumed' WHERE item_id=? AND account_id=? AND location='inventory'", args: [item.id, id] });
  if (options.operations) options.operations.push(...writes);
  else if (writes.length) await tx.batch(writes);
  // 보물 주머니 개봉 금화(2026-11-22) — 주머니는 클라이언트가 까고 결과를 이 저장으로 보낸다.
  // 한 번에 열기로 금화가 한 저장 창에 몰리면(30개 = 최대 150,000G) 사냥 시간 기준 상한(`rewardBudget.gold`)에
  // 잘리므로, **이번 저장에서 소모된 주머니 수 × `POUCH_MAX_GOLD`** 를 정당한 금화로 인정해 돌려준다
  // (호출자가 `writeSave(..., { goldCredit })`로 넘긴다).
  //
  // 소모로 세는 것: 직전 세이브의 주머니 중 이번 세이브에 없고, 소유 위치가 `inventory`(또는 기록 없음)인 것.
  // 창고·거래소로 옮긴 주머니는 위치가 `warehouse`·`market`이라 세지 않는다 — 다시 꺼내 반복 청구할 수 없다.
  // 한 번 소모된 주머니는 소유 기록이 `consumed`가 되어 다음 저장부터는 직전 세이브에도 없다.
  let pouchGold = 0;
  for (const item of previousValid) {
    if (!(item?.kind === 'pouch' || item?.slot === 'pouch') || ids.has(item.id)) continue;
    const owner = owners.get(item.id);
    if (owner && owner.location !== 'inventory') continue;
    pouchGold += POUCH_MAX_GOLD;
  }
  return { pouchGold };
}

// load 한 번으로 409 ITEM_CONFLICT 교착에서 빠져나오도록, 다음 save의 reconcileItems가 거부할 조합만 골라 정리한다.
// 소유자가 다른 계정·다른 위치(창고/거래/소모)·다른 캐릭터 슬롯이면 제거하고, 소유자만 다르게 기록된 같은 아이템은 서버 사본으로 복원한다.
// **매핑만 빠진 내 아이템은 제거하지 않고 슬롯 매핑을 복구한다**(`repairs`) — 예전에는 부캐릭에서 'drop'이라
// 새로고침마다 가방이 비었다(2026-11-24).
const repairedSave = async (tx, row) => {
  const repairs = [];
  const save = row.save;
  if (!save || typeof save !== 'object' || !Array.isArray(save.bag) || !save.equipment || typeof save.equipment !== 'object') return { repairs };
  const slot = Number(row.slot ?? 1), account = String(row.id).toLowerCase();
  const equipment = Object.values(save.equipment).filter(Boolean);
  const ids = [...new Set([...save.bag, ...equipment].map(item => item?.id).filter(id => typeof id === 'string'))];
  if (!ids.length) return { repairs };
  const placeholders = ids.map(() => '?').join(',');
  const owners = new Map((await tx.execute({ sql: `SELECT * FROM djrpg_item_owners WHERE item_id IN (${placeholders})`, args: ids })).rows.map(owner => [owner.item_id, owner]));
  const slotsByItem = new Map((await tx.execute({ sql: `SELECT item_id,slot FROM djrpg_character_item_owners WHERE account_id=? AND item_id IN (${placeholders})`, args: [row.id, ...ids] })).rows.map(entry => [entry.item_id, Number(entry.slot)]));
  const seen = new Set();
  // 'keep' | 'drop' | { item } — 복원할 서버 사본
  const decide = item => {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) return 'drop';
    seen.add(item.id);
    const owner = owners.get(item.id);
    // 매핑 `0`은 창고·거래 이동 표시 — 누락과 함께 "미지정"으로 본다.
    const rawSlot = slotsByItem.get(item.id), mappedSlot = rawSlot === 0 ? undefined : rawSlot;
    if (mappedSlot !== undefined && mappedSlot !== slot) return 'drop';
    if (!owner) return 'keep';
    if (String(owner.account_id ?? '').toLowerCase() !== account || owner.location !== 'inventory') return 'drop';
    let known;
    try { known = JSON.parse(owner.item_json); } catch { return 'drop'; }
    if (!itemValid(known) || known.id !== item.id) return 'drop';
    // 이 캐릭터가 들고 있어야 하는데 슬롯 매핑만 빠진 아이템 — 지우지 않고 매핑을 복구한다.
    if (mappedSlot === undefined) repairs.push(item.id);
    return identity(known) === identity(item) ? 'keep' : { item: known };
  };
  let changed = false;
  const bag = [];
  for (const item of save.bag) {
    const decision = decide(item);
    if (decision === 'drop') { changed = true; continue; }
    if (decision !== 'keep') { changed = true; bag.push(decision.item); continue; }
    bag.push(item);
  }
  const equipmentSave = {};
  for (const [key, item] of Object.entries(save.equipment)) {
    if (!item) { equipmentSave[key] = item; continue; }
    const decision = decide(item);
    if (decision === 'drop') { changed = true; continue; }
    if (decision !== 'keep') { changed = true; equipmentSave[key] = decision.item; continue; }
    equipmentSave[key] = item;
  }
  return { save: changed ? { ...save, bag, equipment: equipmentSave } : undefined, repairs };
};

/**
 * 아이템 슬롯 매핑 복구 문장 — 같은 아이템이 예전 다른 계정·`0`으로 적혀 있어도 지금 캐릭터로 덮어쓴다.
 * (`djrpg_character_item_owners.item_id`가 기본키라 `INSERT OR IGNORE`로는 옛 행이 남는다.)
 */
const mappingRepair = (itemIds, accountId, slot) => itemIds.length ? [{
  sql: `INSERT INTO djrpg_character_item_owners(item_id,account_id,slot) VALUES ${itemIds.map(() => '(?,?,?)').join(',')}
    ON CONFLICT(item_id) DO UPDATE SET account_id=excluded.account_id, slot=excluded.slot`,
  args: itemIds.flatMap(itemId => [itemId, accountId, slot])
}] : [];

/**
 * 정리된 세이브는 캐릭터 저장소에도 반영하되, 진행이 아닌 복구이므로 revision·updated_at은 그대로 둔다.
 * 매핑만 빠진 아이템은 세이브를 건드리지 않고 `djrpg_character_item_owners`만 복구한다.
 * `load`·비밀번호 `login`·`selectCharacter`가 **모두 이 함수를 거친다** — 어느 입구로 들어와도 다음 저장이
 * `409 ITEM_CONFLICT`로 막히지 않는다(2026-11-24).
 */
export async function healStaleLoadItems(tx, row) {
  let healed;
  try { healed = await repairedSave(tx, row); } catch (error) { if (error instanceof ApiError) throw error; return row.save; }
  const statements = mappingRepair(healed.repairs, row.id, Number(row.slot ?? 1));
  if (healed.save) {
    const characterSave = { ...healed.save };
    delete characterSave.gold;
    statements.push({ sql: 'UPDATE djrpg_characters SET save_json=? WHERE account_id=? AND slot=? AND save_json=?', args: [JSON.stringify(characterSave), row.id, Number(row.slot ?? 1), row.character_json] });
  }
  if (statements.length) await tx.batch(statements);
  return healed.save ?? row.save;
}
