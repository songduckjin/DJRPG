import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './ts-loader.mjs';
import { element, one } from './helpers/dom.mjs';

// 오른쪽 레일 A안 + 던전 UI 전체 개선 (2026-11-29, 대장님·송정심 님 측 최종 확정).
// 설계안: `downloads/djrpg_ui_20261129/proposal.md` — ① 레일 4개 + 더보기 서랍 ② 전투력 랭킹 자리
// ③ 끝없는 던전 로비 스크롤·푸터 고정 ④ 방어전 로비 규칙 접기 ⑤ 던전 허브 카드 ⑥ 전장 HUD v2(공통 `fieldHud`).
const { railEntries, railDrawerEntries, railMarkup } = await import('../src/ui/interface.ts');
const { toggleRailDrawer, closeRailDrawer, refreshRailDot, railDrawerOpen } = await import('../src/ui/railMenu.ts');
const { FieldHud, fieldHudMarkup } = await import('../src/ui/fieldHud.ts');
const { MODALS } = await import('../src/ui/modalRegistry.ts');
const { skills } = await import('../src/game/skills.ts');
const { powerRankLiveFor } = await import('../src/game/powerRankLive.ts');

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const hudStyles = read('src/styles/hud.css');
const dungeonStyles = read('src/styles/dungeon.css');
const defenseStyles = read('src/styles/defense.css');
const interfaceSource = read('src/ui/interface.ts');
const controlsSource = read('src/ui/interfaceControls.ts');
const utilitySource = read('src/ui/modals/utilityModal.ts');
const noticeBadgeSource = read('src/ui/noticeRailBadge.ts');
const dungeonFieldSource = read('src/ui/dungeonField.ts');
const defenseFieldSource = read('src/ui/defenseField.ts');
const defenseLobbySource = read('src/ui/modals/defenseLobby.ts');
const dungeonModalSource = read('src/ui/modals/dungeonModal.ts');

/** `fieldHud`가 찾는 선택자만 돌려주는 최소 HUD 루트. */
function hudStub() {
  const node = tag => {
    const created = element(tag);
    created.replaceChildren = (...kids) => { created.children = []; for (const kid of kids) created.appendChild(kid); };
    return created;
  };
  const table = {
    '.dungeon-field-leave': node('button'),
    '[data-hud-heading]': node('strong'),
    '[data-hud-kind]': node('span'),
    '.dungeon-hp i': node('i'),
    '.dungeon-hp span': node('span'),
    '.field-hud-help': node('button'),
    '.field-hud-help-panel': node('div'),
    '.field-hud-note': node('div'),
    '.dungeon-auto-skills': node('div')
  };
  for (const key of ['wave', 'kills', 'clock', 'remain', 'gold']) table[`[data-chip="${key}"]`] = node('span');
  // 실제 마크업에서는 둘 다 `hidden`으로 시작한다.
  table['.field-hud-help-panel'].hidden = true;
  table['.field-hud-note'].hidden = true;
  return { root: { querySelector: selector => table[selector] ?? null }, table };
}

const withBrowserGlobals = run => {
  const originalDocument = globalThis.document, originalWindow = globalThis.window;
  globalThis.document = { createElement: tag => element(tag) };
  globalThis.window = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) };
  try { return run(); } finally { globalThis.document = originalDocument; globalThis.window = originalWindow; }
};

