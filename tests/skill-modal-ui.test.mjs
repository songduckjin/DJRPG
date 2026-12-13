import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
import { modalStyles } from './helpers/modal-styles.mjs';
import { element, query, walk, byClass, one, textOf, withClasses } from './helpers/dom.mjs';
const { freshSave } = await import('../src/game/store.ts');
const { skillOrderFor, passiveOrderFor, skills, passives } = await import('../src/game/skills.ts');
const { skillTreeFor, skillValueRows, TIER_GATE, tierCountFor, tierGate } = await import('../src/game/skillTree.ts');
const { spLedger } = await import('../src/game/skillPoints.ts');
const { renderSkills } = await import('../src/ui/modals/skillModal.ts');
const { resolveSkillSelection } = await import('../src/ui/skillTreeView.ts');
const { resetModalDefaults } = await import('../src/ui/modalDefaults.ts');

/**
 * 4단계 스킬 트리 창(2026-11-22 스펙, 파트 A).
 *
 * 화면은 ① `.skill-top-bar`(`SP N`·`초기화 (무료)`) ② `.skill-tree`(티어 4줄) ③ `.skill-detail`
 * (고른 스킬의 선행 조건·현재/다음 수치·장착·`SP 1 투자`) 순서이고, 스크롤은 트리만 갖는다.
 */

function uiFixture(job = 'warrior', level = 10) {
  const save = freshSave('male', job);
  save.level = level;
  save.learned = []; save.passives = []; save.skillLevels = {}; save.skillPoints = 0;
  const messages = [], renders = [];
  let dialog = element('div');
  const ui = {
    world: { save, paused: false, player: { hp: 100 }, onChange() { ui.changes++; } },
    market: { busy: false, sync: { locked: false } },
    changes: 0, messages, renders, skillScroll: 0,
    message(text) { messages.push(text); },
    chooseSkill(id) { ui.chosen = id; },
    renderModal() { renders.push(ui.skillSelected); dialog = element('div'); renderSkills.call(ui, dialog); return dialog; },
    get dialog() { return dialog; },
    render() { dialog = element('div'); renderSkills.call(ui, dialog); return dialog; }
  };
  return ui;
}
/** 습득 상태를 직접 만들어 둔다(스킬북 시절 세이브처럼) — 화면 규칙만 보기 위한 준비. */
function learn(save, id, level = 1) {
  if ((passives[id])) save.passives.push(id); else save.learned.push(id);
  save.skillLevels[id] = level;
}

// ── ① 창 구조 ────────────────────────────────────────────────────────────────
test('창은 상단 바 → 트리 → 상세 패널 세 칸이고, 스크롤은 트리만 갖는다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture(), dialog = ui.render();
    assert.deepEqual(dialog.children.map(child => child.className.split(' ')[0]), ['skill-top-bar', 'skill-tree', 'skill-detail']);
    const [bar, tree, detail] = dialog.children;
    assert.equal(query(tree, '.skill-detail'), undefined, '상세 패널은 트리 안에 없다');
    assert(!walk(tree).includes(detail), '상세 패널은 스크롤 밖');
    assert.equal(typeof tree.onscroll, 'function', '트리만 스크롤을 기억한다');
    assert.equal(textOf(bar, 'skill-sp-label').join(''), 'SP');
    assert.equal(one(bar, 'skill-sp-value').textContent, String(spLedger(ui.world.save).available));
    assert.equal(one(bar, 'skill-reset').textContent, '초기화 (무료)', '테스트 서버 기간은 무료');
  } finally { delete globalThis.document; }
});

test('트리를 끝까지 내린 뒤 노드를 골라도 스크롤 위치가 위로 튀지 않는다', () => {
  // 실제 브라우저는 연결되지 않은 스크롤 상자의 scrollTop을 0으로 제한한다.
  globalThis.document = { createElement: tag => {
    const node = element(tag);
    let top = 0;
    Object.defineProperty(node, 'scrollTop', {
      get() { return top; },
      set(value) { top = node.className === 'skill-tree' && !node.parentNode ? 0 : value; }
    });
    return node;
  } };
  try {
    const ui = uiFixture();
    ui.skillScroll = 220;
    const tree = ui.render().children[1];
    assert.equal(tree.scrollTop, 220, '붙인 뒤 이전 스크롤 위치를 복원한다');
    tree.scrollTop = 280; tree.onscroll();
    const last = byClass(tree, 'skill-node').at(-1);
    last.onclick();
    assert.equal(ui.dialog.children[1].scrollTop, 280, '노드 선택 후에도 보던 위치를 유지한다');
  } finally { delete globalThis.document; }
});

