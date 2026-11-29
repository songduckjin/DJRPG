/**
 * 전투력 랭킹의 서버 사본 (2026-11-29).
 *
 * 값은 클라이언트가 보낸 전투력이 아니라 **서버가 세이브에서 계산한 현재 전투력**이다 — 표(`djrpg_power_records`)는
 * 세이브 flush가 채우고(`server/power-record.mjs`), 이 창은 그 표를 읽기만 한다(`POST /api/power`).
 *
 * 열 때마다 조회하지 않는다: `DefenseLive`와 같은 10초 캐시를 두고, 창을 다시 열면 그 값을 먼저 그린 뒤
 * (값이 낡았을 때만) 새로 읽는다. `Interface` 하나에 `PowerRankLive` 하나를 `WeakMap`으로 들고 있어
 * 캐릭터를 바꿔도 같은 창·같은 캐시를 쓴다(창을 닫았다 열어도 10초 안이면 요청이 없다).
 */
import { apiHeaders, isOutdatedResponse, reloadForNewVersion } from './appVersion';
import type { SaveSync } from './sync';

export type PowerRankRecord = {
  rank?: number; name: string; job?: string; level?: number;
  power: number; reachedAt: number; updatedAt?: number; mine?: boolean;
};
export type PowerStanding = { top: PowerRankRecord[]; mine?: PowerRankRecord; total: number };
export type PowerData = { standing: PowerStanding; guest: boolean; recorded: number; slot?: number; now: number };
/** 서버 순위를 이만큼은 그대로 쓴다(창을 닫았다 열어도 10초 안이면 요청이 없다). */
const freshSeconds = 10;

export class PowerRankLive {
  data?: PowerData;
  error = '';
  loading = false;
  loadedAt = 0;
  private loadPromise?: Promise<void>;
  constructor(readonly sync: SaveSync) {}
  get guest(): boolean { return this.sync.session.guest; }
  get fresh(): boolean { return !!this.data && Date.now() - this.loadedAt < freshSeconds * 1000; }
  /** 서버 순위를 불러온다. 실패는 `error`로 남기고 화면은 마지막 값을 그대로 둔다(던전·방어전과 같다). */
  load(force = false): Promise<void> {
    if (!force && this.fresh) return Promise.resolve();
    if (this.loadPromise) return this.loadPromise;
    this.loading = true;
    this.loadPromise = (async () => {
      try {
        const response = await fetch('/api/power', {
          method: 'POST', headers: apiHeaders({ Authorization: `Bearer ${this.sync.session.token}` }),
          body: JSON.stringify({ action: 'list' }), signal: AbortSignal.timeout(15000)
        });
        const data = await response.json();
        if (!response.ok) {
          if (isOutdatedResponse(response.status, data.code, data.expected)) reloadForNewVersion();
          throw Object.assign(new Error(data.error ?? '순위 서버에 연결하지 못했습니다.'), { code: data.code, status: response.status });
        }
        this.data = data as PowerData;
        this.loadedAt = Date.now();
        this.error = '';
      } catch (error) {
        this.error = error instanceof Error ? error.message : String(error);
      } finally {
        this.loading = false;
        this.loadPromise = undefined;
      }
    })();
    return this.loadPromise;
  }
}

/**
 * `Interface` 하나에 하나 — `WeakMap`이라 창을 닫아도 따라다니지 않는다.
 *
 * `mountPowerRankLive`로 `Interface`에 필드를 더하지 않는 이유: PR #406이 만든 `interface.ts`를 아이콘 한 줄
 * 말고는 건드리지 않기 위해서다(충돌 방지). 화면은 이 함수로 같은 인스턴스를 다시 받는다.
 */
const lives = new WeakMap<object, PowerRankLive>();

export function powerRankLiveFor(owner: object & { market: { sync: SaveSync } }): PowerRankLive {
  let live = lives.get(owner);
  if (!live) { live = new PowerRankLive(owner.market.sync); lives.set(owner, live); }
  return live;
}
