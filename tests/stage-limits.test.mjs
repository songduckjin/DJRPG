import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
import { DUNGEON_MAX_FLOOR } from '../server/dungeon-schema.mjs';
import { DEFENSE_MAX_STAGE } from '../server/defense-schema.mjs';

const store = await import('../src/game/store.ts');

test('던전과 방어전의 클라이언트 상한이 서버 기록 상한과 일치한다', () => {
  assert.equal(store.DUNGEON_MAX_FLOOR, DUNGEON_MAX_FLOOR);
  assert.equal(store.DEFENSE_MAX_STAGE, DEFENSE_MAX_STAGE);
});