test('트리는 직업별 줄(전사 4·궁수·마법사 3)과 노드를 그리고, 연결선은 뒤에 깔린다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    for (const job of ['warrior', 'archer', 'mage']) {
      const ui = uiFixture(job), tree = ui.render().children[1];
      const tiers = byClass(tree, 'skill-tier');
      // 줄 수는 직업마다 다르다 — 전사 4줄(액티브 7), 궁수·마법사 3줄(액티브 6).
      const rows = tierCountFor(job);
      assert.equal(tiers.length, rows, `${job}: ${rows}줄`);
      assert.deepEqual(tiers.map(tier => tier.dataset.tier), Array.from({ length: rows }, (_, index) => String(index + 1)));
      assert.deepEqual(tiers.map(tier => byClass(tier, 'skill-node').length), job === 'warrior' ? [3, 3, 3, 1] : [3, 3, 3]);
      assert.equal(byClass(tree, 'skill-node').length, skillTreeFor(job).length);
      assert.deepEqual(textOf(tree, 'skill-tier-name'), Array.from({ length: rows }, (_, index) => `TIER ${index + 1}`));
      assert.deepEqual(textOf(tree, 'skill-tier-count'), job === 'warrior' ? ['0/3', '0/3', '0/3', '0/1'] : ['0/3', '0/3', '0/3'], '아직 아무것도 습득하지 않았다');
      const edgeBox = one(tree, 'skill-tree-edges');
      assert(edgeBox, '연결선 상자');
      assert.equal(edgeBox.attrs['aria-hidden'], 'true');
      assert.match(edgeBox.innerHTML, /<svg viewBox="0 0 100 100"/);
      assert.equal((edgeBox.innerHTML.match(/class="skill-edge/g) ?? []).length, skillTreeFor(job).length - 3, '줄마다 위 줄과 잇는 선 하나(첫 줄 제외)');
      // 노드 순서는 티어·자리 순서(스킬 트리의 배치 그대로).
      assert.deepEqual(byClass(tree, 'skill-node').map(node => node.dataset.skill), skillTreeFor(job).map(node => node.id));
    }
  } finally { delete globalThis.document; }
});

test('각 티어가 바로 위 스킬 레벨과 누적 투자 SP 조건을 보여 준다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    for (const job of ['warrior', 'archer', 'mage']) {
      const ui = uiFixture(job);
      const tiers = byClass(ui.render().children[1], 'skill-tier');
      assert.equal(one(tiers[0], 'skill-tier-gate'), undefined);
      for (let tier = 2; tier <= tiers.length; tier++) {
        const row = tiers[tier - 1];
        assert.equal(one(row, 'skill-tier-gate').textContent, `윗줄 스킬 Lv.${tierGate(tier).prerequisiteLevel}`);
        assert.equal(one(row, 'skill-tier-sp').textContent, `투자 0/${tierGate(tier).minInvestedSp} SP`);
        assert.match(one(row, 'skill-tier-label').title, /각 스킬을 누르면 정확한 선행 스킬/);
      }
    }
  } finally { delete globalThis.document; }
});

// ── ② 노드 상태 ──────────────────────────────────────────────────────────────
test('노드는 잠김·습득·장착·최대를 클래스와 `N/10` 배지로 보여 준다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 12), save = ui.world.save;
    learn(save, 'slash2', 3); learn(save, 'mastery', 10); save.quickSlots = ['slash2', null, null];
    const tree = ui.render().children[1];
    const node = id => byClass(tree, 'skill-node').find(item => item.dataset.skill === id);

    assert(node('slash2').classList.contains('is-learned'));
    assert(node('slash2').classList.contains('is-equipped'), '장착 중 표시');
    assert.equal(one(node('slash2'), 'skill-node-level').textContent, '3/10');
    assert.equal(one(node('slash2'), 'skill-node-equipped').textContent, '장착');

    assert(node('mastery').classList.contains('is-maxed'), 'Lv.10은 최대');
    assert.equal(one(node('mastery'), 'skill-node-level').textContent, '10/10');

    assert(node('slam').classList.contains('is-open'), '습득만 안 한 1티어는 열려 있다');
    assert.equal(one(node('slam'), 'skill-node-lock'), undefined, '열린 노드에는 자물쇠가 없다');
    assert(node('hell').classList.contains('is-locked'), '선행·SP가 모자란 3티어');
    assert.equal(one(node('hell'), 'skill-node-lock').textContent, '🔒');
    assert.equal(one(node('hell'), 'skill-node-level').textContent, '0/10');
    assert.equal(node('hell').attrs['aria-label'].includes('잠김'), true);

    for (const id of skillTreeFor('warrior').filter(item => item.ultimate)) {
      assert(node(id.id).classList.contains('is-ultimate'), `${id.id} 궁극`);
    }
  } finally { delete globalThis.document; }
});