test('레일 A안 — 상시 4개 + 구분선 + 더보기 + 상점, 나머지 4개는 서랍 타일', () => {
  assert.deepEqual(railEntries.map(entry => entry.modal), ['characters', 'mail', 'dungeon', 'powerRank']);
  assert.deepEqual(railDrawerEntries.map(entry => entry.modal), ['notice', 'rewards', 'achievements', 'settings']);
  const rail = railMarkup();
  // 순서: 캐릭터·우편함·던전·전투력 랭킹 → 구분선 → 더보기 → (상점은 생성자가 덧붙인다) → 서랍.
  const order = [...rail.matchAll(/data-modal="([A-Za-z]+)"/g)].map(match => match[1]);
  assert.deepEqual(order, ['characters', 'mail', 'dungeon', 'powerRank', 'notice', 'rewards', 'achievements', 'settings'], '상시 4개 다음에 서랍 4개');
  assert.match(rail, /<\/button><span class="rail-div" aria-hidden="true"><\/span><button type="button" class="rail-more"/, '구분선 다음이 더보기');
  assert.match(rail, /data-rail-panel role="group" aria-label="더보기 메뉴" hidden>/, '서랍은 닫힌 채 초기 셸에 함께 그려진다');
  assert.match(rail, /data-modal="mail" aria-label="우편함" title="우편함"><img[^>]*><i data-utility-dot="mail" hidden><\/i>/, '우편함은 상시 칸에서 점을 단다');
  assert.match(rail, /data-modal="rewards"[^>]*>.*data-utility-dot="rewards" hidden.*data-modal="achievements"[^>]*>.*data-utility-dot="achievements" hidden/, '보상·업적은 서랍 타일에서 점을 단다');
  assert.match(rail, /<span class="rail-tile-label">보상<\/span>/, '서랍 타일은 아이콘 + 글자');
});

test('레일 A안 — 더보기 버튼은 집계 점을 켜고, 공지·보상·업적 중 하나라도 새 소식이면 켜진다', () => {
  const notice = { id: 'n1', title: '공지', date: '', tag: 'NEW', pinned: false, body: '', author: '' };
  const stub = notices => {
    const panel = element('div'); panel.hidden = true;
    const toggle = element('button');
    const dot = element('i'); dot.hidden = true;
    const items = notices.map(([kind, on]) => { const node = element('i'); node.hidden = !on; node.dataset.utilityDot = kind; return node; });
    const root = {
      querySelector: selector => selector === '[data-rail-panel]' ? panel : selector === '[data-rail-drawer]' ? toggle : selector === '[data-rail-dot]' ? dot : null,
      querySelectorAll: selector => selector === '[data-utility-dot]' ? items : []
    };
    return { ui: { root, notices: [], noticeSeen: new Set() }, panel, toggle, dot };
  };

  // 서랍 열고 닫기 — 버튼의 aria-expanded도 함께 움직인다.
  const opened = stub([]);
  assert.equal(railDrawerOpen(opened.ui), false);
  toggleRailDrawer(opened.ui);
  assert.equal(opened.panel.hidden, false, '누르면 열린다');
  assert.equal(opened.toggle.attrs['aria-expanded'], 'true');
  assert.equal(railDrawerOpen(opened.ui), true);
  closeRailDrawer(opened.ui);
  assert.equal(opened.panel.hidden, true, '바깥 누르기·창 열기·Esc에서 닫힌다');
  assert.equal(opened.toggle.attrs['aria-expanded'], 'false');

  // 집계 점 — 아무 점도 없고 읽지 않은 공지도 없으면 꺼진다.
  const quiet = stub([['mail', false], ['rewards', false], ['achievements', false]]);
  refreshRailDot(quiet.ui);
  assert.equal(quiet.dot.hidden, true, '새 소식이 없으면 점 없음');
  const ready = stub([['mail', false], ['rewards', true], ['achievements', false]]);
  refreshRailDot(ready.ui);
  assert.equal(ready.dot.hidden, false, '서랍 안 보상에 받을 것이 있으면 더보기 점이 켜진다');
  const unread = stub([['mail', false], ['rewards', false], ['achievements', false]]);
  unread.ui.notices = [notice];
  refreshRailDot(unread.ui);
  assert.equal(unread.dot.hidden, false, '읽지 않은 공지(NEW)도 더보기 점을 켠다');
  assert.match(noticeBadgeSource, /refreshRailDot\(this\)/, '공지 NEW를 그릴 때 집계 점도 함께 맞춘다');
  assert.match(utilitySource, /refreshRailDot\(ui\)/, '보상·업적 점을 켜고 끌 때 집계 점도 맞춘다');
});

