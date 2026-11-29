/**
 * `더보기` 서랍과 집계 빨간 점 (2026-11-29, 레일 A안).
 *
 * 레일을 4개로 줄이면서 `공지사항`·`보상`·`업적`·`설정`이 한 겹 뒤로 들어갔다. 그 대가로 생기는 두 가지를
 * 이 모듈이 맡는다.
 *  ① 서랍 열고 닫기 — 바깥을 누르면, Esc를 누르면, 서랍 안의 창을 열면 닫는다.
 *  ② 집계 점 — 공지 `NEW`·보상·업적 중 하나라도 새 소식이 있으면 `더보기` 버튼에 빨간 점을 켠다.
 *     점이 없으면 숨은 공지를 아무도 모르게 된다(설계안 1.5).
 *
 * 마크업은 `interface.ts`의 `railMarkup()`이 초기 셸에 함께 그린다 — `data-modal` 일괄 위임이 붙으려면
 * 서랍이 처음부터 DOM에 있어야 하기 때문이다.
 */
import type { Interface } from './interface';
import { hasUnreadNotices } from '../game/notices';

const TOGGLE = '[data-rail-drawer]';
const PANEL = '[data-rail-panel]';

/** 서랍이 열려 있는가. */
export function railDrawerOpen(ui: Interface): boolean {
  const panel = ui.root.querySelector<HTMLElement>(PANEL);
  return !!panel && !panel.hidden;
}

/** 서랍을 닫는다 — 창을 열 때·바깥을 누를 때·Esc에서 부른다. 없으면 조용히 지나간다(테스트 등). */
export function closeRailDrawer(ui: Interface): void {
  const panel = ui.root.querySelector<HTMLElement>(PANEL);
  const toggle = ui.root.querySelector<HTMLElement>(TOGGLE);
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  toggle?.setAttribute('aria-expanded', 'false');
}

/** `더보기` 버튼 — 열려 있으면 닫고, 닫혀 있으면 연다. */
export function toggleRailDrawer(ui: Interface): void {
  const panel = ui.root.querySelector<HTMLElement>(PANEL);
  const toggle = ui.root.querySelector<HTMLElement>(TOGGLE);
  if (!panel) return;
  const open = panel.hidden;
  panel.hidden = !open;
  toggle?.setAttribute('aria-expanded', String(open));
}

/**
 * `더보기` 버튼의 집계 점 — 읽지 않은 공지(`NEW`)나 보상·업적의 새 소식 점 중 하나라도 켜져 있으면 켠다.
 * 각 항목의 점·뱃지는 지금도 자기 자리(서랍 타일)에 그대로 있어서, 서랍을 열면 무엇 때문인지 보인다.
 */
export function refreshRailDot(ui: Interface): void {
  // 테스트처럼 `querySelector`가 없는 최소 루트에서도 조용히 지나간다(점이 없으면 할 일도 없다).
  const dot = ui.root.querySelector?.<HTMLElement>('[data-rail-dot]');
  if (!dot) return;
  const unread = hasUnreadNotices(ui.notices ?? [], ui.noticeSeen);
  let ready = false;
  ui.root.querySelectorAll<HTMLElement>('[data-utility-dot]').forEach(item => { if (!item.hidden) ready = true; });
  dot.hidden = !(unread || ready);
}