// ── ③ 상세 패널 ──────────────────────────────────────────────────────────────
test('상세 패널은 아이콘·이름·`Lv.N/10`·설명·선행 조건·현재/다음 수치를 보여 준다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 14), save = ui.world.save;
    learn(save, 'slash2', 2); learn(save, 'warcry', 1);
    ui.skillSelected = 'warcry';
    const detail = ui.render().children[2];
    assert.equal(detail.dataset.skill, 'warcry');
    assert.equal(one(detail, 'skill-detail-name').textContent, '블러드 레이지');
    assert.equal(one(detail, 'skill-detail-sub').textContent, 'Lv.1 / 10');
    assert.equal(one(detail, 'skill-detail-desc').textContent, skills.warcry.description, '설명은 `skills.ts` 그대로');
    // 선행 조건: 같은 줄기 1티어(Lv.1) + 누적 투자 SP 3.
    const rows = byClass(detail, 'skill-req-row');
    assert.equal(rows.length, 2, '스킬 선행 1줄 + 누적 SP 1줄');
    assert.equal(one(rows[0], 'skill-req-name').textContent, '이단참');
    assert.equal(one(rows[0], 'skill-req-value').textContent, '1/1');
    assert.equal(one(rows[0], 'skill-req-check').textContent, '✓');
    assert.equal(one(rows[1], 'skill-req-name').textContent, '누적 투자 SP');
    assert.equal(one(rows[1], 'skill-req-value').textContent, `3/${TIER_GATE[2].minInvestedSp}`);
    // 현재/다음 — 같은 함수가 두 열을 채운다.
    assert.deepEqual(textOf(withClasses(detail, 'skill-compare', 'is-current'), 'skill-compare-value'), skillValueRows('warcry', 1).map(row => row.value));
    assert.deepEqual(textOf(withClasses(detail, 'skill-compare', 'is-next'), 'skill-compare-value'), skillValueRows('warcry', 2).map(row => row.value));
    assert.notDeepEqual(skillValueRows('warcry', 1), skillValueRows('warcry', 2), '다음 레벨 수치는 달라진다');
    assert.deepEqual(textOf(detail, 'skill-compare-title'), ['현재', '다음 레벨']);
    // 버튼 두 개 — 장착과 `SP 1 투자`.
    assert.deepEqual(textOf(detail, 'skill-detail-equip'), ['장착']);
    assert.deepEqual(textOf(detail, 'skill-detail-invest'), ['SP 1 투자']);
  } finally { delete globalThis.document; }
});

test('미습득 스킬의 현재 칸은 `미습득`, 잠긴 스킬은 투자 버튼이 잠기고 이유를 단다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 10);
    ui.skillSelected = 'hell';
    const detail = ui.render().children[2];
    assert.deepEqual(textOf(withClasses(detail, 'skill-compare', 'is-current'), 'skill-compare-empty'), ['미습득']);
    assert.equal(textOf(withClasses(detail, 'skill-compare', 'is-current'), 'skill-compare-value').length, 0, '현재 수치는 없다');
    assert.equal(one(detail, 'skill-detail-sub').textContent, '미습득 / 10');
    const invest = one(detail, 'skill-detail-invest');
    assert.equal(invest.disabled, true);
    assert.equal(invest.attrs['aria-disabled'], 'true');
    assert.match(invest.title, /선행 스킬|누적 투자 SP/);
    assert.equal(one(detail, 'skill-detail-equip').disabled, true, '미습득은 장착할 수 없다');
  } finally { delete globalThis.document; }
});

