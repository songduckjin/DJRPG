/**
 * 스킬 트리 화면 — 4단계 티어 트리와 선택 스킬 상세 패널(2026-11-22 스펙, 파트 A).
 *
 * 그리는 일만 한다: 무엇이 열리고 얼마인지는 `src/game/skillTree.ts`가, SP 총량은
 * `src/game/skillPoints.ts`가 정한다. 이 파일은 그 값을 DOM으로 옮기고, 누른 결과(투자·초기화·장착)를
 * 세이브에 반영한 뒤 `world.onChange()`로 저장·HUD를 함께 갱신한다.
 *
 * 화면은 위에서 아래로 세 칸이다.
 *   ① `.skill-top-bar` — `SP N` 표시와 `초기화 (무료)` 버튼
 *   ② `.skill-tree` — 스크롤되는 4단계 트리(티어 이름 + 연결선 + 스킬 노드)
 *   ③ `.skill-detail` — 지금 고른 스킬 하나(아이콘·`Lv.N/10`·선행 조건·현재/다음 수치·장착·`SP 1 투자`)
 *
 * 문구는 게임의 다른 창처럼 한국어이고, 배치는 확정 시안(`djrpg_skill_tree_clean_v3.png`)을 따른다:
 * 왼쪽에 티어 이름, 노드를 잇는 금빛 연결선, 트리 아래에 고정된 상세 패널.
 */
import { setPassiveSkillIcon, setSkillIcon } from './skillArtwork';
import type { Interface } from './interface';
import type { SkillSelection } from './interfaceTypes';
import { totalStats, type Save } from '../game/store';
import { jobOrDefault, passives, skills, type Job, type PassiveId, type SkillId } from '../game/skills';
import {
  investSkillPoint, resetSkillTree, skillNameOf, skillNodeStatus, skillTreeEdges, skillTreeFor, skillValueRows,
  skillsResetIsFree, tierCountFor, tierGate, type SkillNodeStatus, type SkillTreeNode
} from '../game/skillTree';
import { spLedger, spBookBonus, SP_FIRST_RANK } from '../game/skillPoints';
import { unequipSkill } from '../game/loadout';

/** 상단 `SP` 알약의 요약 문구 — 그리기(`skillTopBar`)와 부분 갱신(`patchSkillLive`)이 같은 규칙을 쓴다. */
function spSummary(save: Save): { available: number; title: string } {
  const ledger = spLedger(save);
  // 무료 지급된 첫 스킬 1랭크는 받은 몫에서도 뺀다 — Lv.1은 `받은 3 · 사용 0 · 남은 3`으로 보인다.
  const book = spBookBonus(save);
  const earned = ledger.total - SP_FIRST_RANK;
  return {
    available: ledger.available,
    title: `남은 스킬 포인트 ${ledger.available} · 사용 ${Math.max(0, ledger.spent - SP_FIRST_RANK)} / ${earned}${book ? ` (스킬의 서 +${book})` : ''}`
  };
}

/** 값이 다를 때만 글자를 쓴다 — 같은 값을 다시 쓰면 레이아웃·페인트만 한 번 더 만든다. */
function writeWhenDifferent(node: Element | null | undefined, text: string): void {
  if (node && node.textContent !== text) node.textContent = text;
}

/** 지금 그릴 선택 — 고른 것이 이 직업 트리에 있으면 그대로, 없으면 장착 중 → 습득한 스킬 → 첫 노드 순. */
export function resolveSkillSelection(save: Save, job: Job, current?: SkillSelection): SkillSelection {
  const nodes = skillTreeFor(job);
  if (current && nodes.some(node => node.id === current)) return current;
  const equipped = save.quickSlots.find((id): id is SkillId => !!id && nodes.some(node => node.id === id));
  const learned = nodes.find(node => save.learned.includes(node.id as SkillId) || save.passives.includes(node.id as PassiveId));
  return equipped ?? learned?.id ?? nodes[0].id;
}

type Attrs = Record<string, string | boolean>;

/** 작은 DOM 도우미 — 이 파일 안에서만 쓴다. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '', attrs: Attrs = {}): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

/** 스킬 아이콘 — 기존 `skillArtwork` 한 벌(액티브는 직업 시트, 패시브는 패시브 시트). */
function paintSkillIcon(box: HTMLElement, id: SkillSelection, job: Job, passive: boolean, extra = ''): void {
  box.textContent = '';
  box.className = `skill-icon skill-image-icon${passive ? ' passive-image-icon' : ''}${extra ? ` ${extra}` : ''}`;
  if (passive) setPassiveSkillIcon(box, id as PassiveId); else setSkillIcon(box, id as SkillId, job);
}