test('레일 A안 — 서랍 열기/닫기·바깥 누르기·Esc 배선이 입력 계층에 있다', () => {
  assert.match(interfaceSource, /data-rail-drawer aria-label="더보기"/, '더보기 버튼 마크업');
  assert.match(controlsSource, /\[data-rail-drawer\]'\)\?\.addEventListener\('click', \(\) => toggleRailDrawer\(ui\)\)/, '토글 배선');
  assert.match(controlsSource, /if \(!target\.closest\('\.rail-drawer, \[data-rail-drawer\]'\)\) closeRailDrawer\(ui\)/, '바깥을 누르면 닫는다');
  assert.match(controlsSource, /if \(railDrawerOpen\(ui\)\) \{ closeRailDrawer\(ui\); return; \}/, 'Esc는 서랍을 먼저 닫는다');
  assert.match(controlsSource, /closeRailDrawer\(ui\);\n    ui\.open\(button\.dataset\.modal as Modal\)/, '서랍 타일로 창을 열면 서랍을 닫는다');
  // 서랍은 초기 셸에 있어야 `[data-modal]` 일괄 위임이 붙는다.
  assert.match(interfaceSource, /<nav class="utility-nav" aria-label="편의 메뉴">\$\{railMarkup\(\)\}<\/nav>/, '레일과 서랍을 같은 초기 HTML로 그린다');
  // CSS — 시안 값(폭 202u, 레일 왼쪽 팝오버, 2열 타일).
  assert.match(hudStyles, /\.utility-nav \.rail-drawer \{[^}]*width: calc\(202 \* var\(--u\)\)[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/, '서랍 = 폭 202u 2×2 타일');
  assert.match(hudStyles, /\.utility-nav \.rail-drawer \{[^}]*right: calc\(100% \+ 6 \* var\(--u\)\)/, '레일 왼쪽에 붙는 팝오버');
  assert.match(hudStyles, /\.utility-nav \.rail-drawer\[hidden\] \{ display: none; \}/, '닫힌 서랍은 자리를 차지하지 않는다');
});

test('전투력 랭킹 자리 — 전용 왕관 아이콘 + 서버 순위 표', () => {
  const rail = railMarkup();
  // 2026-11-29: 임시 트로피를 전용 왕관 에셋으로 교체했다(A안 확정) — 업적(서랍)은 트로피를 그대로 쓴다.
  assert.match(rail, /data-modal="powerRank" aria-label="전투력 랭킹"[^>]*><img src="\/assets\/icons\/utility_power_rank\.png"/, '전투력 랭킹은 전용 아이콘을 쓴다');
  assert.match(rail, /data-modal="achievements"[^>]*><img src="\/assets\/icons\/utility_achievements\.png"/, '업적은 트로피 아이콘 그대로');
  assert.equal(MODALS.powerRank.title, '전투력 랭킹');
  assert.equal(MODALS.powerRank.quietWhileHunting, true);
  // 창을 실제로 그려 본다 — 버튼을 눌렀는데 에러가 나면 안 된다(10초 캐시가 살아 있으면 요청 없이 그린다).
  withBrowserGlobals(() => {
    const dialog = element('div');
    const ui = { market: { sync: { session: { guest: false }, flushIfDirty: () => Promise.resolve(false) } }, world: { save: {} } };
    const live = powerRankLiveFor(ui);
    live.data = {
      standing: { top: [{ rank: 1, name: '지존전사94', job: 'warrior', level: 30, power: 2612, reachedAt: 1, mine: false }], mine: { rank: 128, name: '정심', job: 'warrior', level: 27, power: 1842, reachedAt: 2, mine: true }, total: 152 },
      guest: false, recorded: 1842, now: Date.now()
    };
    live.loadedAt = Date.now();
    MODALS.powerRank.render(ui, dialog);
    const section = dialog.children[0];
    assert.equal(section.className, 'utility-content power-rank');
    assert.match(one(section, 'power-rank-name').textContent, /지존전사94/);
    assert.match(one(section, 'power-own-place').textContent, /128위/, '내 순위 고정 바');
  });
});

test('전장 HUD v2 마크업 — HP 20px가 맨 위, 상태 칩 한 줄, `?`, 안내문은 패널로', () => {
  const html = fieldHudMarkup({
    title: '무한 방어전', kind: '일반', heading: 'WAVE 1',
    chips: [{ key: 'remain', text: '남은 적 8' }, { key: 'kills', text: '처치 0' }, { key: 'gold', text: '금화 0', muted: true }, { key: 'clock', text: '30:00', muted: true }],
    help: ['적이 직접 다가옵니다.']
  });
  assert.match(html, /^<header class="dungeon-field-hud"><div><small>무한 방어전 · <span data-hud-kind>일반<\/span><\/small><strong data-hud-heading>WAVE 1<\/strong><\/div><button type="button" class="dungeon-field-leave">나가기<\/button><\/header>/, '상단 제목·층 + 무채색 나가기');
  assert.match(html, /<footer class="dungeon-battle-hud"><div class="dungeon-hp" role="progressbar" aria-label="내 체력"><i><\/i><span><\/span><\/div><div class="field-hud-chips">/, 'HP가 패널 맨 위');
  assert.match(html, /<span class="fx-chip" data-chip="remain">남은 적 8<\/span><span class="fx-chip" data-chip="kills">처치 0<\/span><span class="fx-chip is-muted" data-chip="gold">금화 0<\/span><span class="fx-chip is-muted" data-chip="clock">30:00<\/span>/, '칩 줄 — 시간·금화는 흐린 칩');
  assert.match(html, /<div class="field-hud-foot"><div class="dungeon-auto-skills"><\/div><button type="button" class="field-hud-help" aria-expanded="false"[^>]*>\?<\/button><\/div>/, '마지막 줄 = 스킬 칸 + `?`');
  assert.match(html, /<div class="field-hud-help-panel" role="note" hidden><p>적이 직접 다가옵니다\.<\/p><\/div>/, '안내문은 접힌 패널에');
  assert.doesNotMatch(html, /dungeon-battle-record|data-clock|dungeon-battle-hud>small/, '예전 타이머 줄·9px 캡션은 없다');
  // CSS — 시안 값.
  assert.match(dungeonStyles, /\.dungeon-hp\{height:20px/, 'HP 바 20px');
  assert.match(dungeonStyles, /\.fx-chip\{flex:1;display:flex;align-items:center;justify-content:center;height:28px/, '칩 28px, 남는 폭을 나눈다');
  assert.match(dungeonStyles, /\.fx-chip\.is-muted\{flex:0 0 auto;/, '흐린 칩은 폭이 내용만큼');
  assert.match(dungeonStyles, /\.dungeon-field-leave\{min-height:40px;padding:0 13px;border:1px solid #5d4a33/, '나가기 무채색 40px');
  assert.match(dungeonStyles, /\.field-hud-help-panel\{position:absolute;left:0;right:0;bottom:calc\(100% \+ 6px\)/, '도움말 패널은 패널 위로 뜬다');
});

test('전장 HUD v2 동작 — HP·칩·스킬 칸·쿨타임·도움말·+스킬 장착', () => {
  withBrowserGlobals(() => {
    const { root, table } = hudStub();
    const hud = new FieldHud(root, { chips: [{ key: 'wave' }, { key: 'kills' }, { key: 'clock' }] }, [null, null, null]);
    // 장착한 스킬이 없으면 `빈 슬롯` 세 칸 대신 `+ 스킬 장착` 한 칸.
    const host = table['.dungeon-auto-skills'];
    assert.equal(host.children.length, 1, '한 칸만');
    assert.equal(host.children[0].className, 'field-hud-add');
    assert.equal(host.children[0].textContent, '+ 스킬 장착');
    assert.equal(host.children[0].attrs['aria-label'], '스킬 장착 — 메인 화면의 스킬 칸에서 장착합니다');
    assert.doesNotMatch(JSON.stringify(host.children.map(child => child.textContent)), /빈 슬롯/);
    // 누르면 전장 안쪽에 짧은 안내가 뜬다(토스트는 전장 레이어 밑에 가린다).
    assert.equal(table['.field-hud-note'].hidden, true);
    host.children[0].onclick();
    assert.equal(table['.field-hud-note'].hidden, false, '안내가 보인다');
    assert.match(table['.field-hud-note'].textContent, /메인 화면 오른쪽 아래 스킬 칸/);

    hud.setHp(103, 140);
    assert.equal(table['.dungeon-hp i'].style.width, `${103 / 140 * 100}%`);
    assert.equal(table['.dungeon-hp span'].textContent, 'HP 103 / 140');
    hud.setHp(-5, 140);
    assert.equal(table['.dungeon-hp i'].style.width, '0%', 'HP는 0 아래로 내려가지 않는다');
    hud.setHp(200, 140);
    assert.equal(table['.dungeon-hp i'].style.width, '100%', '최대를 넘지 않는다');
    hud.setChip('wave', 'WAVE 2 / 3');
    assert.equal(table['[data-chip="wave"]'].textContent, 'WAVE 2 / 3');
    hud.setHeading('제 3 층');
    assert.equal(table['[data-hud-heading]'].textContent, '제 3 층');
    hud.setKind('보스');
    assert.equal(table['[data-hud-kind]'].textContent, '보스');

    // `?` — 누를 때만 패널이 열리고, 다시 누르면 닫힌다.
    assert.equal(table['.field-hud-help-panel'].hidden, true);
    table['.field-hud-help'].onclick();
    assert.equal(table['.field-hud-help-panel'].hidden, false);
    assert.equal(table['.field-hud-help'].attrs['aria-expanded'], 'true');
    table['.field-hud-help'].onclick();
    assert.equal(table['.field-hud-help-panel'].hidden, true);
  });

  withBrowserGlobals(() => {
    // 장착한 스킬이 있으면 그 칸만 그리고 쿨타임 마스크를 걷는다.
    const { root, table } = hudStub();
    const hud = new FieldHud(root, { chips: [] }, ['slash2', null, 'spin']);
    const cells = table['.dungeon-auto-skills'].children;
    assert.equal(cells.length, 2, '장착한 두 칸만');
    assert.deepEqual(cells.map(cell => cell.dataset.skill), ['slash2', 'spin']);
    assert.equal(cells[0].className, 'dungeon-auto-skill');
    assert.equal(cells[0].children[1].textContent, skills.slash2.name, '스킬 이름');
    hud.tickSkills({ cooldown: { slash2: 2 } });
    assert.equal(cells[0].classList.contains('is-cooling'), true);
    assert.equal(cells[0].children[0].children[1].textContent, '2.0', '남은 초를 적는다');
    assert.equal(cells[0].children[0].children[0].style.transform, `scaleY(${2 / skills.slash2.cooldown})`, '마스크가 남은 비율만큼');
    assert.equal(cells[1].classList.contains('is-cooling'), false, '안 쓰는 칸은 흐려지지 않는다');
  });
});

test('두 전장이 같은 fieldHud를 쓰고, `남은 8`은 `남은 적 8`이 되며 예전 캡션·빈 슬롯은 사라졌다', () => {
  for (const source of [dungeonFieldSource, defenseFieldSource]) {
    assert.match(source, /fieldHudMarkup\(/, 'HUD 마크업은 공통 모듈');
    assert.match(source, /new FieldHud\(/, 'HUD 갱신도 공통 모듈');
    assert.doesNotMatch(source, /빈 슬롯/, '빈 슬롯을 그리지 않는다');
    assert.doesNotMatch(source, /dungeon-battle-record/, '예전 타이머 줄이 없다');
  }
  assert.match(defenseFieldSource, /text: '남은 적 8'/, '처음부터 `남은 적`');
  // v4 겹침 — 남은 적에 함께 살아 있는 웨이브 수를 덧붙일 수 있다(칩 문구는 `남은 적 N` 그대로).
  assert.match(defenseFieldSource, /hud\.setChip\('remain',[^\n]*`남은 적 \$\{battle\.remaining\}/, '프레임마다 `남은 적 N`');
  assert.match(dungeonFieldSource, /chips:\[\{key:'wave'/, '던전 HUD 칩');
  assert.match(dungeonFieldSource, /hud\.setChip\('kills'/, '처치 칩');
  assert.match(defenseFieldSource, /hud\.setKind\(/, '무한 방어전은 제목 뒤 상태를 바꾼다');
});

test('끝없는 던전 로비 — 본문만 스크롤하고 푸터는 자기 자리에 붙는다(겹침 결함 수정)', () => {
  assert.match(dungeonStyles, /\.dungeon-content\{[^}]*overflow-y:auto;overscroll-behavior:contain/, '본문 스크롤 + 고무줄 넘김 방지');
  assert.match(dungeonStyles, /\.dungeon-footer\{flex:0 0 auto;margin-top:auto;/, '푸터는 줄지 않고 남는 자리를 본문이 가져간다');
  assert.match(dungeonStyles, /\.dungeon-footer\{[^}]*border-top:1px solid #4d3d2b;background:linear-gradient/, '푸터에 경계선·배경');
  assert.match(dungeonStyles, /\.endless-lobby \.dungeon-hero\{flex:0 0 28%\}/, '아트 34 → 28%');
  assert.match(defenseStyles, /\.defense-lobby \.dungeon-hero\{flex:0 0 30%\}/, '방어전 로비도 아트를 줄인다');
  assert.match(dungeonModalSource, /<section class="dungeon-lobby endless-lobby"/, '끝없는 던전 로비에 자기 클래스');
  assert.match(dungeonModalSource, /자동 전투 · 보상은 계정에 저장 · 기록은 서버 순위에 반영/, '푸터 캡션 1줄');
});

test('무한 방어전 로비 — 규칙 5줄은 접히고, 허브 카드는 썸네일·기록 칩·`›`', () => {
  assert.match(defenseLobbySource, /<details class="defense-rules"><summary><span>전투 규칙 · 보상 5줄<\/span><span class="fold"><span class="fold-open">펼치기<\/span><span class="fold-close">접기<\/span><\/span><\/summary><ul>/, '규칙 = 접는 상자');
  assert.equal((defenseLobbySource.match(/<li>/g) ?? []).length >= 5, true, '규칙 5줄은 그대로 안에 있다');
  assert.match(defenseStyles, /\.defense-rules>summary\{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 10px/, '요약 줄 36px');
  assert.match(defenseStyles, /\.defense-rules\[open\] \.fold-close\{display:inline\}/, '펼치면 `접기`');
  // 허브 카드 — 입장 알약을 없애고 `›`로, NEW는 제목 줄 안으로.
  assert.doesNotMatch(defenseLobbySource, /<i>입장<\/i>/, '`입장` 알약 제거');
  assert.match(defenseLobbySource, /<span class="dh-thumb"><img src="\/assets\/dungeon\/corridor-front-v1\.png"/, '끝없는 던전 썸네일');
  assert.match(defenseLobbySource, /<span class="dh-thumb"><img src="\/assets\/dungeon\/prison-room-v2\.png"/, '무한 방어전 썸네일');
  assert.match(defenseLobbySource, /<span class="dh-title"><strong>무한 방어전<\/strong><em class="dh-tag">무한<\/em><em class="dh-new">NEW<\/em><\/span>/, 'NEW는 제목 줄 안');
  assert.match(defenseLobbySource, /<em class="dh-record">최고 클리어 <b>\$\{dungeon\.clearedFloor\}<\/b>층<\/em>/, '기록 칩');
  assert.match(defenseLobbySource, /<i class="dh-go" aria-hidden="true">›<\/i>/, '카드가 버튼임을 알리는 `›`');
  assert.match(defenseStyles, /\.dh-thumb\{width:74px;height:104px/, '썸네일 74×104');
  assert.match(defenseStyles, /\.defense-hub\{height:auto;max-height:min\(790px,calc\(100dvh - 26px\)\)\}/, '허브는 내용 높이에 맞춘다');
  assert.match(defenseStyles, /\.defense-hub \.dungeon-hero\{flex:0 0 calc\(232 \* var\(--u\)\)\}/, '철문 아트 232px');
});

test('두 로비는 360×640에서도 본문이 스크롤된다(내용이 커도 푸터가 덮이지 않는다)', () => {
  // 푸터가 `flex:0 0 auto` + 본문이 `flex:1 / min-height:0`이면 남는 높이가 0이어도 본문만 스크롤된다.
  assert.match(dungeonStyles, /\.dungeon-body\{[^}]*flex:1;min-height:0;display:flex;flex-direction:column\}/, '본문이 남는 높이를 받는다');
  assert.match(dungeonStyles, /\.dungeon-content\{flex:1;min-height:0\}/, '본문 높이는 0까지 줄어들 수 있다');
  assert.match(defenseStyles, /\.defense-lobby \.dungeon-content\{flex:1 1 auto;min-height:0;overflow-y:auto/, '방어전 로비도 같은 규칙');
  assert.match(defenseStyles, /@media \(max-height:700px\)\{[\s\S]*\.defense-hub \.dungeon-hero\{flex-basis:calc\(180 \* var\(--u\)\)\}/, '낮은 화면은 아트를 더 줄인다');
});
