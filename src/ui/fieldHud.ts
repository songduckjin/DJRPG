/**
 * 전장 공통 HUD (2026-11-29, 「전장 HUD v2」).
 *
 * 끝없는 던전(`ui/dungeonField.ts`)과 무한 방어전(`ui/defenseField.ts`)은 같은 뼈대를 쓰는데, 예전에는
 * 두 파일이 마크업 문자열·클래스·프레임마다의 DOM 조회를 **따로** 들고 있었다. 이 모듈 하나가 그 몫을
 * 맡는다 — 마크업 생성, 값 갱신(층·웨이브·칩·HP), 장착 스킬의 쿨타임 칸, `?` 도움말 패널까지.
 *
 * 배치의 우선순위(시안 `downloads/djrpg_ui_20261129/dungeon_hud_after_390.png`):
 *   ① HP 바 20px가 패널 **맨 위**  ② 상태는 칩 한 줄(`WAVE 1/3`·`처치 0/7`·`86초`)
 *   ③ 장착한 스킬만 — 없으면 `+ 스킬 장착` 1칸  ④ 9px 안내문은 `?` 패널로 옮겼다.
 * 상단 `나가기`는 무채색 40px로 낮춰 `층`·`WAVE`가 먼저 읽히게 한다(CSS: `dungeon.css`).
 */
import { skills, type SkillId } from '../game/skills';
import { cooldowns } from '../game/world';
import { setSkillIcon } from './skillArtwork';

/** 전장 상태 칩 하나 — `muted`는 시간·금화처럼 판단에 직접 쓰이지 않는 값(흐린 글자). */
export interface FieldHudChip { key: string; text: string; muted?: boolean }

export interface FieldHudSpec {
  /** 상단 작은 글자 — `끝없는 던전`, `무한 방어전`. */
  title: string;
  /** 제목 뒤에 붙는 상태(`· 일반`) — 무한 방어전만 쓴다. `setKind`로 바뀐다. */
  kind?: string;
  /** 상단 큰 글자 — `제 1 층`, `WAVE 1`. */
  heading: string;
  /** 칩 줄(2~4개). */
  chips: FieldHudChip[];
  /** `?` 패널에 들어갈 안내문(예전 하단 9px 캡션). */
  help: string[];
}

/** HUD를 화면에 붙일 때 넘기는 것 — 어떤 칩을 매 프레임 갱신할지만 알려 준다(나머지는 마크업이 들고 있다). */
export interface FieldHudBinding { chips?: readonly { key: string }[] }

/** 화면에 붙은 HUD 하나 — 값을 바꾸는 일만 한다(마크업은 `fieldHudMarkup`). */
export class FieldHud {
  /** 상단 `나가기` — 각 전장이 자기 정리(`cleanup`)를 붙인다. */
  readonly leave: HTMLButtonElement;
  private readonly heading: HTMLElement;
  private readonly kind?: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpLabel: HTMLElement;
  private readonly chips = new Map<string, HTMLElement>();
  private readonly skillCells: { id: SkillId; cell: HTMLElement; cd: HTMLElement; mask: HTMLElement }[] = [];
  private readonly help: HTMLButtonElement;
  private readonly helpPanel: HTMLElement;
  private readonly note: HTMLElement | null;
  private noteTimer = 0;

  constructor(private readonly root: HTMLElement, binding: FieldHudBinding = {}, slots: readonly (SkillId | null)[] = []) {
    this.leave = root.querySelector<HTMLButtonElement>('.dungeon-field-leave')!;
    this.heading = root.querySelector<HTMLElement>('[data-hud-heading]')!;
    this.kind = root.querySelector<HTMLElement>('[data-hud-kind]') ?? undefined;
    this.hpFill = root.querySelector<HTMLElement>('.dungeon-hp i')!;
    this.hpLabel = root.querySelector<HTMLElement>('.dungeon-hp span')!;
    for (const chip of binding.chips ?? []) {
      const node = root.querySelector<HTMLElement>(`[data-chip="${chip.key}"]`);
      if (node) this.chips.set(chip.key, node);
    }
    this.help = root.querySelector<HTMLButtonElement>('.field-hud-help')!;
    this.helpPanel = root.querySelector<HTMLElement>('.field-hud-help-panel')!;
    this.note = root.querySelector<HTMLElement>('.field-hud-note');
    // `?` — 안내문은 전투 중 늘 띄워 두지 않고, 물을 때만 연다(전장이 그만큼 더 보인다).
    this.help.onclick = () => {
      const open = this.helpPanel.hidden;
      this.helpPanel.hidden = !open;
      this.help.setAttribute('aria-expanded', String(open));
      if (open) this.hideNote();
    };
    this.mountSkills(slots);
  }

