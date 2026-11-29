import {apiHeaders,isOutdatedResponse,reloadForNewVersion} from './appVersion';
import {recordDungeonClear} from './dungeonProgress';
import type {SaveSync} from './sync';
import type {Interface} from '../ui/interface';
import type {DungeonBattleSummary} from './dungeon/battle';
export type DungeonRecord={rank?:number;name:string;clearedFloor:number;clearedAt:number;mine?:boolean};
export type DungeonStanding={top:DungeonRecord[];mine?:DungeonRecord;total:number};
export type DungeonData={standing:DungeonStanding;guest:boolean;recorded:number;now:number};
/** `start`가 돌려주는 도전 한 건 — 서버 시각과 **시드**(작업 211). 클라이언트는 이 시드로 전투를 돌린다.
 *  `pending`이면 서버가 아직 기록되지 않은 이전 층 클리어의 도전 기록을 지키고 있다는 뜻이다(2026-11-29). */
export type DungeonStart={floor:number;startedAt:number;seed:number;pending?:boolean;pendingFloor?:number};
/** 서버가 내려준 순위를 이만큼은 그대로 쓴다(탭을 열 때마다 다시 부르지 않는다). */
const freshSeconds=10;
/** 마지막 클리어 요약을 담아 두는 세션 저장 키(새로고침 후 순위 재전송용). */
const clearKey='djrpg.dungeon.clear';
/**
 * 던전 순위의 서버 사본. 기록은 클라이언트가 보낸 층이 아니라 **계정 세이브에 저장된 최고층**에서
 * 서버가 다시 읽으므로, 먼저 저장을 확인한 뒤(`submit`) 기록을 요청한다.
 *
 * 작업 211: 층에 들어갈 때 서버가 시드를 주고(`begin`), 클리어하면 그 전투의 결과 요약(스텝 수·남은 체력·
 * digest)을 `submit`에 실어 보낸다. 서버는 같은 시드로 다시 돌려 그 층을 깰 수 있는지와 요약이 맞는지
 * 확인하므로, 시간만 흘려보내고 submit하는 요청은 통과하지 못한다.
 */
