import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';

const { freshSave } = await import('../src/game/store.ts');
const { totalStats } = await import('../src/game/items.ts');
const { combatPower } = await import('../src/game/power.ts');
const { setPatchBuffClock, PATCH_BUFF_START } = await import('../src/game/patchBuff.ts');
const { rankingPower, characterPower } = await import('../server/character-power.mjs');

/**
 * 랭킹 값 = 화면 값 (2026-11-29).
 *
 * 전투력 식은 `src/game/power.ts` 한 곳이고, 랭킹은 서버가 **같은 두 함수**(`totalStats` → `combatPower`)로
 * 계산한다. 이 테스트는 그 패리티와, 랭킹이 **이벤트 버프(+30%)를 빼고** 계산한다는 계약을 고정한다.
 * 버프를 빼지 않으면 버프 기간에 오른 값이 표에 남아, 버프가 끝난 뒤에도 순위가 부풀어 보인다.
 */
const equipped = () => ({
  ...freshSave('male', 'warrior'),
  name: '가람',
  level: 12,
  equipment: {
    weapon: { id: 'parity-weapon', name: '낡은 두손검', slot: 'weapon', rarity: 'common', stats: { attack: 12 }, plus: 0 },
    helmet: { id: 'parity-helmet', name: '가죽 투구', slot: 'helmet', rarity: 'common', stats: { defense: 5, health: 20 }, plus: 0 }
  }
});

test('서버 랭킹 전투력은 클라이언트 HUD 식(combatPower(totalStats(save, 0)))과 같다', async () => {
  for (const save of [freshSave(), equipped(), { ...equipped(), job: 'archer', level: 30 }, { ...equipped(), job: 'mage', statBooks: { attack: 20, defense: 10, health: 5 } }]) {
    assert.equal(await rankingPower(save), combatPower(totalStats(save, 0)), '랭킹과 화면이 다른 식을 쓰면 안 된다');
  }
});

test('이벤트 버프 구간에는 화면 값(HUD)이 커지지만 랭킹 값은 그대로다', async () => {
  const save = equipped();
  const normal = combatPower(totalStats(save, 0));
  setPatchBuffClock(() => PATCH_BUFF_START + 60 * 60 * 1000 - 1);
  try {
    const buffed = combatPower(totalStats(save));
    assert.ok(buffed > normal, '버프 기간에는 HUD 값이 +30% 커진다');
    assert.equal(await characterPower(save), buffed, '`characterPower`(캐릭터 카드)는 화면과 같은 값');
    assert.equal(await rankingPower(save), normal, '랭킹은 버프를 빼고 계산한다');
  } finally {
    setPatchBuffClock(undefined);
  }
  assert.equal(await rankingPower(save), normal);
});