/** ① 상단 바 — `SP N`과 `초기화 (무료)`. */
export function skillTopBar(ui: Interface): HTMLElement {
  const save = ui.world.save;
  const ledger = spLedger(save);
  const summary = spSummary(save);
  const bar = el('div', 'skill-top-bar');
  bar.append(el('span', 'skill-sp-hint', 'SP 1 = 1랭크 · 최대 Lv.10'));
  const sp = el('span', 'skill-sp');
  const gem = el('i', 'skill-sp-gem');
  gem.setAttribute('aria-hidden', 'true');
  sp.append(gem, el('span', 'skill-sp-label', 'SP'), el('b', 'skill-sp-value', String(summary.available)));
  sp.title = summary.title;
  sp.setAttribute('aria-label', `스킬 포인트 ${summary.available}`);

  const reset = el('button', 'skill-reset', skillsResetIsFree() ? '초기화 (무료)' : '초기화');
  reset.type = 'button';
  // 첫 스킬의 무료 1랭크는 늘 남으므로, 되돌릴 것이 없을 때(그 1랭크뿐일 때)만 잠근다.
  reset.disabled = ledger.spent <= 1;
  reset.title = ledger.spent <= 1 ? '초기화할 스킬이 없습니다' : `투자한 SP ${ledger.spent - 1}pt를 전부 돌려받습니다`;
  reset.setAttribute('aria-label', '스킬 초기화 — 투자한 SP 전액 환급');
  reset.onclick = () => resetSkills(ui);
  bar.append(sp, reset);
  return bar;
}

/** 초기화 — 무료(테스트 서버 기간)이고, 사라진 스킬은 장착 원에서도 빠진다(`resetSkillTree`). */
function resetSkills(ui: Interface): void {
  if (ui.world.paused || ui.market.busy || ui.market.sync.locked) { ui.message('동기화 중에는 스킬을 초기화할 수 없습니다. 잠시 후 다시 시도하세요.'); return; }
  const before = totalStats(ui.world.save).health;
  const result = resetSkillTree(ui.world.save);
  // 패시브가 빠지며 최대 체력이 내려가면 지금 체력도 그 위로 넘치지 않게 맞춘다.
  const health = totalStats(ui.world.save).health;
  if (health < before) { ui.world.player.hp = Math.min(ui.world.player.hp, health); ui.world.save.health = ui.world.player.hp; }
  ui.world.onChange();
  // 사냥 중에는 이 창을 다시 그리지 않는다(`quietWhileHunting`) — 내가 누른 조작은 여기서 직접 반영한다.
  ui.renderModal();
  ui.message(result.message);
}