test('패시브는 장착 버튼이 없고 영구 적용 수치를 보여 준다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 10), save = ui.world.save;
    learn(save, 'mastery', 3);
    ui.skillSelected = 'mastery';
    const detail = ui.render().children[2];
    assert.equal(one(detail, 'skill-detail-equip'), undefined, '패시브에는 장착이 없다');
    assert.deepEqual(textOf(detail, 'skill-compare-value'), ['+19%', '+21%']);
    assert.equal(one(detail, 'skill-detail-desc').textContent, passives.mastery.description);
    assert.deepEqual(textOf(detail, 'skill-detail-tag'), ['패시브']);
  } finally { delete globalThis.document; }
});

// ── ④ 동작 ───────────────────────────────────────────────────────────────────
test('`SP 1 투자`는 랭크를 올리고 저장·HUD를 부른다(패시브면 최대 체력도 함께)', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 10), save = ui.world.save;
    learn(save, 'slash2', 1); save.health = 100; ui.world.player.hp = 100;
    ui.skillSelected = 'slash2';
    let detail = ui.render().children[2];
    assert.equal(one(detail, 'skill-detail-invest').disabled, false);
    one(detail, 'skill-detail-invest').onclick();
    assert.equal(save.skillLevels.slash2, 2);
    assert.equal(ui.changes, 1, 'world.onChange로 저장·HUD 갱신');
    assert.match(ui.messages.at(-1), /이단참 Lv\.2 — SP 1 투자/);
    assert.equal(save.skillPoints, spLedger(save).available);

    // 강인한 육체를 습득하면 최대 체력이 오르고 지금 체력도 같이 오른다.
    save.level = 20; // 58pt — 2티어 게이트를 열고 패시브까지 간다.
    learn(save, 'slam', 1); learn(save, 'mastery', 1);
    const before = ui.world.player.hp;
    ui.skillSelected = 'body';
    detail = ui.render().children[2];
    one(detail, 'skill-detail-invest').onclick();
    assert(save.passives.includes('body'));
    assert(ui.world.player.hp > before, '최대 체력 증가분이 지금 체력에도 붙는다');
    assert.equal(save.health, ui.world.player.hp);
  } finally { delete globalThis.document; }
});

test('동기화 중에는 투자하지 않고 안내만 한다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 10), save = ui.world.save;
    learn(save, 'slash2', 1);
    ui.world.paused = true;
    ui.skillSelected = 'slash2';
    one(ui.render().children[2], 'skill-detail-invest').onclick();
    assert.equal(save.skillLevels.slash2, 1);
    assert.equal(ui.changes, 0);
    assert.match(ui.messages.at(-1), /동기화 중에는 스킬에 투자할 수 없습니다/);
  } finally { delete globalThis.document; }
});

test('장착 버튼은 스킬 고르기로 넘기고, 장착 중이면 그 자리에서 해제한다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 10), save = ui.world.save;
    learn(save, 'slash2', 1); learn(save, 'slam', 1);
    ui.skillSelected = 'slam';
    let detail = ui.render().children[2];
    assert.equal(one(detail, 'skill-detail-equip').textContent, '장착');
    one(detail, 'skill-detail-equip').onclick();
    assert.equal(ui.chosen, 'slam', '장착은 기존 스킬 고르기 흐름으로 넘긴다');

    save.quickSlots = ['slam', null, null];
    detail = ui.render().children[2];
    assert.equal(one(detail, 'skill-detail-equip').textContent, '장착 해제');
    assert.deepEqual(textOf(detail, 'skill-detail-tag'), ['장착중']);
    one(detail, 'skill-detail-equip').onclick();
    assert.deepEqual(save.quickSlots, [null, null, null]);
    assert.equal(ui.changes, 1);
    assert.match(ui.messages.at(-1), /1번 스킬 원에서 해제/);
  } finally { delete globalThis.document; }
});

test('초기화 버튼은 무료이고, 투자한 SP를 전부 돌려준 뒤 다시 그린다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 20), save = ui.world.save;
    for (const id of ['slash2', 'slam', 'mastery', 'warcry']) learn(save, id, 1);
    save.quickSlots = ['warcry', 'slam', null];
    const before = spLedger(save).available;
    const button = one(ui.render().children[0], 'skill-reset');
    assert.equal(button.disabled, false);
    button.onclick();
    assert.deepEqual(save.learned, ['slash2'], '첫 스킬 1랭크만 남는다');
    assert.deepEqual(save.passives, []);
    assert.deepEqual(save.quickSlots, [null, null, null]);
    assert(spLedger(save).available > before);
    assert.equal(ui.changes, 1);
    assert.match(ui.messages.at(-1), /스킬을 초기화했습니다 — SP \d+pt를 돌려받았습니다/);
  } finally { delete globalThis.document; }
});

