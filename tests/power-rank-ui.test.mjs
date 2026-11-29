import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
import { element, byClass, one, walk } from './helpers/dom.mjs';

const { freshSave } = await import('../src/game/store.ts');
const { renderPowerRank } = await import('../src/ui/modals/powerRankModal.ts');
const { powerRankLiveFor } = await import('../src/game/powerRankLive.ts');

/**
 * 전투력 랭킹 창의 그리기 규칙 (2026-11-29).
 *
 * 서버 계약은 `power-rank*.test.mjs`가 고정하고, 이 파일은 **화면**만 본다: 10줄 고정·빈 줄·상위 3 배지·
 * 《내 순위》 고정 바·게스트/기록 없음/실패 안내, 그리고 창을 열 때 ① 먼저 저장을 보내고 ② 그다음 조회하며
 * ③ 10초 캐시 안에서는 다시 부르지 않는다는 순서.
 */
const node = (tag = 'div') => {
  const created = element(tag);
  created.isConnected = true;
  created.replaceChildren = (...kids) => { created.children = []; for (const kid of kids) created.appendChild(kid); };
  return created;
};
const withDocument = run => {
  const previous = globalThis.document;
  globalThis.document = { createElement: tag => node(tag) };
  try { return run(); } finally { globalThis.document = previous; }
};
const liveFor = (ui, data) => {
  const live = powerRankLiveFor(ui);
  if (data) { live.data = data; live.loadedAt = Date.now(); }
  return live;
};
const uiStub = (overrides = {}) => ({
  market: { sync: { session: { guest: false }, flushIfDirty: () => Promise.resolve(false) } },
  world: { save: freshSave() },
  ...overrides
});
const record = (rank, name, job, level, power, mine = false) => ({ rank, name, job, level, power, reachedAt: rank, mine });
const draw = (ui) => { const dialog = node('div'); renderPowerRank(ui, dialog); return dialog.children[0]; };

test('표는 10줄 고정 — 빈 줄은 `기록 없음`, 1~3위만 금·은·동 배지', () => withDocument(() => {
  const ui = uiStub();
  liveFor(ui, {
    standing: { top: [record(1, '지존전사94', 'warrior', 30, 2612), record(2, '검은달빛', 'mage', 30, 2548), record(3, '아르케온의잔재', 'archer', 29, 2471), record(4, '정심', 'warrior', 27, 2104, true)], mine: record(4, '정심', 'warrior', 27, 2104, true), total: 152 },
    guest: false, recorded: 2104, now: Date.now()
  });
  const section = draw(ui);
  const rows = byClass(section, 'power-rank-row');
  assert.equal(rows.length, 10, '빈 줄까지 10줄을 그린다');
  assert.equal(rows.filter(row => row.classList.contains('is-empty')).length, 6);
  assert.equal(rows[0].children[1].textContent, '지존전사94');
  assert.equal(rows[0].children[2].textContent, '전사 Lv.30');
  assert.equal(rows[0].children[3].textContent, '2,612', '전투력은 천 단위 구분');
  assert.equal(rows[0].children[0].dataset.medal, '1');
  assert.equal(rows[1].children[0].dataset.medal, '2');
  assert.equal(rows[2].children[0].dataset.medal, '3');
  assert.equal(rows[3].children[0].dataset.medal, undefined, '4위부터는 배지 없이 숫자만');
  assert.equal(rows[4].children[1].textContent, '기록 없음');
  assert.match(rows[0].attrs['aria-label'], /^1위 지존전사94, 전사 30레벨, 전투력 2,612$/);
  const mineRow = byClass(section, 'power-rank-row').find(row => row.classList.contains('is-mine'));
  assert.ok(mineRow, '내 행은 강조한다');
  assert.equal(mineRow.children[1].textContent, '정심');
  assert.match(one(section, 'power-rank-meta').children[0].textContent, /참가자 152명/);
  assert.match(one(section, 'power-rank-note').textContent, /같은 전투력은 먼저 도달한 모험가 순/);
}));