/** ② 트리 — 티어 4줄과 그 사이 연결선. 스크롤은 이 칸만 갖는다. */
export function skillTreePanel(ui: Interface, save: Save, job: Job, selection: SkillSelection): HTMLElement {
  const nodes = skillTreeFor(job);
  const statuses = new Map(nodes.map(node => [node.id, skillNodeStatus(save, node)]));
  const panel = el('section', 'skill-tree');
  panel.setAttribute('aria-label', '스킬 트리');
  const canvas = el('div', 'skill-tree-canvas');

  // 연결선 — 노드 뒤에 깔린다. 열린 노드로 가는 선은 금빛, 아직 잠긴 노드로 가는 선은 흐린 회색.
  const edges = el('div', 'skill-tree-edges');
  edges.setAttribute('aria-hidden', 'true');
  const paths = skillTreeEdges(job).map(edge => {
    const mid = ((edge.fromY + edge.toY) / 2) * 100;
    const open = statuses.get(edge.to)?.open;
    const d = `M ${(edge.fromX * 100).toFixed(2)} ${(edge.fromY * 100).toFixed(2)} V ${mid.toFixed(2)} H ${(edge.toX * 100).toFixed(2)} V ${(edge.toY * 100).toFixed(2)}`;
    // 열린 연결선의 금빛 번짐은 `filter: drop-shadow` 대신 **같은 `d`의 넓고 옅은 선**을 한 겹 더 깐다.
    // 필터 레이어는 스크롤할 때마다 다시 그려지고, 겹친 선은 이미 있는 도형을 한 번 더 채울 뿐이다.
    const glow = open ? `<path class="skill-edge-glow" d="${d}" />` : '';
    return `${glow}<path class="skill-edge${open ? ' is-open' : ''}${edge.ultimate ? ' is-ultimate' : ''}" d="${d}" />`;
  }).join('');
  edges.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none">${paths}</svg>`;
  canvas.append(edges);

  // 줄 수는 직업마다 다르다(전사 4 · 궁수·마법사 3) — `tierCountFor`가 정한 만큼만 그린다.
  const tiers = Array.from({ length: tierCountFor(job) }, (_, index) => index + 1);
  for (const tier of tiers) {
    const inTier = nodes.filter(node => node.tier === tier);
    if (!inTier.length) continue;
    const row = el('div', 'skill-tier', '', { 'data-tier': String(tier), 'data-count': String(inTier.length) });
    const learned = inTier.filter(node => statuses.get(node.id)?.learned).length;
    const label = el('div', 'skill-tier-label');
    label.append(el('b', 'skill-tier-name', `TIER ${tier}`), el('span', 'skill-tier-count', `${learned}/${inTier.length}`));
    if (tier > 1) {
      const gate = tierGate(tier);
      const spent = spLedger(save).spent;
      label.append(
        el('span', 'skill-tier-gate', `윗줄 스킬 Lv.${gate.prerequisiteLevel}`),
        el('span', `skill-tier-sp${spent >= gate.minInvestedSp ? ' is-met' : ''}`, `투자 ${Math.min(spent, gate.minInvestedSp)}/${gate.minInvestedSp} SP`)
      );
      label.title = `바로 위 스킬을 Lv.${gate.prerequisiteLevel}까지 올리고 누적 ${gate.minInvestedSp} SP를 투자하면 이 티어가 열립니다. 각 스킬을 누르면 정확한 선행 스킬을 확인할 수 있습니다.`;
    }
    const holders = el('div', 'skill-tier-nodes');
    for (const node of inTier) holders.append(skillNodeButton(ui, node, statuses.get(node.id)!, selection === node.id));
    row.append(label, holders);
    canvas.append(row);
  }
  panel.append(canvas);
  // 화면에서 빠진 옛 패널의 늦은 scroll 이벤트가 새 위치를 덮어쓰지 않게 한다.
  panel.onscroll = () => { if (panel.isConnected !== false) ui.skillScroll = panel.scrollTop; };
  return panel;
}

/** 노드 버튼의 클래스 — 그리기와 부분 갱신(`patchSkillLive`)이 같은 규칙을 쓰도록 한 곳에 둔다. */
function skillNodeClasses(node: SkillTreeNode, status: SkillNodeStatus, selected: boolean, equipped: boolean): string {
  const classes = ['skill-node'];
  if (node.passive) classes.push('is-passive');
  if (node.ultimate) classes.push('is-ultimate');
  if (selected) classes.push('is-selected');
  if (status.learned) classes.push('is-learned'); else classes.push(status.open ? 'is-open' : 'is-locked');
  if (status.maxed) classes.push('is-maxed');
  if (equipped) classes.push('is-equipped');
  return classes.join(' ');
}

/** 노드가 스크린리더·툴팁에 말하는 한 줄 — 부분 갱신도 같은 문장을 쓴다. */
function skillNodeLabel(node: SkillTreeNode, status: SkillNodeStatus, equipped: boolean): string {
  const state = !status.learned ? (status.open ? '습득 가능' : '잠김') : `Lv.${status.level}`;
  return `${skillNameOf(node.id)} · ${state} · ${status.level}/${10}${equipped ? ' · 장착중' : ''}`;
}

/** 스킬 노드 하나 — 아이콘과 `N/10`. 잠긴 노드는 자물쇠, 궁극은 금빛 테두리. */
function skillNodeButton(ui: Interface, node: SkillTreeNode, status: SkillNodeStatus, selected: boolean): HTMLElement {
  const save = ui.world.save, job = jobOrDefault(save.job);
  const equipped = !node.passive && save.quickSlots.includes(node.id as SkillId);
  const button = el('button', skillNodeClasses(node, status, selected, equipped), '', { type: 'button', 'aria-pressed': String(selected), 'data-skill': node.id });
  const name = skillNameOf(node.id);
  const state = !status.learned ? (status.open ? '습득 가능' : '잠김') : `Lv.${status.level}`;
  button.setAttribute('aria-label', skillNodeLabel(node, status, equipped));
  button.title = status.reason || `${name} — ${state}`;
  const frame = el('span', 'skill-node-frame');
  // 자물쇠는 **정말 잠긴** 노드(선행·SP 미충족)에만 — 습득만 안 한 열린 노드는 아이콘이 그대로 보인다.
  if (!status.learned && !status.open) {
    const lock = el('i', 'skill-node-lock', '🔒');
    lock.setAttribute('aria-hidden', 'true');
    frame.append(lock);
  }
  const art = el('span', 'skill-icon skill-image-icon');
  frame.append(art);
  const level = el('span', 'skill-node-level', `${status.level}/${10}`);
  if (!status.learned) level.classList.add('is-locked');
  button.append(frame, level);
  paintSkillIcon(art, node.id, job, node.passive);
  if (equipped) {
    const badge = el('i', 'skill-node-equipped', '장착');
    badge.setAttribute('aria-hidden', 'true');
    button.append(badge);
  }
  button.onclick = () => selectNode(ui, node.id);
  return button;
}

