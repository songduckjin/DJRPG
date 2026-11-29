/**
 * 전투력 랭킹 창 — 레일 A안의 네 번째 자리(2026-11-29).
 *
 * 랭킹 자체는 송정심 님 측 서버·화면 PR이 맡는다(`powerRank`는 그때 합의한 가칭 키다). 이 창은 그 PR을
 * 붙이기 전까지 **에러 없이 열리는 빈 자리**다 — 버튼을 눌렀는데 아무 일도 없거나 콘솔이 터지면 안 되므로
 * `MODALS.powerRank`가 이 함수를 그린다.
 *
 * 붙일 때는 이 파일 하나만 바꾸면 된다: 서버 랭킹 조회를 `load`에 달고, `renderPowerRank`가 순위 표를
 * 그리게 한다(`modals/dungeonModal.ts`의 `renderDungeonRanking`과 같은 뼈대를 쓰면 된다).
 * 아이콘도 그때 전용 에셋(왕관·월계관 등)으로 바꾼다 — 지금은 `utility_achievements.png`(트로피) 임시다.
 */
import type { Interface } from '../interface';

export function renderPowerRank(_ui: Interface, dialog: HTMLElement): void {
  const section = document.createElement('section');
  section.className = 'utility-content power-rank';
  const notice = document.createElement('p');
  notice.className = 'utility-note';
  notice.textContent = '전투력 랭킹을 준비하고 있습니다. 순위는 서버가 집계한 전투력 기준으로 열립니다.';
  section.append(notice);
  dialog.append(section);
}