test('《내 순위》 고정 바 — 내 기록이 있으면 순위·이름·전투력을, 없으면 지금 전투력을 보여 준다', () => withDocument(() => {
  const withMine = uiStub();
  liveFor(withMine, { standing: { top: [record(1, '일등', 'warrior', 30, 3000)], mine: { ...record(128, '정심', 'warrior', 27, 1842), rank: 128, mine: true }, total: 152 }, guest: false, recorded: 1842, now: Date.now() });
  const bar = one(draw(withMine), 'power-own-place');
  assert.equal(bar.textContent, '128위');
  assert.match(one(draw(withMine), 'power-own-name').textContent, /정심 · 전사 Lv\.27/);

  const noRecord = uiStub();
  liveFor(noRecord, { standing: { top: [], mine: undefined, total: 0 }, guest: false, recorded: 0, now: Date.now() });
  const section = draw(noRecord);
  assert.equal(one(section, 'power-own-place').textContent, '기록 없음');
  assert.match(one(section, 'power-own-name').textContent, /아직 서버에 기록되지 않았습니다 · 내 전투력 [\d,]+/);

  // 참가자가 3명 미만이면 마지막 안내줄이 첫 기록을 권한다.
  const few = uiStub();
  liveFor(few, { standing: { top: [record(1, '혼자', 'archer', 12, 900)], mine: undefined, total: 1 }, guest: false, recorded: 0, now: Date.now() });
  assert.match(one(draw(few), 'power-rank-note').textContent, /아직 참가자가 적습니다/);
}));

test('게스트는 표를 보되 고정 바에 기록 불가를 알리고, 실패는 마지막 순위를 남긴다', () => withDocument(() => {
  const guest = uiStub({ market: { sync: { session: { guest: true }, flushIfDirty: () => Promise.resolve(false) } } });
  liveFor(guest, { standing: { top: [record(1, '일등', 'warrior', 30, 3000)], mine: undefined, total: 1 }, guest: true, recorded: 0, now: Date.now() });
  const guestBar = draw(guest);
  assert.match(one(guestBar, 'power-own-guest').textContent, /게스트는 순위에 기록되지 않습니다/);

  const failed = uiStub();
  const live = liveFor(failed, { standing: { top: [record(1, '일등', 'warrior', 30, 3000)], mine: undefined, total: 1 }, guest: false, recorded: 0, now: Date.now() });
  live.error = '순위 서버에 연결하지 못했습니다.';
  assert.match(one(draw(failed), 'power-rank-note').textContent, /순위 서버에 연결하지 못했습니다\. 마지막으로 받은 순위입니다\./);
  assert.equal(byClass(draw(failed), 'power-rank-row')[0].children[1].textContent, '일등', '표는 마지막 값을 유지한다');
}));

test('창을 열면 저장을 먼저 보내고 조회하며, 10초 안에는 다시 부르지 않는다', async () => {
  const restore = globalThis.document;
  globalThis.document = { createElement: tag => node(tag) };
  const calls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ standing: { top: [record(1, '일등', 'warrior', 30, 3000)], mine: undefined, total: 1 }, guest: false, recorded: 0, now: Date.parse('2026-11-29T09:31:00Z') }) };
  };
  const order = [];
  try {
    const ui = uiStub({ market: { sync: { session: { guest: false }, flushIfDirty: () => { order.push('flush'); return Promise.resolve(true); } } } });
    const first = node('div');
    renderPowerRank(ui, first);
    for (let index = 0; index < 5 && !calls.length; index++) await new Promise(resolve => setTimeout(resolve, 0));
    order.push('fetch');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(calls[0].body, { action: 'list' });
    assert.deepEqual(order, ['flush', 'fetch'], '저장(flush) → 조회 순서');
    assert.equal(byClass(first.children[0], 'power-rank-row')[0].children[1].textContent, '일등', '값이 도착하면 표를 다시 그린다');
    assert.match(one(first.children[0], 'power-rank-meta').children[1].textContent, /집계$/);

    // 캐시(10초) 안 — 새로 그려도 요청이 늘지 않는다.
    const second = node('div');
    renderPowerRank(ui, second);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(calls.length, 1, '10초 캐시 안에서는 다시 부르지 않는다');
    assert.equal(byClass(second.children[0], 'power-rank-row')[0].children[1].textContent, '일등');
  } finally {
    globalThis.fetch = previousFetch;
    globalThis.document = restore;
  }
});