function selectNode(ui: Interface, id: SkillSelection): void {
  if (ui.skillSelected === id) return;
  ui.skillSelected = id;
  ui.renderModal();
}

/** ③ 상세 패널 — 고른 스킬 하나의 선행 조건·현재/다음 수치와 두 버튼. */
export function skillDetailPanel(ui: Interface, save: Save, selection: SkillSelection): HTMLElement {
  const job = jobOrDefault(save.job);
  const node = skillTreeFor(job).find(item => item.id === selection) ?? skillTreeFor(job)[0];
  const status = skillNodeStatus(save, node);
  const panel = el('section', 'skill-detail', '', { 'data-skill': node.id });
  panel.setAttribute('aria-label', '선택한 스킬');

  const head = el('div', 'skill-detail-head');
  const art = el('span', 'skill-icon skill-image-icon skill-detail-icon');
  paintSkillIcon(art, node.id, job, node.passive, 'skill-detail-icon');
  const title = el('div', 'skill-detail-title');
  title.append(el('b', 'skill-detail-name', skillNameOf(node.id)));
  title.append(el('span', 'skill-detail-sub', status.learned ? `Lv.${status.level} / ${10}` : `미습득 / ${10}`));
  const tags = el('div', 'skill-detail-tags');
  if (node.ultimate) tags.append(el('i', 'skill-detail-tag is-ultimate', '궁극'));
  if (node.passive) tags.append(el('i', 'skill-detail-tag', '패시브'));
  if (!node.passive && save.quickSlots.includes(node.id as SkillId)) tags.append(el('i', 'skill-detail-tag is-equipped', '장착중'));
  head.append(art, title, tags);
  panel.append(head);

  // 설명 문구는 `skills.ts`의 정의를 그대로 쓴다 — 화면에서 새로 쓰지 않는다.
  const description = node.passive
    ? (passives as Record<string, { description: string }>)[node.id]?.description ?? ''
    : (skills as Record<string, { description: string }>)[node.id]?.description ?? '';
  panel.append(el('p', 'skill-detail-desc', description));

  panel.append(requirementBox(status));
  panel.append(compareBox(status));
  panel.append(detailActions(ui, node, status));
  return panel;
}

/** 선행 조건 — 스킬별 요구 레벨과 트리 누적 투자 SP를 한 줄씩, 채웠으면 ✓. */
function requirementBox(status: SkillNodeStatus): HTMLElement {
  const box = el('div', 'skill-detail-req');
  box.append(el('span', 'skill-req-title', '선행 조건'));
  for (const requirement of status.requirements) {
    const row = el('div', `skill-req-row${requirement.met ? ' is-met' : ''}`);
    row.append(el('b', 'skill-req-name', requirement.name), el('span', 'skill-req-value', `${Math.min(requirement.have, requirement.need)}/${requirement.need}`));
    row.append(el('i', 'skill-req-check', requirement.met ? '✓' : '✕'));
    box.append(row);
  }
  const sp = el('div', `skill-req-row skill-req-sp${status.spMet ? ' is-met' : ''}`);
  sp.append(el('b', 'skill-req-name', '누적 투자 SP'), el('span', 'skill-req-value', `${Math.min(status.spSpent, status.spNeed)}/${status.spNeed}`));
  sp.append(el('i', 'skill-req-check', status.spMet ? '✓' : '✕'));
  box.append(sp);
  return box;
}