test('되돌릴 것이 없으면(첫 스킬 1랭크뿐) 초기화 버튼이 잠긴다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 1);
    learn(ui.world.save, 'slash2', 1);
    const button = one(ui.render().children[0], 'skill-reset');
    assert.equal(button.disabled, true);
    assert.match(button.title, /초기화할 스킬이 없습니다/);
  } finally { delete globalThis.document; }
});

// ── ④-b 머리글 `⚡ 추천 장착` (스킬 추천 자동 장착 A안) ───────────────────────
/** 창틀(`modalChrome`)이 만드는 껍데기와 같은 모양 — 머리글 제목 + `×` 닫기. */
function shellDialog() {
  const dialog = element('div');
  const header = element('header');
  const title = element('h2'); title.textContent = '스킬 트리';
  const close = element('button'); close.className = 'modal-close'; close.textContent = '×';
  header.append(title, close);
  dialog.append(header);
  return { dialog, header, close };
}

test('머리글 오른쪽(× 왼쪽)에 `⚡ 추천 장착` 버튼이 붙는다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 20), { dialog, header, close } = shellDialog();
    renderSkills.call(ui, dialog);
    const button = one(header, 'skill-suggest-btn');
    assert(button, '머리글에 추천 장착 버튼');
    assert.equal(walk(button).find(node => node.tag === 'i').textContent, '⚡');
    assert.equal(walk(button).find(node => node.tag === 'span').textContent, '추천 장착');
    assert.equal(button.attrs['aria-label'], '추천 조합 자동 장착');
    assert.deepEqual(header.children.map(child => child.className.split(' ')[0]), ['', 'skill-suggest-btn', 'modal-close'], '제목 → 버튼 → × 순서');
    assert.equal(header.children.at(-1), close);
    // 창 내용(세 칸)은 그대로 붙는다 — 버튼이 칸을 밀어내지 않는다.
    assert.deepEqual(dialog.children.slice(1).map(child => child.className.split(' ')[0]), ['skill-top-bar', 'skill-tree', 'skill-detail']);
  } finally { delete globalThis.document; }
});

test('`⚡ 추천 장착`은 창을 닫지 않고 장착·저장·트리 갱신·토스트까지 한 번에 한다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const ui = uiFixture('warrior', 20), save = ui.world.save;
    for (const id of ['slash2', 'slam', 'warcry', 'destroy', 'hell']) learn(save, id, 1);
    save.quickSlots = ['slash2', 'slam', 'destroy'];
    const { dialog, header } = shellDialog();
    renderSkills.call(ui, dialog);
    one(header, 'skill-suggest-btn').onclick();
    // 추천은 [버프(블러드 레이지) + 초당 피해 상위(이단참·와일드 스탬프)]이고, 이미 꽂힌 추천은 그 원에 남는다.
    assert.deepEqual(save.quickSlots, ['slash2', 'slam', 'warcry'], '이미 꽂힌 추천 스킬(이단참·스탬프)은 그 원 그대로');
    assert.equal(ui.changes, 1, 'world.onChange로 저장·HUD·창 갱신');
    assert.equal(ui.messages.at(-1), '추천 조합 3개 장착 완료 · 3번 원 → 블러드 레이지');
  } finally { delete globalThis.document; }
});

test('습득한 스킬이 없거나 동기화 중이면 세이브를 건드리지 않고 안내만 한다', () => {
  globalThis.document = { createElement: tag => element(tag) };
  try {
    const empty = uiFixture('warrior', 20);
    let shell = shellDialog();
    renderSkills.call(empty, shell.dialog);
    one(shell.header, 'skill-suggest-btn').onclick();
    assert.deepEqual(empty.world.save.quickSlots, [null, null, null]);
    assert.equal(empty.changes, 0, '바뀐 것이 없으면 저장하지 않는다');
    assert.match(empty.messages.at(-1), /습득한 액티브 스킬이 없습니다/);

    const locked = uiFixture('warrior', 20), save = locked.world.save;
    for (const id of ['warcry', 'slam', 'slash2']) learn(save, id, 1);
    locked.market.sync.locked = true;
    shell = shellDialog();
    renderSkills.call(locked, shell.dialog);
    one(shell.header, 'skill-suggest-btn').onclick();
    assert.deepEqual(save.quickSlots, [null, null, null], '동기화 중에는 장착하지 않는다');
    assert.equal(locked.changes, 0);
    assert.match(locked.messages.at(-1), /동기화 중에는 스킬을 장착할 수 없습니다/);
  } finally { delete globalThis.document; }
});