  /**
   * 장착 스킬 칸 — 장착된 스킬만 그린다(예전에는 빈 칸 `빈 슬롯`을 세 번 그렸다).
   * 하나도 장착하지 않았으면 `+ 스킬 장착` 한 칸으로 안내한다.
   */
  private mountSkills(slots: readonly (SkillId | null)[]): void {
    const host = this.root.querySelector<HTMLElement>('.dungeon-auto-skills');
    if (!host) return;
    host.replaceChildren();
    this.skillCells.length = 0;
    for (const id of slots) {
      if (!id) continue;
      const cell = document.createElement('div');
      cell.className = 'dungeon-auto-skill';
      cell.dataset.skill = id;
      const icon = document.createElement('i');
      setSkillIcon(icon, id);
      const mask = document.createElement('b');
      mask.className = 'dungeon-auto-skill-mask';
      const cd = document.createElement('em');
      cd.className = 'dungeon-auto-skill-cd';
      icon.append(mask, cd);
      const name = document.createElement('span');
      name.textContent = skills[id].name;
      cell.append(icon, name);
      host.append(cell);
      this.skillCells.push({ id, cell, cd, mask });
    }
    if (this.skillCells.length) return;
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'field-hud-add';
    add.textContent = '+ 스킬 장착';
    add.setAttribute('aria-label', '스킬 장착 — 메인 화면의 스킬 칸에서 장착합니다');
    add.title = '메인 화면의 스킬 칸에서 장착합니다';
    // 전투 중 모달을 열면 상단 `cleanup`이 판을 끝내므로(관찰자), 여기서는 짧은 안내만 띄운다.
    add.onclick = () => this.showNote('스킬은 메인 화면 오른쪽 아래 스킬 칸에서 장착합니다.');
    host.append(add);
  }

  /** 전장 위 짧은 안내 — 토스트(`z-index 20`)는 전장 레이어(30) 밑에 가려 쓸 수 없다. */
  private showNote(text: string): void {
    if (!this.note) return;
    this.note.textContent = text;
    this.note.hidden = false;
    this.helpPanel.hidden = true;
    this.help.setAttribute('aria-expanded', 'false');
    window.clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => { this.note!.hidden = true; }, 2800);
  }

  private hideNote(): void {
    if (!this.note) return;
    window.clearTimeout(this.noteTimer);
    this.note.hidden = true;
  }

  /** 장착한 스킬 목록이 바뀌었을 때(판을 다시 시작할 때) 다시 그린다. */
  setSkills(slots: readonly (SkillId | null)[]): void { this.mountSkills(slots); }

  setHeading(text: string): void { this.heading.textContent = text; }

  setKind(text: string): void { if (this.kind) this.kind.textContent = text; }

  setChip(key: string, text: string): void {
    const node = this.chips.get(key);
    if (node) node.textContent = text;
  }

  /** HP 바 — 폭은 비율, 글자는 `HP 103 / 140`. 0 이하로는 내려가지 않는다. */
  setHp(hp: number, max: number): void {
    const safe = Math.max(0, hp);
    this.hpFill.style.width = `${max > 0 ? Math.min(1, safe / max) * 100 : 0}%`;
    this.hpLabel.textContent = `HP ${Math.ceil(safe)} / ${max}`;
  }

  /** 장착 스킬의 남은 쿨타임 — 칸마다 어두운 마스크를 걷고 초를 적는다(매 프레임). */
  tickSkills(world: { cooldown: Partial<Record<SkillId, number>> }): void {
    for (const cell of this.skillCells) {
      const total = Math.max(.001, cooldowns[cell.id] ?? 1);
      const left = Math.max(0, world.cooldown[cell.id] ?? 0);
      const ratio = Math.min(1, left / total);
      cell.cell.classList.toggle('is-cooling', left > 0);
      cell.cd.textContent = left > 0 ? (left >= 10 ? String(Math.ceil(left)) : left.toFixed(1)) : '';
      cell.mask.style.transform = `scaleY(${ratio})`;
    }
  }
}

/** 전장 HUD 마크업 — 두 전장이 `field.innerHTML` 안에 그대로 넣는다. */
export function fieldHudMarkup(spec: FieldHudSpec): string {
  const title = `${spec.title}${spec.kind === undefined ? '' : ` · <span data-hud-kind>${spec.kind}</span>`}`;
  return `<header class="dungeon-field-hud"><div><small>${title}</small><strong data-hud-heading>${spec.heading}</strong></div><button type="button" class="dungeon-field-leave">나가기</button></header><footer class="dungeon-battle-hud"><div class="dungeon-hp" role="progressbar" aria-label="내 체력"><i></i><span></span></div><div class="field-hud-chips">${spec.chips.map(chip => `<span class="fx-chip${chip.muted ? ' is-muted' : ''}" data-chip="${chip.key}">${chip.text}</span>`).join('')}</div><div class="field-hud-foot"><div class="dungeon-auto-skills"></div><button type="button" class="field-hud-help" aria-expanded="false" aria-label="전투 도움말" title="전투 도움말">?</button></div><div class="field-hud-help-panel" role="note" hidden>${spec.help.map(line => `<p>${line}</p>`).join('')}</div><div class="field-hud-note" role="status" hidden></div></footer>`;
}