/** 현재 / 다음 레벨 — 같은 함수(`skillValueRows`)로 두 열을 채운다. */
function compareBox(status: SkillNodeStatus): HTMLElement {
  const box = el('div', 'skill-detail-compare');
  const current = el('div', 'skill-compare is-current');
  current.append(el('span', 'skill-compare-title', '현재'));
  if (status.learned) for (const row of skillValueRows(status.node.id, status.level)) {
    const line = el('div', 'skill-compare-row');
    line.append(el('span', 'skill-compare-label', row.label), el('b', 'skill-compare-value', row.value));
    current.append(line);
  } else current.append(el('span', 'skill-compare-empty', '미습득'));
  const next = el('div', 'skill-compare is-next');
  next.append(el('span', 'skill-compare-title', status.maxed ? '최대 레벨' : '다음 레벨'));
  if (status.maxed) next.append(el('span', 'skill-compare-empty', `Lv.${status.level}`));
  else for (const row of skillValueRows(status.node.id, status.level + 1)) {
    const line = el('div', 'skill-compare-row');
    line.append(el('span', 'skill-compare-label', row.label), el('b', 'skill-compare-value', row.value));
    next.append(line);
  }
  box.append(current, el('div', 'skill-compare-arrow', '»'), next);
  return box;
}

/** 장착/해제 · `SP 1 투자` 두 버튼. 패시브는 장착이 없어 투자 버튼 하나다. */
function detailActions(ui: Interface, node: SkillTreeNode, status: SkillNodeStatus): HTMLElement {
  const save = ui.world.save;
  const row = el('div', 'skill-detail-actions');
  if (!node.passive) {
    const equipped = save.quickSlots.includes(node.id as SkillId);
    const equip = el('button', 'skill-detail-equip', equipped ? '장착 해제' : '장착');
    equip.type = 'button';
    equip.disabled = !status.learned;
    equip.title = !status.learned ? 'SP를 투자해 먼저 습득해야 합니다' : equipped ? '스킬 원에서 해제합니다' : '필드의 스킬 원에 장착합니다';
    if (equipped) equip.classList.add('is-equipped');
    equip.onclick = () => toggleEquip(ui, node.id as SkillId);
    row.append(equip);
  }
  const invest = el('button', 'skill-detail-invest', status.maxed ? '최대 레벨' : 'SP 1 투자');
  invest.type = 'button';
  invest.disabled = !status.canInvest;
  invest.title = status.reason || 'SP 1을 투자해 이 스킬을 올립니다';
  if (status.canInvest) invest.classList.add('is-ready');
  invest.setAttribute('aria-disabled', String(!status.canInvest));
  invest.onclick = () => investOne(ui, node.id);
  row.append(invest);
  return row;
}

function investOne(ui: Interface, id: SkillSelection): void {
  if (ui.world.paused || ui.market.busy || ui.market.sync.locked) { ui.message('동기화 중에는 스킬에 투자할 수 없습니다. 잠시 후 다시 시도하세요.'); return; }
  const before = totalStats(ui.world.save).health;
  const result = investSkillPoint(ui.world.save, id);
  if (result.ok) {
    // 패시브(강인한 육체)로 최대 체력이 올랐으면 지금 체력도 함께 올린다 — 스킬북이 하던 규칙 그대로.
    ui.world.player.hp += totalStats(ui.world.save).health - before;
    ui.world.save.health = ui.world.player.hp;
    ui.world.onChange();
    // 사냥 중에는 창을 다시 그리지 않는다(`quietWhileHunting`) — 투자 결과는 여기서 바로 반영한다.
    ui.renderModal();
  }
  ui.message(result.message);
}

function toggleEquip(ui: Interface, id: SkillId): void {
  const save = ui.world.save;
  if (save.quickSlots.includes(id)) {
    if (ui.world.paused || ui.market.busy || ui.market.sync.locked) { ui.message('동기화 중에는 스킬을 해제할 수 없습니다. 잠시 후 다시 시도하세요.'); return; }
    const result = unequipSkill(save, id);
    ui.message(`${skillNameOf(id)}: ${result.message}`);
    if (result.ok) { ui.world.onChange(); ui.renderModal(); }
    return;
  }
  if (!save.learned.includes(id)) { ui.message('SP를 투자해 스킬을 습득하면 장착할 수 있습니다.'); return; }
  ui.chooseSkill(id);
}