// ── ⑤ 선택·보기 상태 ─────────────────────────────────────────────────────────
test('창을 열면 장착 중인 스킬 → 습득한 스킬 → 첫 노드 순으로 고른다', () => {
  const save = freshSave('male', 'warrior');
  save.learned = []; save.passives = []; save.skillLevels = {}; save.quickSlots = [null, null, null];
  assert.equal(resolveSkillSelection(save, 'warrior'), skillOrderFor('warrior')[0], '아무것도 없으면 첫 노드');
  save.learned = ['destroy', 'hell'];
  assert.equal(resolveSkillSelection(save, 'warrior'), 'destroy', '습득한 첫 스킬');
  save.quickSlots = [null, 'hell', null];
  assert.equal(resolveSkillSelection(save, 'warrior'), 'hell', '장착 중인 스킬 우선');
  assert.equal(resolveSkillSelection(save, 'warrior', 'destroy'), 'destroy', '고른 노드는 그대로');
  assert.equal(resolveSkillSelection(save, 'warrior', 'multiShot'), 'hell', '다른 직업 스킬이면 다시 고른다');
});

test('창을 닫으면 고른 스킬·스크롤 자리가 보기 상태로 돌아간다', () => {
  const ui = { skillSelected: 'body', skillScroll: 120, codexSelected: 'x', modal: { querySelector: () => null, querySelectorAll: () => [] } };
  resetModalDefaults(ui);
  assert.equal(ui.skillSelected, undefined);
  assert.equal(ui.skillScroll, 0);
  assert.equal(ui.codexSelected, undefined);
});

// ── ⑥ CSS 계약 ──────────────────────────────────────────────────────────────
test('CSS는 3단 창틀·트리 스크롤·잠금/선택/궁극 노드·고정 상세 패널을 정의한다', () => {
  const css = modalStyles();
  const rule = selector => { const index = css.indexOf(`${selector} {`); assert.notEqual(index, -1, `${selector} 규칙이 없다`); return css.slice(index, css.indexOf('}', index) + 1); };
  const dialog = rule('.modal-dialog.skills-modal');
  assert.match(dialog, /display: flex/);
  assert.match(dialog, /flex-direction: column/);
  assert.match(dialog, /overflow: hidden/, '창 자체는 스크롤하지 않는다');
  const tree = rule('.skill-tree');
  assert.match(tree, /overflow-y: auto/, '트리만 스크롤');
  assert.match(tree, /flex: 1 1 auto/);
  const detail = rule('.skill-detail');
  assert.match(detail, /flex: 0 0 auto/, '상세 패널은 줄어들지 않는 고정 줄');
  assert.match(rule('.skill-tree-edges'), /position: absolute/);
  assert.match(rule('.skill-tier-nodes'), /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/, '티어 3열');
  assert.match(rule('.skill-tier[data-count="2"] .skill-tier-nodes'), /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/, '노드가 둘인 줄은 2열');
  assert.match(rule('.skill-tier[data-count="1"] .skill-tier-nodes'), /grid-template-columns: minmax\(0, 1fr\)/, '노드가 하나인 줄은 가운데 한 칸');
  for (const token of ['.skill-sp {', '.skill-reset {', '.skill-node {', '.skill-node.is-locked .skill-node-frame', '.skill-node.is-selected .skill-node-frame', '.skill-node.is-ultimate .skill-node-frame',
    '.skill-detail-compare {', '.skill-detail-actions {', '.skill-detail-invest {', '.skill-req-row {', '.skill-edge {', '.skill-edge.is-open {']) {
    assert(css.includes(token), `${token} 규칙이 없다`);
  }
  const suggest = rule('.skill-suggest-btn');
  assert.match(suggest, /margin-left: auto/, '머리글 오른쪽으로 밀어 × 왼쪽에 붙인다');
  assert.match(suggest, /border-radius: 999px/, '금빛 알약');
  assert.match(suggest, /linear-gradient\(#f2cd86, #b8842f\)/, '시안의 금빛 그라데이션');
  assert.match(css, /@media \(max-width: 430px\)/, '폰 폭 대응');
  assert.match(css, /\.skill-node-frame \{ width: 48px; height: 48px; \}/, '폰 폭에서 노드를 줄여 네 티어가 들어오게 한다');
});
