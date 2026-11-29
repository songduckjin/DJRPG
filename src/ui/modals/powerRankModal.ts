/**
 * 전투력 랭킹 창 — 레일 A안의 네 번째 자리(2026-11-29).
 *
 * 서버 표(`djrpg_power_records`)에는 **서버가 세이브에서 계산한 현재 전투력**이 캐릭터(`account_id`+`slot`)별로
 * 한 줄씩 있다(이벤트 버프 제외, `server/power-record.mjs`). 이 창은 그 표를 그린다 — 상위 10줄 + 내 순위 고정
 * 바 + 집계 시각·참가자 수. 조회는 `POST /api/power`(`src/game/powerRankLive.ts`, 10초 캐시).
 *
 * 세이브는 게임 안에서 최대 10초(autoSaveMaxDelay)마다 저장되므로, 창을 열 때 **먼저 저장을 보내고** 조회한다
 * (`flushIfDirty` — 보낼 것이 없으면 네트워크를 쓰지 않는다). 그래도 마지막 저장 이후의 변화(최대 10초)는
 * 표에 없을 수 있어, 안내줄이 "세이브가 저장될 때 갱신"을 밝힌다. 《내 전투력》은 화면과 같은 식
 * (`combatPower(totalStats(save, 0))` — 버프 제외)으로 계산해 표의 값과 같은 눈금을 쓴다.
 */
import type { Interface } from '../interface';
import { powerRankLiveFor, type PowerData, type PowerRankLive, type PowerRankRecord } from '../../game/powerRankLive';
import { combatPower } from '../../game/power';
import { totalStats } from '../../game/items';