export class DungeonLive {
  data?:DungeonData;
  error='';
  loading=false;
  loadedAt=0;
  private loadPromise?:Promise<void>;
  /** 마지막으로 클리어한 층의 전투 요약 — 순위 전송이 실패했을 때 다시 보낼 수 있게 들고 있는다. */
  private lastClear?:{floor:number;summary:DungeonBattleSummary};
  /** 지금 전송 중인 클리어. 다음 층 `begin`이 이 전송보다 먼저 서버에 닿으면 도전 기록(시드)을 덮어써
   *  클리어가 `DUNGEON_NOT_STARTED`로 사라진다 — 그래서 `begin`은 이 전송이 끝난 뒤에 시드를 받는다(2026-11-29). */
  private submitting?:{floor:number;promise:Promise<boolean>};
  constructor(readonly sync:SaveSync){
    // 새로고침해도 같은 탭이면 마지막 요약을 되살린다 — 전송이 실패한 클리어를 순위 탭에서 다시 보낼 수 있게.
    try{
      const raw=typeof sessionStorage==='undefined'?null:sessionStorage.getItem(clearKey);
      const saved=raw?JSON.parse(raw) as {floor?:unknown;summary?:DungeonBattleSummary}:null;
      if(saved&&Number.isInteger(Number(saved.floor))&&saved.summary&&typeof saved.summary==='object')this.lastClear={floor:Number(saved.floor),summary:saved.summary};
    }catch{}
  }
  /** 그 층의 전투 요약을 들고 있는지 — 없으면 순위 재전송을 시도하지 않는다(서버가 요약을 요구한다). */
  hasClear(floor:number):boolean{return this.lastClear?.floor===floor;}
  get guest():boolean{return this.sync.session.guest;}
  get fresh():boolean{return !!this.data&&Date.now()-this.loadedAt<freshSeconds*1000;}
  private async request(action:string,extra:Record<string,unknown>={}):Promise<DungeonData>{
    const response=await fetch('/api/dungeon',{method:'POST',headers:apiHeaders({Authorization:`Bearer ${this.sync.session.token}`}),body:JSON.stringify({action,...extra}),signal:AbortSignal.timeout(15000)});
    const data=await response.json();
    if(!response.ok){if(isOutdatedResponse(response.status,data.code,data.expected))reloadForNewVersion();throw Object.assign(new Error(data.error??'던전 순위에 연결하지 못했습니다.'),{code:data.code,status:response.status});}
    if(action!=='start'){this.data=data;this.loadedAt=Date.now();this.error='';}
    return data;
  }
  /** 층에 들어갈 때 서버에서 시드·시작 시각을 받는다 — 서버는 이 시각과 시드로 클리어를 검증한다(작업 209·210).
   *  게스트·네트워크 실패면 `undefined`를 주고, 화면은 로컬 시드로 전투를 돌린다(그 기록은 서버가 확인하지 못한다). */
  async begin(floor:number):Promise<DungeonStart|undefined>{
    if(this.guest)return undefined;
    // 이전 층 클리어를 먼저 서버에 올린 뒤 다음 층 도전을 시작한다 — 순서가 뒤집히면 도전 기록이 덮여
    // 클리어가 사라진다(2026-11-29). 전송이 오래 걸리면 `start`의 `pending` 응답이 나머지를 맡는다.
    await this.settleSubmit(floor);
    for(let attempt=0;attempt<3;attempt++){
      let data:DungeonData;
      try{data=await this.request('start',{floor,force:attempt>=2});}catch{return undefined;}
      const start=data as unknown as Partial<DungeonStart>;
      if(start.pending!==true){
        const seed=Number(start.seed);
        return {floor:Number.isFinite(Number(start.floor))?Number(start.floor):floor,startedAt:Number.isFinite(Number(start.startedAt))?Number(start.startedAt):Date.now(),seed:Number.isFinite(seed)?seed>>>0:0};
      }
      // 서버가 "이전 층 클리어가 아직 기록되지 않았다"고 알렸다 — 들고 있는 요약을 먼저 올리고 다시 시작한다.
      const pending=Number(start.pendingFloor);
      if(Number.isInteger(pending)&&pending!==floor&&this.hasClear(pending)){await this.submit(pending);continue;}
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    return undefined;
  }
  /** 진행 중인 클리어 전송을 기다린다(다른 층일 때만, 최대 10초). */
  private async settleSubmit(floor:number):Promise<void>{
    const pending=this.submitting;
    if(!pending||pending.floor===floor)return;
    await Promise.race([pending.promise,new Promise(resolve=>setTimeout(resolve,10_000))]);
  }
  /** 클리어한 층의 전투 요약을 기억해 둔다 — 순위 전송이 실패해 나중에 다시 보낼 때 그대로 싣는다. */
  rememberClear(floor:number,summary:DungeonBattleSummary):void{
    this.lastClear={floor,summary};
    try{if(typeof sessionStorage!=='undefined')sessionStorage.setItem(clearKey,JSON.stringify({floor,summary}));}catch{}
  }
  /** 순위를 불러온다. 실패는 `error`로 남겨 로비가 안내만 하고 화면은 그대로 둔다. */
  load(force=false):Promise<void>{
    if(!force&&this.fresh)return Promise.resolve();
    if(this.loadPromise)return this.loadPromise;
    this.loading=true;
    this.loadPromise=this.request('list').then(()=>{},error=>{this.error=error instanceof Error?error.message:String(error);}).finally(()=>{this.loading=false;this.loadPromise=undefined;});
    return this.loadPromise;
  }
  /** 진행을 먼저 저장하고, 서버가 검증한 뒤 순위에 올린다. 클리어한 층을 함께 보내 세이브가 저장 단계에서
   *  `기록+1`로 잘려도 검증된 클리어를 기록할 수 있게 한다(2026-11-29). 전송이 끝나면 `true`. */
  submit(floor?:number,summary?:DungeonBattleSummary):Promise<boolean>{
    if(this.guest)return Promise.resolve(false);
    const promise=this.sendSubmit(floor,summary);
    const target=Number.isInteger(Number(floor))&&Number(floor)>0?Number(floor):this.lastClear?.floor??0;
    this.submitting={floor:target,promise};
    void promise.finally(()=>{if(this.submitting?.promise===promise)this.submitting=undefined;});
    return promise;
  }
  private async sendSubmit(floor?:number,summary?:DungeonBattleSummary):Promise<boolean>{
    if(this.loading)await this.loadPromise;
    const record=summary??(floor!==undefined&&this.lastClear?.floor===floor?this.lastClear.summary:undefined);
    const claimed=Number.isInteger(Number(floor))&&Number(floor)>0?Number(floor):undefined;
    for(let attempt=0;attempt<3;attempt++){
      try{
        if(!await this.sync.flush()){this.error='진행 상황을 저장하지 못해 순위에 반영하지 못했습니다.';return false;}
        const data=await this.request('submit',{...(claimed?{floor:claimed}:{}),...(record?{summary:record}:{})});
        this.adoptRecorded(data.recorded);
        return true;
      }catch(error){
        const code=error instanceof Error&&'code' in error?String((error as Error&{code?:unknown}).code??''):'';
        this.error=error instanceof Error?error.message:String(error);
        // 검증(도전 시작 시각·최소 클리어 시간)에 걸린 경우에만 서버 시계를 기다렸다가 **같은 요약**으로 다시 보낸다.
        // 도전 기록이 사라진 경우(NOT_STARTED)는 다시 `start`를 부르면 새 시드·새 시작 시각이 깔려 요약이
        // 영영 어긋난다(예전 복구 코드) — 한 번만 알리고 멈추는 편이 낫다.
        if(code!=='DUNGEON_TOO_FAST')return false;
        await new Promise(resolve=>setTimeout(resolve,12000));
      }
    }
    return false;
  }
  /** 서버가 검증한 층이 로컬 세이브보다 앞서 있으면(저장 단계 클램프로 밀린 경우) 세이브·로비를 맞춘다. */
  private adoptRecorded(recorded:unknown):void{
    const floor=Number(recorded);
    if(!Number.isInteger(floor)||floor<1)return;
    if(recordDungeonClear(this.sync.save,floor)){this.sync.markDirty();this.sync.queueSave();}
  }
}
export function mountDungeonLive(ui:Interface):void{ui.dungeon.live=new DungeonLive(ui.market.sync);}