/**
 * 사냥 중 레벨업으로 달라지는 숫자만 다시 쓴다 (A-3, 2026-11-25 스킬 창 스크롤 개선).
 *
 * 이 창은 이제 사냥 중에 다시 그리지 않는다(`MODALS.skills.quietWhileHunting`) — 매 처치마다 창 내용을
 * 통째로 새로 만들면 스크롤 중이던 `.skill-tree`가 교체되어 관성 스크롤이 끊긴다. 그 대신 창을 열어 둔 채
 * 레벨이 오르면 `SP`가 낡은 값으로 남으므로, `tick()`이 매 프레임 **값이 다를 때만** 글자·잠금 상태를 고친다.
 *
 * 레벨업이 바꾸는 것은 `SP 보유량`과 그에 따른 `투자 가능` 여부뿐이다(누적 투자 SP·선행 레벨은 투자로만 바뀐다).
 * 비교가 먼저라 대개는 아무것도 쓰지 않고 끝난다.
 */
export function patchSkillLive(ui: Interface): void {
  const dialog = ui.modal?.querySelector<HTMLElement>('.modal-dialog');
  const tree = dialog?.querySelector<HTMLElement>('.skill-tree');
  if (!dialog || !tree) return;
  const save = ui.world.save, job = jobOrDefault(save.job);
  const ledger = spLedger(save);
  const nodes = skillTreeFor(job);
  const statuses = new Map(nodes.map(node => [node.id, skillNodeStatus(save, node)]));

  const summary = spSummary(save);
  writeWhenDifferent(dialog.querySelector<HTMLElement>('.skill-sp-value'), String(summary.available));
  const pill = dialog.querySelector<HTMLElement>('.skill-sp');
  if (pill) {
    if (pill.title !== summary.title) pill.title = summary.title;
    const label = `스킬 포인트 ${summary.available}`;
    if (pill.getAttribute('aria-label') !== label) pill.setAttribute('aria-label', label);
  }

  // `NodeList`는 tsconfig의 `lib`(ES2022·DOM)에서 이터러블이 아니므로 인덱스로 돈다.
  const rows = tree.querySelectorAll('.skill-tier');
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex] as HTMLElement;
    const tier = Number(row.dataset.tier);
    if (!(tier >= 1 && tier <= tierCountFor(job))) continue;
    const inTier = nodes.filter(node => node.tier === tier);
    writeWhenDifferent(row.querySelector('.skill-tier-count'),
      `${inTier.filter(node => statuses.get(node.id)?.learned).length}/${inTier.length}`);
    if (tier > 1) {
      const gate = tierGate(tier);
      const invested = row.querySelector('.skill-tier-sp');
      writeWhenDifferent(invested, `투자 ${Math.min(ledger.spent, gate.minInvestedSp)}/${gate.minInvestedSp} SP`);
      invested?.classList.toggle('is-met', ledger.spent >= gate.minInvestedSp);
    }
    const buttons = row.querySelectorAll('.skill-node');
    for (let buttonIndex = 0; buttonIndex < buttons.length; buttonIndex++) {
      const button = buttons[buttonIndex] as HTMLElement;
      const id = button.dataset.skill as SkillSelection | undefined;
      const node = nodes.find(item => item.id === id);
      const status = id ? statuses.get(id) : undefined;
      if (!node || !status) continue;
      const equipped = !node.passive && save.quickSlots.includes(node.id as SkillId);
      const classes = skillNodeClasses(node, status, ui.skillSelected === node.id, equipped);
      if (button.className !== classes) button.className = classes;
      const level = button.querySelector('.skill-node-level');
      writeWhenDifferent(level, `${status.level}/${10}`);
      level?.classList.toggle('is-locked', !status.learned);
      const label = skillNodeLabel(node, status, equipped);
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
    }
  }

  // 상세 패널의 `SP 1 투자`는 보유 SP가 생기는 순간 열린다 — 레벨업이 바꾸는 유일한 단추다.
  const detail = dialog.querySelector('.skill-detail') as HTMLElement | null;
  const selected = detail?.dataset.skill as SkillSelection | undefined;
  const node = selected ? nodes.find(item => item.id === selected) : undefined;
  const status = node ? statuses.get(node.id) : undefined;
  const invest = detail?.querySelector('.skill-detail-invest') as HTMLButtonElement | null;
  if (status && invest) {
    writeWhenDifferent(invest, status.maxed ? '최대 레벨' : 'SP 1 투자');
    invest.disabled = !status.canInvest;
    const title = status.reason || 'SP 1을 투자해 이 스킬을 올립니다';
    if (invest.title !== title) invest.title = title;
    invest.classList.toggle('is-ready', status.canInvest);
    const aria = String(!status.canInvest);
    if (invest.getAttribute('aria-disabled') !== aria) invest.setAttribute('aria-disabled', aria);
  }
}