const JOB_NAMES: Record<string, string> = { warrior: '전사', archer: '궁수', mage: '마법사' };
const jobLabel = (job?: string): string => JOB_NAMES[job ?? 'warrior'] ?? '전사';
const levelLabel = (record: PowerRankRecord): string => `${jobLabel(record.job)} Lv.${record.level ?? 1}`;
const powerText = (value: number): string => Math.max(0, Math.round(value)).toLocaleString('ko-KR');
/** `18:31 집계` — 서버가 준 시각을 이 기기의 시간대로 적는다. */
const clockText = (now: number): string => {
  const date = new Date(Number.isFinite(now) && now > 0 ? now : Date.now());
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

function text(tag: string, value: string, className = ''): HTMLElement {
  const element = document.createElement(tag); element.textContent = value; if (className) element.className = className; return element;
}

/** 내 캐릭터의 지금 전투력 — 서버와 같은 식·같은 조건(버프 제외)이라 표의 숫자와 같은 눈금이다. */
const myPower = (ui: Interface): number => combatPower(totalStats(ui.world.save, 0));

export function renderPowerRank(ui: Interface, dialog: HTMLElement): void {
  const live = powerRankLiveFor(ui);
  const section = document.createElement('section');
  section.className = 'utility-content power-rank';
  dialog.append(section);
  draw(section, ui, live);
  // 10초 캐시가 살아 있으면 그 값으로 바로 그린다 — 창을 닫았다 열어도 요청이 없다.
  if (live.fresh) return;
  void (async () => {
    // 랭킹은 세이브가 저장될 때 갱신된다 — 먼저 저장을 보내고(보낼 것이 없으면 그냥 통과) 조회한다.
    await ui.market.sync.flushIfDirty().catch(() => false);
    await live.load();
    if (!section.isConnected) return;
    section.replaceChildren();
    draw(section, ui, live);
  })();
}

/** 표 한 벌 — 값이 도착하면 이 함수만 다시 돈다(창틀·스크롤은 그대로). */
function draw(section: HTMLElement, ui: Interface, live: PowerRankLive): void {
  const data: PowerData | undefined = live.data;
  const standing = data?.standing;
  const top = standing?.top ?? [];
  const mine = standing?.mine;

  const meta = document.createElement('div');
  meta.className = 'power-rank-meta';
  meta.append(
    text('span', standing ? `참가자 ${standing.total.toLocaleString('ko-KR')}명` : '참가자 —'),
    text('span', data ? `${clockText(data.now)} 집계` : '집계 중')
  );
  section.append(meta);

  const heading = document.createElement('div');
  heading.className = 'power-rank-heading';
  heading.setAttribute('aria-hidden', 'true');
  for (const label of ['순위', '모험가', '직업', '전투력']) heading.append(text('span', label));
  section.append(heading);

  const table = document.createElement('div');
  table.className = 'power-rank-table';
  table.setAttribute('role', 'table');
  table.setAttribute('aria-label', '전투력 순위');
  for (let index = 0; index < 10; index++) {
    const rank = index + 1;
    const entry = top.find(row => row.rank === rank);
    table.append(rankRow(rank, entry, mine));
  }
  section.append(table);
  section.append(ownBar(ui, live, mine));

  const notes: string[] = [`캐릭터 전투력 기준 · 같은 전투력은 먼저 도달한 모험가 순 · 값은 세이브가 저장될 때 갱신됩니다(게임 내 최대 10초).`];
  if (live.error) notes.unshift(`순위 서버에 연결하지 못했습니다.${standing ? ' 마지막으로 받은 순위입니다.' : ''}`);
  else if (live.loading && !standing) notes.unshift('서버 순위를 불러오는 중입니다.');
  else if (!live.data && !live.error) notes.unshift('서버 순위를 불러오는 중입니다.');
  if (standing && standing.total > 0 && standing.total < 3) notes.push('아직 참가자가 적습니다 — 첫 기록의 주인공이 되어 보세요.');
  section.append(text('p', notes.join(' '), 'dungeon-rank-note power-rank-note'));
}

/** 한 줄 — 1~3위는 금·은·동 배지, 빈 줄은 던전 표와 같은 `기록 없음`. */
function rankRow(rank: number, entry: PowerRankRecord | undefined, mine?: PowerRankRecord): HTMLElement {
  const line = document.createElement('div');
  line.className = `power-rank-row${entry ? '' : ' is-empty'}${entry && mine?.rank === rank ? ' is-mine' : ''}`;
  line.setAttribute('role', 'row');
  const number = document.createElement('span');
  number.className = 'power-rank-no';
  if (rank <= 3 && entry) number.dataset.medal = String(rank);
  number.append(text('b', String(rank)));
  line.append(
    number,
    text('span', entry?.name ?? '기록 없음', 'power-rank-name'),
    text('span', entry ? levelLabel(entry) : '—', 'power-rank-job'),
    text('span', entry ? powerText(entry.power) : '—', 'power-rank-power')
  );
  if (entry) {
    line.dataset.job = entry.job ?? 'warrior';
    line.setAttribute('aria-label', `${rank}위 ${entry.name}, ${jobLabel(entry.job)} ${entry.level ?? 1}레벨, 전투력 ${powerText(entry.power)}`);
  } else {
    line.setAttribute('aria-label', `${rank}위 기록 없음`);
  }
  return line;
}

/** 《내 순위》 고정 바 — 순위·이름·직업/레벨·내 전투력. 기록이 없으면 지금 전투력만 보여 준다. */
function ownBar(ui: Interface, live: PowerRankLive, mine?: PowerRankRecord): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'dungeon-own-rank power-own-rank';
  if (live.guest) {
    bar.append(text('span', '게스트는 순위에 기록되지 않습니다. 정식 계정으로 로그인하면 내 기록이 올라갑니다.', 'power-own-guest'));
    return bar;
  }
  const power = mine?.power ?? myPower(ui);
  bar.append(
    text('span', '내 순위', 'power-own-label'),
    text('strong', mine?.rank ? `${mine.rank}위` : '기록 없음', 'power-own-place'),
    text('span', mine ? `${mine.name} · ${levelLabel(mine)}` : `아직 서버에 기록되지 않았습니다 · 내 전투력 ${powerText(power)}`, 'power-own-name'),
    text('span', `${powerText(power)}`, 'power-own-power')
  );
  return bar;
}
