import { Assets, Container, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import type { HeroAfterimage } from '../world';
import type { Enemy } from '../battle/types';
import type { CombatEngine } from '../combat/engine';
import { ELITE_MOB_SCALE, ENEMY_STRIKE_SECONDS } from '../world';
import type { Save } from '../store';
import { enemyFacing } from '../facing';
import { heroAnimationMode, heroMotion, slash2SwingMotion } from './heroMotion';
import { heroScale, heroBodyHeight, heroBodyFraction } from './heroScale';
import { drawBloodRageAura } from './bloodRage';
import { drawHawkEyeWindAura } from './hawkEyeWind';
import { heroClass, socketMotion, weaponSocket } from './heroSockets';
import { tintedGearTexture } from './gearTint';
import { gearGlowAmount, gearGlowLayersFor, gearGlowTone, glowGearTexture } from './gearGlow';
import { costumeGhostSources, hideCostumeHero } from './costumeHero';
import { resolveSkillMotion, type CostumeMotionTemplate } from '../costume/skillMotion';
import { wearableEquipmentImage, baseItemIndex, usesBaseSheetOnly, hasNoWeapon, type Rarity } from '../items';
import { jobOrDefault } from '../skills';
import { bossArtFor, eliteArtFor, eliteKindFor, mobArt, mobKindFor, mobTint, type EliteKind, type MobKind } from '../floorTheme';
import { helmetArtFor, helmetArtPath, helmetGlowMaskPath, helmetPlacement } from './helmets';
import { archerHelmGlowMaskPath, archerHelmIndexFor, archerHelmPartPath, archerHelmPlacement } from './archerHelmets';
import { mageHelmIndexFor, mageHelmPartPath, mageHelmPlacement } from './mageHelmets';
import { armorIndexFor } from './armors';
import { armorGlowSheetFor } from './armorGlowMasks';
import { archerArmorIndexFor } from './archerArmors';
import { hasRobeSheet, mageRobeIndexFor } from './robes';
import { WEAPON_GUARD, weaponIndexFor, weaponPose } from './weapons';
import { BOW_GRIP, bowIndexFor, bowPlacement } from './bows';
import { STAFF_GRIP, staffIndexFor, staffPlacement } from './staffs';
import { fieldArtScale, type GameView } from '../render';
import { drawHeroHpBar, HERO_HP_BAR } from './heroHpBar';

function syncWeapon(view: GameView, save: Save, texture: Texture, art: string, attacking: boolean, motion: 'idle' | 'walk', walkingFrame: number): void {
    const item = save.equipment.weapon;
    const wearableArt = item ? wearableEquipmentImage(item) : undefined;
    const path = wearableArt?.path ?? '';
    const key = wearableArt ? `${path}:${wearableArt.frame}` : '';
    let shown = view.heroGear.get('weapon');
    if (shown && shown.path !== key) {
      view.heroLayer.removeChild(shown.sprite);
      shown.sprite.destroy();
      view.heroGear.delete('weapon');
      shown = undefined;
    }
    if (!path || !wearableArt) return;

    let gearTexture = view.gearTextures.get(key);
    if (!gearTexture) {
      const sheet = view.gearTextures.get(path);
      if (sheet) {
        const column = wearableArt.frame % wearableArt.columns, row = Math.floor(wearableArt.frame / wearableArt.columns);
        const left = Math.round(column * sheet.source.width / wearableArt.columns);
        const right = Math.round((column + 1) * sheet.source.width / wearableArt.columns);
        const top = Math.round(row * sheet.source.height / wearableArt.rows);
        const bottom = Math.round((row + 1) * sheet.source.height / wearableArt.rows);
        gearTexture = new Texture({ source: sheet.source, frame: new Rectangle(left, top, right - left, bottom - top) });
        view.gearTextures.set(key, gearTexture);
      } else if (!view.gearLoading.has(path)) {
        view.gearLoading.add(path);
        void Assets.load<Texture>(path).then(loaded => {
          loaded.source.scaleMode = 'linear';
          view.gearTextures.set(path, loaded);
          view.gearLoading.delete(path);
        }).catch(error => {
          view.gearLoading.delete(path);
          console.error(`착용 장비 이미지 로딩 실패: ${path}`, error);
        });
      }
      if (!gearTexture) return;
    }
    const socket = weaponSocket(heroClass(save), save.gender, motion, walkingFrame);
    if (!shown) {
      const sprite = new Sprite(gearTexture);
      sprite.anchor.set(socket.anchorX, socket.anchorY);
      sprite.alpha = 1;
      view.heroLayer.addChild(sprite);
      shown = { path: key, sprite };
      view.heroGear.set('weapon', shown);
    }
    const height = heroBodyHeight(art, texture.height) * socket.size;
    shown.sprite.anchor.set(socket.anchorX, socket.anchorY);
    shown.sprite.zIndex = socket.zOrder;
    view.heroLayer.sortableChildren = true;
    shown.sprite.visible = !attacking;
    shown.sprite.position.set((socket.u - .5) * texture.width, (socket.v - view.hero.anchor.y) * texture.height);
    shown.sprite.height = height;
    shown.sprite.width = height * (gearTexture.width / gearTexture.height);
    shown.sprite.rotation = socket.rotation;
}

const walkAnchors = {
  pilotMaleWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  pilotFemaleWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  maleBaseWalk: [.95, .95, .95, .95, .941, .944, .944, .923],
  maleBaseHelmWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  femaleBaseWalk: [.95, .948, .95, .944, .953, .953, .95, .928],
  femaleBaseHelmWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  femaleBaseOldHelmWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  maleWalk: [.932, .93, .932, .926, .93, .932, .93, .928],
  maleHelmWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  femaleWalk: [.948, .946, .95, .944, .935, .944, .95, .941],
  femaleHelmWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  femaleOldHelmWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  archerMaleWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  archerFemaleWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  mageMaleWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  mageFemaleWalk: [.97, .97, .97, .97, .97, .97, .97, .97],
  armoredWalk: [.907, .907, .907, .907, .903, .903, .903, .907],
  armoredNoHelmWalk: [.953, .948, .953, .948, .948, .953, .953, .953],
  femaleArmoredNoHelmWalk: [.984, .984, .984, .984, .98, .989, .989, .984],
  femaleArmoredHelmWalk: [.989, .989, .993, .989, .984, .993, .993, .989],
  femaleArmoredOldHelmWalk: [.984, .984, .984, .984, .989, .989, .989, .989],
  skeletonWalk: [.917, .914, .91, .912, .898, .91, .905, .892],
  bossWalk: [.919, .901, .899, .899, .914, .907, .905, .905],
  // 21~40층 신규 시트 — 발밑을 셀 높이의 96%에 맞춰 구웠으므로 여덟 프레임이 같은 앵커다.
  knightWalk: [.96, .96, .96, .96, .96, .96, .96, .96],
  priestWalk: [.96, .96, .96, .96, .96, .96, .96, .96],
  // 테마별 로스터(2026-11-25) — 황무지 뼈 창병·뼈 거한, 성 안 핏빛 교단 사제·성채 처형자·성채 패왕.
  bonelancerWalk: [.96, .96, .96, .96, .96, .96, .96, .96],
  bonebruteWalk: [.96, .96, .96, .96, .96, .96, .96, .96],
  executionerWalk: [.96, .96, .96, .96, .96, .96, .96, .96],
  warlordWalk: [.96, .96, .96, .96, .96, .96, .96, .96]
} as const;
export type HeroSkillMotion = { template: CostumeMotionTemplate | null; progress: number };

/**
 * 착용 투구 머리 파츠를 본체 위에 얹는다(작업 151).
 *
 * 투구 파츠는 아래 중앙(목 밑동)이 앵커이고 크기는 본체 362px 셀 좌표계이므로, 현재 프레임의
 * 목 밑동 좌표로 스프라이트만 옮기면 idle·walk·attack 어느 프레임에서도 같은 자리에 앉는다.
 * 피격 틴트는 본체와 같은 값을 쓴다. 투구를 벗으면 스프라이트를 숨긴다.
 */
function helmetIndex(save: Save): number {
  const item = save.equipment.helmet;
  return item ? baseItemIndex(item) : -1;
}

function syncHelmet(view: GameView, save: Save, motion: 'idle' | 'walk' | 'attack', frame: number, tint: number): void {
  const item = save.equipment.helmet;
  const index = item ? baseItemIndex(item) : -1;
  // 공격은 그 프레임의 3/4 옆모습 파츠, 서기·걷기는 정면 파츠(작업 154).
  const art = helmetArtFor(save.gender, index, motion, frame);
  // [작업 256] 발광 마스크도 같은 파츠를 따라간다 — 파츠를 고른 이 자리에서 경로를 남긴다.
  view.heroHelmetGlowMaskPath = art ? helmetGlowMaskPath(art) : undefined;
  const shown = view.heroHelmet;
  if (!art) {
    if (shown) shown.visible = false;
    return;
  }
  const texture = view.helmetTextures?.get(helmetArtPath(art));
  if (!texture) return; // 아직 로딩 전 — 다음 프레임에 그린다.
  const place = helmetPlacement(save.gender, motion, frame, index);
  const layerX = place.x - view.hero.texture.width * view.hero.anchor.x;
  const layerY = place.y - view.hero.texture.height * view.hero.anchor.y;
  let sprite = shown;
  if (!sprite) {
    sprite = new Sprite(texture);
    sprite.anchor.set(.5, 1);
    sprite.zIndex = .5;
    view.heroLayer.addChild(sprite);
    view.heroLayer.sortableChildren = true;
    view.heroHelmet = sprite;
  }
  if (sprite.texture !== texture) sprite.texture = texture;
  sprite.position.set(layerX, layerY);
  // 앵커는 아래 중앙(목 밑동). 정면 파츠는 서기·걷기에서 배율만, 공격 3/4 파츠는 배율 1·회전 0.
  sprite.scale.set(place.scale, place.scaleY ?? place.scale);
  sprite.tint = tint;
  sprite.rotation = place.rotation ?? 0;
  sprite.alpha = 1;
  sprite.visible = true;
}

/**
 * 착용 대검 파츠를 본체 위에 얹는다(작업 156).
 *
 * 파츠 PNG 는 idle 자세의 362px 셀 그대로이고 앵커가 손잡이(가드) 점이다. 자세별로는
 * `weaponPose` 의 가드 좌표와 회전각만 주므로, 걷기·공격 어느 프레임에서도 칼이 손에서
 * 떨어지거나 길이가 줄지 않는다. 0번(기본 두손검)은 본체 시트에 그려져 있어 숨긴다.
 * 피격 틴트는 본체·투구와 같은 값을 쓴다.
 */
function syncWeaponPart(
  view: GameView, save: Save, motion: 'idle' | 'walk' | 'attack', frame: number, tint: number
): void {
  const index = weaponIndexFor(save);
  const shown = view.heroWeapon;
  if (index < 1) {
    if (shown) shown.visible = false;
    return;
  }
  const texture = view.weaponPart(index);
  if (!texture) {
    // 아직 로딩 전 — 이 프레임은 기본 검을 가진 본체 시트가 그려져 있다.
    if (shown) shown.visible = false;
    return;
  }
  const pose = weaponPose(save.gender, motion, frame);
  const layerX = pose.x - view.hero.texture.width * view.hero.anchor.x;
  const layerY = pose.y - view.hero.texture.height * view.hero.anchor.y;
  let sprite = shown;
  if (!sprite) {
    sprite = new Sprite(texture);
    sprite.zIndex = .4;
    view.heroLayer.addChild(sprite);
    view.heroLayer.sortableChildren = true;
    view.heroWeapon = sprite;
  }
  if (sprite.texture !== texture) sprite.texture = texture;
  sprite.anchor.set(WEAPON_GUARD.x / texture.width, WEAPON_GUARD.y / texture.height);
  sprite.position.set(layerX, layerY);
  sprite.rotation = pose.rot * Math.PI / 180;
  sprite.tint = tint;
  sprite.alpha = 1;
  sprite.visible = true;
}

/**
 * 착용 활 파츠를 본체 위에 얹는다(작업 160).
 *
 * 파츠 PNG 는 서기 자세의 362px 셀 그대로이고 앵커가 손이 활을 쥔 그립 점이다. 자세별로는
 * `bowPose` 의 그립 좌표와 회전각만 주므로, 걷기·사격 어느 프레임에서도 활이 손에서 떨어지거나
 * 길이가 줄지 않는다. 0번(사냥꾼의 활)은 본체 시트에 그려져 있어 숨긴다. 피격 틴트는
 * 본체·투구와 같은 값을 쓴다.
 */
function syncBowPart(view: GameView, save: Save, motion: 'idle' | 'walk' | 'attack', frame: number, tint: number): void {
  const index = bowIndexFor(save);
  const shown = view.heroBow;
  if (index < 1) {
    if (shown) shown.visible = false;
    return;
  }
  const texture = view.bowPart(index);
  if (!texture) {
    // 아직 로딩 전 — 이 프레임은 기본 활을 가진 본체 시트가 그려진다.
    if (shown) shown.visible = false;
    return;
  }
  const pose = bowPlacement(save.gender, motion, frame);
  const layerX = pose.x - view.hero.texture.width * view.hero.anchor.x;
  const layerY = pose.y - view.hero.texture.height * view.hero.anchor.y;
  let sprite = shown;
  if (!sprite) {
    sprite = new Sprite(texture);
    sprite.zIndex = .4;
    view.heroLayer.addChild(sprite);
    view.heroLayer.sortableChildren = true;
    view.heroBow = sprite;
  }
  if (sprite.texture !== texture) sprite.texture = texture;
  sprite.anchor.set(BOW_GRIP.x / texture.width, BOW_GRIP.y / texture.height);
  sprite.position.set(layerX, layerY);
  sprite.rotation = pose.rot * Math.PI / 180;
  // [작업 250] 사격·걷기 시트는 본체를 작게 그린 판이라 활도 같은 배율로 줄인다(그립이 앵커).
  sprite.scale.set(pose.scale);
  sprite.tint = tint;
  sprite.alpha = 1;
  sprite.visible = true;
}

/**
 * 궁수 전용 투구 파츠를 본체 위에 얹는다(작업 200).
 *
 * 전사 투구(작업 151·154)는 목 밑동을 앵커로 쓰는 작은 파츠지만, 궁수 파츠는 **서기 셀 크기 그대로의
 * 전체 셀 PNG**(362×362)이고 얼굴·머리카락까지 포함한다. 그래서 앵커는 좌상단(0,0)이고 자세 표
 * (`archerHelmPlacement`)가 주는 좌상단 이동·배율만 적용한다. 본체는 같은 자리에서 머리를 지운
 * 시트(`archer_headless/`)로 갈아 끼우므로 파츠가 그 구멍을 그대로 덮어 머리카락이 비치지 않는다.
 * 파츠가 아직 로딩 전이면 숨기고 본체도 머리 있는 시트로 그린다(구멍이 뚫린 채로 그리지 않는다).
 */
function syncArcherHelmet(view: GameView, save: Save, motion: 'idle' | 'walk' | 'attack', frame: number, tint: number): void {
  const index = archerHelmIndexFor(save);
  const shown = view.heroHelmet;
  const path = index >= 0 ? archerHelmPartPath(save.gender, index) : undefined;
  // [작업 256] 궁수 투구도 발광 마스크를 따라간다(파츠와 같은 셀 좌표계의 알파 마스크).
  view.heroHelmetGlowMaskPath = index >= 0 ? archerHelmGlowMaskPath(save.gender, index) : undefined;
  const texture = path ? view.helmetTextures?.get(path) : undefined;
  if (!texture) {
    if (shown) shown.visible = false;
    return;
  }
  const place = archerHelmPlacement(save.gender, motion, frame);
  const layerX = place.x - view.hero.texture.width * view.hero.anchor.x;
  const layerY = place.y - view.hero.texture.height * view.hero.anchor.y;
  let sprite = shown;
  if (!sprite) {
    sprite = new Sprite(texture);
    sprite.zIndex = .5;
    view.heroLayer.addChild(sprite);
    view.heroLayer.sortableChildren = true;
    view.heroHelmet = sprite;
  }
  if (sprite.texture !== texture) sprite.texture = texture;
  sprite.anchor.set(0, 0);
  sprite.position.set(layerX, layerY);
  sprite.scale.set(place.scale);
  sprite.tint = tint;
  sprite.rotation = 0;
  sprite.alpha = 1;
  sprite.visible = true;
}

/**
 * 마법사 전용 모자·투구 파츠를 본체 위에 얹는다(작업 204).
 *
 * 궁수 투구(작업 200)와 같은 전체 셀 PNG 지만, 마법사 파츠는 고깔모·후광·날개·뿔이 셀 위로 솟아
 * PNG 가 `MAGE_HELM_EXTRA_TOP`(44)행 더 크다. 그래서 자세 표의 y 가 이미 그만큼 위로 올라가 있고,
 * 앵커는 좌상단(0,0)·회전 0이다. 본체는 같은 자리에서 머리를 지운 시트(`mage_headless/`)로 갈아
 * 끼우므로 파츠가 그 구멍을 그대로 덮는다. 지팡이가 앞으로 지나가도록 zIndex 는 지팡이(.4)보다 낮다.
 */
function syncMageHelmet(view: GameView, save: Save, motion: 'idle' | 'walk' | 'attack', frame: number, tint: number): void {
  const index = mageHelmIndexFor(save);
  const shown = view.heroMageHelm;
  const path = index >= 0 ? mageHelmPartPath(save.gender, index) : undefined;
  // 마법사 파츠는 발광 마스크 PNG가 없다(마법사 전용 마스크는 작업 247에서 다룬다) — 마스크 없이 그린다.
  view.heroHelmetGlowMaskPath = undefined;
  const texture = path ? view.helmetTextures?.get(path) : undefined;
  if (!texture) {
    if (shown) shown.visible = false;
    return;
  }
  const place = mageHelmPlacement(save.gender, motion, frame);
  const layerX = place.x - view.hero.texture.width * view.hero.anchor.x;
  const layerY = place.y - view.hero.texture.height * view.hero.anchor.y;
  let sprite = shown;
  if (!sprite) {
    sprite = new Sprite(texture);
    sprite.zIndex = .35;
    view.heroLayer.addChild(sprite);
    view.heroLayer.sortableChildren = true;
    view.heroMageHelm = sprite;
  }
  if (sprite.texture !== texture) sprite.texture = texture;
  sprite.anchor.set(0, 0);
  sprite.position.set(layerX, layerY);
  sprite.scale.set(place.scale);
  sprite.tint = tint;
  sprite.rotation = 0;
  sprite.alpha = 1;
  sprite.visible = true;
}

/**
 * 착용 지팡이 파츠를 본체 위에 얹는다(작업 201).
 *
 * 파츠 PNG 는 서기 자세의 362px 셀 그대로이고 앵커가 손이 지팡이를 쥔 그립 점이다. 자세별로는
 * `staffPose` 의 그립 좌표와 회전각만 주므로, 걷기·공격 어느 프레임에서도 지팡이가 손에서
 * 떨어지거나 길이가 줄지 않는다. 기본 지팡이는 `mage_nostaff/` 시트에서 이미 지워져 있다.
 * 피격 틴트는 본체·투구와 같은 값을 쓴다.
 */
function syncStaffPart(view: GameView, save: Save, motion: 'idle' | 'walk' | 'attack', frame: number, tint: number): void {
  const index = staffIndexFor(save);
  const shown = view.heroStaff;
  if (index < 0) {
    if (shown) shown.visible = false;
    return;
  }
  const texture = view.staffPart(index);
  if (!texture) {
    // 아직 로딩 전 — 이 프레임은 기본 지팡이를 지운 본체 시트만 그려진다.
    if (shown) shown.visible = false;
    return;
  }
  const pose = staffPlacement(save.gender, motion, frame);
  const layerX = pose.x - view.hero.texture.width * view.hero.anchor.x;
  const layerY = pose.y - view.hero.texture.height * view.hero.anchor.y;
  let sprite = shown;
  if (!sprite) {
    sprite = new Sprite(texture);
    sprite.zIndex = .4;
    view.heroLayer.addChild(sprite);
    view.heroLayer.sortableChildren = true;
    view.heroStaff = sprite;
  }
  if (sprite.texture !== texture) sprite.texture = texture;
  sprite.anchor.set(STAFF_GRIP.x / texture.width, STAFF_GRIP.y / texture.height);
  sprite.position.set(layerX, layerY);
  sprite.rotation = pose.rot * Math.PI / 180;
  sprite.scale.set(pose.scale);
  sprite.tint = tint;
  sprite.alpha = 1;
  sprite.visible = true;
}

/**
 * 진행 중인 스킬 이펙트 → 코스튬 스킬 템플릿과 진행도 (작업 140).
 *
 * `world.ts`는 스킬을 스킬 ID와 같은 이름의 이펙트로 남기므로 모션 선택은 이펙트 종류만 보면 된다.
 * 기본 공격(`slash`)은 스킬이 아니므로 `template: null`이고, 호출부가 기본 공격 모션을 쓴다.
 * 전투 판정·월드 위치는 읽기만 한다.
 */
/**
 * 착용 파츠 위에 등급색 발광 복제본을 얹는다(작업 218, 세기 강화 231).
 *
 * 유니크·전설만 빛난다. 원본 스프라이트는 그대로 두고 같은 텍스처·같은 변형의 복제본을
 * `0 → 최대 → 0` 파동에 맞춰 얹는다 — 파동의 끝에서는 복제본이 사라져 원래 장비 색으로
 * 완전히 돌아온다.
 *
 * 한 겹으로는 "진한 색"과 "빛"을 같이 낼 수 없어서(가산만 쓰면 밝은 금속이 노랗게 날아가고,
 * 곱하기만 쓰면 장비가 어두워진다) 겹을 셋으로 나눈다(`gearGlowLayers`):
 * ① `multiply` — 장비를 등급색으로 진하게 물들인다(원래 명암·무늬 유지) ② `add` — 장비 면에서
 * 뿜어 나오는 빛 ③ 조금 크게 키운 `add` — 실루엣 밖으로 번지는 후광. 셋 다 같은 파동 세기를
 * 쓰므로 숨쉬는 리듬은 하나다.
 * 빛이 없는 등급이거나 그 부위가 보이지 않으면 복제본을 숨긴다.
 */
/** 직업별로 실제 착용 무기 파츠 스프라이트 — 전사 대검 · 궁수 활 · 마법사 지팡이. */
function weaponGlowSource(view: GameView, job: string): Sprite | undefined {
  if (job === 'archer') return view.heroBow;
  if (job === 'mage') return view.heroStaff;
  return view.heroWeapon;
}

/** 등급색 발광 복제본의 표식 — 잔상 복제(`cloneHeroLayers`)에서 이 스프라이트를 뺀다. */
export const GEAR_GLOW_LABEL = 'gear-glow';

/**
 * 발광을 그릴 때의 추가 조건 (작업 256).
 *
 * · `neckY`: 갑옷 발광을 목 밑동 아래로 자르는 선(작업 218).
 * · `mask`: 파츠와 같은 크기의 **발광 마스크 텍스처**(알파=발광 세기). 주면 파츠 일부만 빛난다.
 *
 * 투구는 `mask` 를 쓴다(얼굴·목·어깨·머리카락 제외한 PNG). 다음 작업에서 갑옷도 같은 방식으로
 * 제한할 수 있도록 부위 공통 인자로 둔다.
 */
export type GearGlowOptions = {
  neckY?: number;
  mask?: Texture;
};

function syncGearGlow(
  view: GameView, key: 'armor' | 'helmet' | 'weapon', source: Sprite | undefined, rarity: Rarity | undefined,
  time: number, options: GearGlowOptions = {}
): void {
  const tone = gearGlowTone(rarity);
  // 테스트용 스텁 뷰는 이 지도를 만들지 않는다 — 없으면 그 자리에서 만든다.
  const registry = view.heroGlow instanceof Map ? view.heroGlow : (view.heroGlow = new Map<string, Sprite[]>());
  const shown = registry.get(key);
  const amount = tone && source && source.visible ? gearGlowAmount(time, tone) : 0;
  if (!tone || !source || amount <= .004) {
    for (const layer of shown ?? []) layer.visible = false;
    return;
  }
  const specs = gearGlowLayersFor(key);
  const layers = shown ?? (() => {
    const created = specs.map(() => new Sprite(source.texture));
    for (const sprite of created) { sprite.label = GEAR_GLOW_LABEL; view.heroLayer.addChild(sprite); }
    registry.set(key, created);
    return created;
  })();
  // 부위별 마스크 — 갑옷은 목 아래로 자르고(작업 218), 투구는 파츠 모양 마스크를 그대로 따른다(작업 256).
  let mask: Sprite | undefined;
  if (key === 'armor' && options.neckY !== undefined) {
    mask = view.heroGlowMask ?? (() => {
      const span = new Sprite(Texture.WHITE);
      span.anchor.set(0, 0);
      view.heroLayer.addChild(span);
      view.heroGlowMask = span;
      return span;
    })();
    const width = source.texture.width, height = source.texture.height;
    const top = options.neckY - height * source.anchor.y;
    const bottom = height * (1 - source.anchor.y);
    mask.position.set(-width * source.anchor.x, top);
    mask.width = width;
    mask.height = Math.max(1, bottom - top);
  } else if (options.mask) {
    // 마스크 PNG는 파츠와 **같은 크기**라, 앵커·위치·배율·회전을 그대로 복사하면 픽셀 단위로 맞는다.
    const spriteFor = view.heroGlowPartMasks ?? (view.heroGlowPartMasks = new Map<string, Sprite>());
    mask = spriteFor.get(key) ?? (() => {
      const span = new Sprite(options.mask as Texture);
      // 잔상 복제(`cloneHeroLayers`)가 마스크를 몸으로 찍지 않도록 발광 레이어 표식을 단다.
      span.label = GEAR_GLOW_LABEL;
      view.heroLayer.addChild(span);
      spriteFor.set(key, span);
      return span;
    })();
    mask.texture = options.mask;
    mask.anchor.set(source.anchor.x, source.anchor.y);
    mask.position.set(source.position.x, source.position.y);
    mask.scale.set(source.scale.x, source.scale.y);
    mask.rotation = source.rotation;
    mask.visible = true;
  }
  // 발광 층은 밝기 비례 등급색으로 구운 1/3 크기 텍스처를 쓴다(원본 `tint`만으로는 어두운 갑옷이
  // 거의 빛나지 않는다). 원본과 같은 앵커·위치에서 축소한 만큼 키워 얹는다.
  const glowTexture = glowGearTexture(source.texture, tone.color, String(source.texture.uid));
  specs.forEach((layer, index) => {
    const glow = layers[index];
    if (!glow) return;
    const emissive = layer.source === 'emissive' && glowTexture;
    const texture = emissive ? glowTexture : source.texture;
    // 발광 텍스처는 1/3 크기로 구웠으므로 그만큼 키워 원본과 같은 크기로 얹는다.
    const ratio = emissive ? source.texture.width / glowTexture.width : 1;
    glow.texture = texture;
    glow.anchor.set(source.anchor.x, source.anchor.y);
    glow.position.set(source.position.x, source.position.y);
    glow.scale.set(source.scale.x * layer.scale * ratio, source.scale.y * layer.scale * ratio);
    glow.rotation = source.rotation;
    glow.zIndex = source.zIndex + .004 + index * .001;
    glow.blendMode = layer.mode;
    glow.tint = emissive ? 0xffffff : tone.color;
    glow.alpha = Math.min(1, amount * layer.weight);
    glow.mask = mask ?? null;
    glow.visible = true;
  });
  // 부위별 겹 수가 바뀌었을 때(예: 투구는 후광 1겹이 없다) 남는 스프라이트를 숨긴다.
  for (const layer of layers.slice(specs.length)) layer.visible = false;
}

export function activeSkillMotion(world: CombatEngine): HeroSkillMotion {
  const player = world.player;
  for (const effect of world.effects) {
    if (effect.kind === 'hit' || effect.kind === 'death') continue;
    if (Math.hypot(effect.x - player.x, effect.y - player.y) >= 2) continue;
    const resolved = resolveSkillMotion(effect.kind);
    if (!resolved || !resolved.template) continue;
    return { template: resolved.template, progress: effect.duration > 0 ? Math.min(1, effect.age / effect.duration) : 1 };
  }
  return { template: null, progress: 0 };
}

/**
 * 이 프레임에 없는 직업의 파츠 스프라이트를 숨긴다(작업 250).
 *
 * 파츠 스프라이트(`heroBow`·`heroStaff`·`heroMageHelm`·`heroWeapon`·`heroHelmet`)는 뷰에 하나씩만
 * 있어 직업을 바꾸면 그 스프라이트를 다시 쓰거나 숨겨야 한다. 예전에는 궁수·마법사 분기 안에서만
 * 숨겼기 때문에 **궁수·마법사 → 전사**로 바꾸면 이전 직업의 활·지팡이·마법사 모자가 화면에 그대로
 * 남아 본체 위에 떠 있었고(`#21206` "전사인데 다른캐릭도 보이고 활도 떠다니고"), 잔상(`cloneHeroLayers`)도
 * 그 스프라이트를 복제했다. 또 궁수 분기에서 지팡이를 `else if`로만 숨기던 탓에 지팡이 없이 모자만
 * 쓴 마법사에서 넘어오면 모자가 남았다.
 *
 * 그래서 매 프레임 **직업별로 보여야 하는 것만 남기고 모두 숨긴다** — 동기화 함수(`sync*Part`)가
 * 바로 아래에서 필요한 것만 다시 `visible = true`로 그린다.
 */
function hideOtherJobParts(view: GameView, job: string): void {
  // 활은 궁수만, 지팡이·마법사 모자는 마법사만 쓴다.
  if (job !== 'archer' && view.heroBow) view.heroBow.visible = false;
  if (job !== 'mage') {
    if (view.heroStaff) view.heroStaff.visible = false;
    if (view.heroMageHelm) view.heroMageHelm.visible = false;
  }
  // 투구·검 파츠(`heroHelmet`·`heroWeapon`)는 전사와 궁수가 함께 쓰므로 마법사에서만 숨긴다.
  if (job === 'mage') {
    if (view.heroHelmet) view.heroHelmet.visible = false;
    if (view.heroWeapon) view.heroWeapon.visible = false;
  }
}

/**
 * 캐릭터를 바꿨을 때 히어로 레이어에 남은 것들을 비운다(작업 250).
 *
 * `CombatEngine.adoptSave`는 월드(적·드롭·이펙트·잔상 기록)를 비우지만, 그리기 쪽 스프라이트(파츠·발광
 * 복제본·잔상·크러싱 Trail)는 뷰가 들고 있어 그대로 남았다. 남은 스프라이트는 이전 캐릭터의
 * 장비·직업 그림이라 새 캐릭터 위에 겹쳐 그려지고, 잔상에도 복제된다(`#21206`).
 * 지연 로딩 캐시(시트 텍스처)는 그대로 두고 **화면에 그린 것과 미리 받기 기억(`last*`)** 만 비운다.
 */
export function resetHeroLayers(view: GameView): void {
  const drop = (sprite?: Sprite): void => {
    if (!sprite) return;
    sprite.visible = false;
    sprite.parent?.removeChild(sprite);
    sprite.destroy();
  };
  drop(view.heroHelmet); view.heroHelmet = undefined;
  drop(view.heroWeapon); view.heroWeapon = undefined;
  drop(view.heroBow); view.heroBow = undefined;
  drop(view.heroStaff); view.heroStaff = undefined;
  drop(view.heroMageHelm); view.heroMageHelm = undefined;
  const gear = view.heroGear;
  if (gear && typeof gear.forEach === 'function') {
    gear.forEach(entry => drop(entry.sprite));
    gear.clear();
  }
  const glow = view.heroGlow;
  if (glow && typeof glow.forEach === 'function') {
    glow.forEach(layers => layers.forEach(drop));
    glow.clear();
  }
  drop(view.heroGlowMask); view.heroGlowMask = undefined;
  view.ghosts?.removeChildren().forEach(child => child.destroy({ children: true }));
  view.afterimages = [];
  view.crushTrails?.forEach(container => container.destroy({ children: true }));
  view.crushTrails?.clear();
  // 새 캐릭터의 장비 티어는 다시 재야 하므로 기억을 비운다(다음 프레임에 미리 받기부터 다시 한다).
  view.lastBodyTier = ''; view.lastWeaponTier = -1; view.lastBowTier = -1;
  view.lastArcherHelm = -1; view.lastArcherHelmBow = ''; view.lastStaffTier = -1;
  view.lastMageHelm = -1; view.lastMageHelmStaff = ''; view.lastRobeTier = ''; view.lastArcherArmorTier = '';
  view.lastHeroWorld = { x: 0, y: 0 }; view.heroWalkDistance = 0;
}

export function drawHero(this: GameView, world: CombatEngine, x: number, y: number, time: number): void {
    const { player, save } = world;
    // 캐릭터를 바꿨으면 이전 캐릭터의 파츠·발광·잔상을 먼저 비운다(작업 250).
    const epoch = (world as CombatEngine & { switchEpoch?: number }).switchEpoch;
    if (epoch !== undefined && this.heroSwitchEpoch !== epoch) {
      this.heroSwitchEpoch = epoch;
      resetHeroLayers(this);
    }
    // 궁수(작업 157)·마법사(작업 198)는 기본 시트만 그린다 — 전사용 갑옷·투구·대검 파츠를 절대 적용하지 않는다.
    const job = jobOrDefault(save.job);
    const baseSheet = job === 'warrior' ? 'pilot' : job;
    // [작업 250] 이전 직업의 파츠가 남아 본체 위에 떠 있지 않게 매 프레임 정리한다.
    hideOtherJobParts(this, job);
    // 전사만 장비 오버레이(투구·갑옷·검 파츠)를 얹는다. 궁수는 자기 투구 파츠(작업 200)를 따로 얹고,
    // 마법사는 아직 기본 시트만 그린다.
    const plain = usesBaseSheetOnly(save);
    const archer = job === 'archer';
    const side = save.gender === 'female' ? 'Female' : 'Male';
    const pilotIdle = `${baseSheet}${side}` as 'pilotMale' | 'pilotFemale' | 'archerMale' | 'archerFemale' | 'mageMale' | 'mageFemale';
    const pilotWalk = `${baseSheet}${side}Walk` as 'pilotMaleWalk' | 'pilotFemaleWalk' | 'archerMaleWalk' | 'archerFemaleWalk' | 'mageMaleWalk' | 'mageFemaleWalk';
    const pilotAttack = `${baseSheet}${side}Attack` as 'pilotMaleAttack' | 'pilotFemaleAttack' | 'archerMaleAttack' | 'archerFemaleAttack' | 'mageMaleAttack' | 'mageFemaleAttack';
    const moving = Math.hypot(world.activeMove.x, world.activeMove.y) > .05;
    const walked = Math.hypot(player.x - this.lastHeroWorld.x, player.y - this.lastHeroWorld.y);
    this.lastHeroWorld = { x: player.x, y: player.y };
    if (moving) this.heroWalkDistance += Math.min(30, walked);
    const walkingFrame = Math.floor(this.heroWalkDistance / 12) % 8;
    const channelingWater = world.effects.some(effect => effect.kind === 'waterCannon' && effect.age < effect.duration);
    // 이단참(작업 213): 2연격은 공격 시트 4프레임을 정방향(1타) → 역방향(2타 되받아 베기)으로
    // 두 번 재생한다. 무기·투구·갑옷 파츠도 같은 프레임을 쓰므로 따로 놀지 않는다.
    const doubleSwing = world.attackCombo === 'double' && world.attackPose > 0;
    const swing = doubleSwing ? slash2SwingMotion(world.attackPose) : undefined;
    const attackFrame = channelingWater ? 2 : swing ? swing.frame : Math.min(3, Math.floor((1 - world.attackPose / (world.attackPoseSpan ?? .32)) * 4));
    const heroTint = player.hit > 0 ? 0xffd4cf : 0xffffff;
    // The approved pilot sheets contain the complete armor and greatsword. Skip all
    // equipment/costume overlays so the body and weapon are never drawn twice.
    hideCostumeHero(this, this.costume);
    const animation = channelingWater ? 'attack' : heroAnimationMode(moving, world.attackPose, true);
    const animatedAttack = animation === 'attack';
    const art = animation === 'walk' ? pilotWalk : animatedAttack ? pilotAttack : pilotIdle;
    let texture = this.textures[pilotIdle];
    if (animation === 'walk') texture = this.animations[pilotWalk][walkingFrame];
    else if (animatedAttack) texture = this.animations[pilotAttack][Math.max(0, attackFrame)];
    let textureKey = animation === 'walk' ? `${pilotWalk}:${walkingFrame}`
      : animatedAttack ? `${pilotAttack}:${Math.max(0, attackFrame)}` : pilotIdle;
    // 투구를 쓰면 머리·머리카락이 지워진 같은 크기 시트로 갈아 끼운다(작업 152).
    // 셀 좌표계가 같아 배율·앵커·무기 소켓은 기존 값을 그대로 쓴다.
    const helmeted = !plain && !archer && helmetIndex(save) >= 0;
    if (helmeted) {
      const headless = save.gender === 'female'
        ? (animation === 'walk' ? this.animations.pilotFemaleWalkHeadless?.[walkingFrame]
          : animatedAttack ? this.animations.pilotFemaleAttackHeadless?.[Math.max(0, attackFrame)] : this.textures.pilotFemaleHeadless)
        : (animation === 'walk' ? this.animations.pilotMaleWalkHeadless?.[walkingFrame]
          : animatedAttack ? this.animations.pilotMaleAttackHeadless?.[Math.max(0, attackFrame)] : this.textures.pilotMaleHeadless);
      if (headless) {
        texture = headless;
        textureKey = `${textureKey}!headless`;
      }
    }
    // 착용 갑옷 시트(작업 155). 기준 시트와 같은 셀 좌표계라 배율·앵커·소켓은 그대로다.
    // 아직 로딩 전인 티어는 위의 기준 시트(투구를 썼으면 머리 없는 시트)로 한 프레임 더 그린다.
    const armor = plain ? -1 : armorIndexFor(save);
    // 마법사 로브(작업 208): 장착 갑옷 인덱스가 1~9면 그 티어 로브 시트로 갈아 끼운다.
    // 0번(가죽 조끼)은 기준 시트의 스타터 천 로브와 같은 옷이라 시트를 받지 않는다.
    const robe = mageRobeIndexFor(save);
    if (job === 'mage') {
      const robeTier = `${save.gender}:${robe}`;
      if (this.lastRobeTier !== robeTier) {
        this.lastRobeTier = robeTier;
        if (hasRobeSheet(robe)) this.prefetchRobe(save.gender, robe);
      }
    }
    const weapon = plain ? 0 : weaponIndexFor(save);
    // 0번이 아닌 검을 차면 본체 시트도 기본 검을 지운 판(`noweapon/`)으로 갈아 끼운다(작업 156).
    // [작업 216] 무기를 **아예 안 찼을 때도** 같은 판을 쓴다 — 기본 시트에 그려진 검을 지워 빈손으로.
    const swordless = !plain && (weapon >= 1 || hasNoWeapon(save));
    const bodyTier = `${save.gender}:${armor}:${swordless ? 1 : 0}`;
    if (this.lastBodyTier !== bodyTier) {
      this.lastBodyTier = bodyTier;
      this.prefetchBody(save.gender, armor, swordless);
    }
    if (this.lastWeaponTier !== weapon) {
      this.lastWeaponTier = weapon;
      if (weapon >= 1) this.prefetchWeapon(weapon);
    }
    const poseFrame = animation === 'walk' ? walkingFrame : animatedAttack ? Math.max(0, attackFrame) : 0;
    // 궁수: 1번 이상 활을 차면 기본 활대를 지운 본체 시트로 갈아 끼우고 그 위에 활 파츠를 얹는다(작업 160).
    // 투구를 쓰면 같은 자리에서 머리를 지운 시트(`archer_headless/`)로 한 단계 더 갈아 끼운다(작업 200).
    const bow = archer ? bowIndexFor(save) : 0;
    // [작업 216] 활을 안 찼어도 기본 시트에 그려진 활대를 지운 판(`nobow/`)을 쓴다.
    const bowlessBody = archer && (bow >= 1 || hasNoWeapon(save));
    const archerHelm = archer ? archerHelmIndexFor(save) : -1;
    if (archer && this.lastBowTier !== bow) {
      this.lastBowTier = bow;
      if (bow >= 1) this.prefetchBow(bow, save.gender);
    }
    if (archer && this.lastArcherHelm !== archerHelm) {
      this.lastArcherHelm = archerHelm;
    }
    if (archer && this.lastArcherHelmBow !== `${archerHelm}:${bowlessBody ? 1 : 0}`) {
      this.lastArcherHelmBow = `${archerHelm}:${bowlessBody ? 1 : 0}`;
      if (archerHelm >= 0) this.prefetchArcherHeadless(save.gender, bowlessBody);
    }
    if (bowlessBody) {
      const bowless = this.bowBodyFrame(save.gender, animation, poseFrame);
      if (bowless) {
        texture = bowless;
        textureKey = `nobow:${save.gender}:${animation}:${poseFrame}`;
      }
    }
    // 마법사: 지팡이를 찼으면 기본 지팡이를 지운 본체 시트로 갈아 끼우고 그 위에 지팡이 파츠를 얹는다(작업 201).
    const mage = job === 'mage';
    const staff = mage ? staffIndexFor(save) : -1;
    // [작업 216] 지팡이를 안 찼어도 기본 시트에 그려진 지팡이를 지운 판(`mage_nostaff/`)을 쓴다.
    const stafflessBody = mage && (staff >= 0 || hasNoWeapon(save));
    if (mage && this.lastStaffTier !== staff) {
      this.lastStaffTier = staff;
      if (staff >= 0) this.prefetchStaff(staff, save.gender);
    }
    if (stafflessBody) {
      const nostaff = this.staffBodyFrame(save.gender, animation, poseFrame);
      if (nostaff) {
        texture = nostaff;
        textureKey = `nostaff:${save.gender}:${animation}:${poseFrame}`;
      }
    }
    // 마법사 투구(작업 204): 파츠와 머리 없는 시트가 **둘 다** 준비됐을 때만 머리를 지운 시트로 그린다
    // (파츠 없이 지우면 머리가 빈 채로 보인다). 지팡이를 찼으면 `nostaff` 판을 쓴다.
    const mageHelm = mage ? mageHelmIndexFor(save) : -1;
    if (mage && this.lastMageHelm !== mageHelm) this.lastMageHelm = mageHelm;
    if (mage && this.lastMageHelmStaff !== `${mageHelm}:${stafflessBody ? 1 : 0}`) {
      this.lastMageHelmStaff = `${mageHelm}:${stafflessBody ? 1 : 0}`;
      if (mageHelm >= 0) this.prefetchMageHeadless(save.gender, stafflessBody);
    }
    if (mageHelm >= 0) {
      const partPath = mageHelmPartPath(save.gender, mageHelm);
      const partReady = !!partPath && !!this.helmetTextures?.get(partPath);
      const headlessSheet = partReady ? this.mageHeadlessFrame(save.gender, animation, poseFrame, stafflessBody) : undefined;
      if (headlessSheet) {
        texture = headlessSheet;
        textureKey = `mage-headless:${save.gender}:${animation}:${poseFrame}:${stafflessBody ? 'nostaff' : 'body'}`;
      }
    }
    // 궁수 투구: 파츠와 머리 없는 시트가 **둘 다** 준비됐을 때만 머리를 지운 시트로 그린다
    // (파츠 없이 지우면 머리가 빈 채로 보인다).
    if (archerHelm >= 0) {
      const partPath = archerHelmPartPath(save.gender, archerHelm);
      const partReady = !!partPath && !!this.helmetTextures?.get(partPath);
      const headlessSheet = partReady ? this.archerHeadlessFrame(save.gender, animation, poseFrame, bowlessBody) : undefined;
      if (headlessSheet) {
        texture = headlessSheet;
        textureKey = `archer-headless:${save.gender}:${animation}:${poseFrame}:${bowlessBody ? 'nobow' : 'bow'}`;
      }
    }
    if (armor >= 0) {
      const armorTexture = this.armorFrame(save.gender, armor, animation, helmeted, walkingFrame, swordless);
      if (armorTexture) {
        texture = armorTexture;
        textureKey = `armor:${save.gender}:${armor}:${animation}:${helmeted ? 'headless' : 'body'}:${animation === 'idle' ? 0 : animation === 'walk' ? walkingFrame : Math.max(0, attackFrame)}`;
      }
    }
    if (hasRobeSheet(robe)) {
      // 투구 파츠가 준비됐으면 로브의 **머리 없는 판**을 쓴다(작업 208) — 작업 204와 같은 규칙이다.
      const helmPath = mageHelm >= 0 ? mageHelmPartPath(save.gender, mageHelm) : undefined;
      const helmReady = !!helmPath && !!this.helmetTextures?.get(helmPath);
      const robeTexture = this.robeFrame(save.gender, robe, animation, poseFrame, helmReady);
      if (robeTexture) {
        texture = robeTexture;
        textureKey = `robe:${save.gender}:${robe}:${animation}:${poseFrame}${helmReady ? ':headless' : ''}`;
      }
    }
    if (swordless) {
      const stripped = this.swordlessBodyFrame(save.gender, animation, helmeted, poseFrame);
      if (stripped) {
        texture = stripped;
        textureKey = `noweapon:${save.gender}:${armor}:${animation}:${helmeted ? 'headless' : 'body'}:${poseFrame}`;
      }
    }
    // 궁수 갑옷 시트(작업 160). 궁수는 전사 갑옷·투구·대검을 쓰지 않고 이 시트만 쓴다.
    // 0번(가죽 조끼)·미착용은 스타터(또는 기본 활 지운) 시트 그대로이고, 갑옷 1~9번은 그 티어의
    // 시트로 갈아 끼운다(활을 바꿨으면 `nobow/` 판). 로딩 전 티어는 위에서 고른 시트로 한 프레임 더 그린다.
    if (archer) {
      const tier = archerArmorIndexFor(save);
      // 투구 파츠가 아직 로딩 전이면 머리 지운 판을 쓰지 않는다(머리만 빈 채로 보인다).
      const helmPartPath = archerHelm >= 0 ? archerHelmPartPath(save.gender, archerHelm) : undefined;
      const helmWorn = !!helmPartPath && !!this.helmetTextures?.get(helmPartPath);
      // [작업 216] 활을 안 찼어도 기본 활대를 지운 판(`archer_armors/nobow/`)을 쓴다.
      const variant = `${bowlessBody ? 'nobow' : 'bow'}:${helmWorn ? 'headless' : 'head'}`;
      const tierKey = `${save.gender}:${tier}:${variant}`;
      if (this.lastArcherArmorTier !== tierKey) {
        this.lastArcherArmorTier = tierKey;
        if (tier >= 1) this.prefetchArcherArmor(save.gender, tier, bowlessBody, helmWorn);
      }
      if (tier >= 1) {
        // 활을 바꿨으면 기본 활대를 지운 판, 투구를 썼으면 머리 지운 판을 쓴다(둘 다일 수 있다).
        const archerTexture = this.archerArmorFrame(save.gender, tier, animation, poseFrame, bowlessBody, helmWorn);
        if (archerTexture) {
          texture = archerTexture;
          textureKey = `archerArmor:${save.gender}:${tier}:${animation}:${poseFrame}:${variant}`;
        }
      }
    }
    const displayTexture = tintedGearTexture(textureKey, texture, null, null, animatedAttack);
    if (this.hero.texture !== displayTexture) this.hero.texture = displayTexture;
    this.hero.anchor.y = animation === 'walk' ? walkAnchors[pilotWalk][walkingFrame] : .97;
    const bodyPx = heroBodyHeight(art, texture.height);
    // 넓은 필드(2026-12-13) — 캐릭터만 0.72배로 줄인다. 머리 위 체력바는 이 배율을 따라간다(`heroHpBar`).
    const scale = heroScale(this.app.screen.height, art, texture.height) * fieldArtScale(this);
    this.hero.tint = heroTint;
    if (plain) {
      // 궁수·마법사: 장비 오버레이(투구·대검·착용 무기)는 숨기고 기본 시트만 그린다.
      // 궁수는 여기에 더해 활 파츠와 **궁수 전용 투구 파츠**(작업 200)를 얹고, 마법사는 파츠 없이 시트만 쓴다.
      if (this.heroHelmet) this.heroHelmet.visible = false;
      if (this.heroWeapon) this.heroWeapon.visible = false;
      if (archer) {
        syncBowPart(this, save, animation, poseFrame, heroTint);
        syncArcherHelmet(this, save, animation, poseFrame, heroTint);
      } else {
        if (this.heroBow) this.heroBow.visible = false;
      }
      if (mage) {
        syncStaffPart(this, save, animation, poseFrame, heroTint);
        syncMageHelmet(this, save, animation, poseFrame, heroTint);
      } else if (this.heroStaff) {
        this.heroStaff.visible = false;
        if (this.heroMageHelm) this.heroMageHelm.visible = false;
      }
      const shownGear = this.heroGear.get('weapon');
      if (shownGear) { this.heroLayer.removeChild(shownGear.sprite); shownGear.sprite.destroy(); this.heroGear.delete('weapon'); }
    } else {
      syncHelmet(this, save, animation, animation === 'walk' ? walkingFrame : animatedAttack ? Math.max(0, attackFrame) : 0, heroTint);
      syncWeaponPart(this, save, animation, poseFrame, heroTint);
      const withoutEquippedWeapon = { ...save, equipment: { ...save.equipment, weapon: undefined } };
      syncWeapon(this, withoutEquippedWeapon, texture, art, true, socketMotion(animation), walkingFrame);
    }
    // 등급색 발광(작업 218) — 착용 투구·갑옷·무기 파츠를 같은 변형의 복제본으로 덧칠한다.
    // 갑옷은 몸체 시트에 함께 그려지므로 몸통 스프라이트가 곧 갑옷이다(투구를 쓰면 머리는 시트에 없다).
    const wornHelmet = mage ? this.heroMageHelm : this.heroHelmet;
    const wornWeapon = weaponGlowSource(this, job);
    // [작업 257] 갑옷은 **갑옷 픽셀만** 발광한다(사용자 확정 1안) — 갑옷 시트와 같은 셀 좌표계의
    // 알파 마스크로 얼굴·머리카락·맨팔·무기·부츠를 잘라 내고, 실루엣 밖으로 번지는 후광 겹도 쓰지
    // 않는다. 마스크는 유니크·전설 갑옷을 입은 순간에만 받으므로, 아직 로딩 전이면 이 프레임은
    // 발광을 숨긴다(마스크 없이 그리면 얼굴까지 물들어 예전 문제로 돌아간다).
    const armorGlowPath = armorGlowSheetFor(save, animation);
    // 테스트용 스텁 뷰는 이 로더를 만들지 않는다 — 없으면 마스크 없이(발광 숨김) 그린다.
    const armorGlowMask = armorGlowPath && typeof this.armorGlowFrame === 'function'
      ? this.armorGlowFrame(armorGlowPath, animation, poseFrame)
      : undefined;
    const armorGlowReady = !armorGlowPath || !!armorGlowMask;
    syncGearGlow(this, 'armor', armorGlowReady ? this.hero : undefined, save.equipment.armor?.rarity, time, { mask: armorGlowMask });
    // [작업 256] 투구는 **파츠만** 발광한다(사용자 확정 1안) — 파츠와 같은 크기의 알파 마스크로
    // 얼굴·목·어깨·머리카락을 잘라 내고, 실루엣 밖으로 번지는 후광 겹도 쓰지 않는다.
    // 마스크는 유니크·전설 투구를 쓴 순간에만 받으므로, 아직 로딩 전이면 이 프레임은 발광을 숨긴다
    // (마스크 없이 그리면 얼굴까지 물들어 예전 문제로 돌아간다).
    const helmetGlowMaskPath = this.heroHelmetGlowMaskPath;
    const helmetGlowMask = helmetGlowMaskPath && typeof this.helmetGlowMask === 'function'
      ? this.helmetGlowMask(helmetGlowMaskPath)
      : undefined;
    const helmetGlowReady = !helmetGlowMaskPath || !!helmetGlowMask;
    syncGearGlow(this, 'helmet', helmetGlowReady ? wornHelmet : undefined, save.equipment.helmet?.rarity, time, { mask: helmetGlowMask });
    syncGearGlow(this, 'weapon', wornWeapon, save.equipment.weapon?.rarity, time);
    let bob = 0;
    const local = world.effects.filter(effect => effect.kind !== 'hit' && effect.kind !== 'death' && Math.hypot(effect.x - player.x, effect.y - player.y) < 2);
    const slam = local.find(effect => effect.kind === 'hell');
    const motion = heroMotion(world.attackPose, world.attackPoseSpan ?? .32);
    // 2연격은 스윙마다 한 번씩 몸을 싣는다(한 스윙 기준 pulse 로는 0.44초 창에서 음수가 된다).
    const attackPulse = swing ? swing.pulse : motion.pulse;
    if (slam) bob -= Math.sin(Math.PI * slam.age / slam.duration) * 17;
    // [작업 215] 회전참격 — 제자리에서 한 바퀴 도는 모션. 빌보드의 세로축 회전은 가로 배율을
    // cos 으로 줄였다 되돌리며 한 번 뒤집는 방식으로 만든다(시트를 화면 안에서 돌리면
    // 옆으로 누운 채 구르는 것처럼 보인다). 한 바퀴는 .46초 — 이펙트가 피어오르는 동안 끝난다.
    const whirl = local.find(effect => effect.kind === 'hell');
    const spin = whirl ? Math.min(1, whirl.age / Math.min(.46, whirl.duration * .62)) : 0;
    const spinCos = whirl ? Math.cos(spin * Math.PI * 2) : 1;
    const spinSquash = whirl ? Math.max(.08, Math.abs(spinCos)) : 1;
    const spinFlip = whirl && spinCos < 0 ? -1 : 1;
    if (whirl) bob -= Math.sin(Math.PI * spin) * 7;
    const face = player.facingSide;
    const visualFace = face;
    const lungeX = (Math.cos(player.facing) - Math.sin(player.facing)) * .86 * attackPulse * 6;
    const lungeY = (Math.cos(player.facing) + Math.sin(player.facing)) * .43 * attackPulse * 6;
    this.heroLayer.scale.set(scale * visualFace * spinFlip * spinSquash * motion.scaleX, scale * motion.scaleY);
    this.heroLayer.position.set(x + lungeX + (player.hit > 0 ? Math.sin(time * 55) * 2 : 0), y + bob + lungeY);
    this.heroLayer.rotation = motion.rotation;
    // The ground shadow follows the drawn body, not the frame: an attack cell is wider
    // than the hero only to keep the sword inside its own frame, and a frame-width
    // shadow grew 25 % whenever the hero swung. 코스튬 모드도 같은 식(본체 높이 × 배율 × .37)을 쓴다.
    const shadowRadius = Math.max(20, bodyPx * scale * .37);
    this.ground.ellipse(x - visualFace * 4, y - 3, shadowRadius, 8).fill({ color: 0x000000, alpha: .5 });
    // 머리 위 초록 체력바(작업 233) — 이번 프레임에 그린 레이어의 위치·세로 배율에서 머리 꼭대기를
    // 재므로 걷기·공격·투구·갑옷으로 시트가 바뀌어도 같은 간격으로 따라간다(몹 빨간 바는 `effects`).
    // 마법사 고깔모자는 정수리 위로 솟으므로 그 높이만큼 더 띄워 바가 모자를 가리지 않게 한다.
    const hatLift = mage && mageHelmIndexFor(save) >= 0 ? HERO_HP_BAR.hatLiftArtPx : 0;
    drawHeroHpBar(this, world, bodyPx, hatLift);
    // 버프 중의 붉은 기운은 `drawBloodRageAura`가 몸 뒤 광휘로 그린다(작업 214 — 예전 단색 원 제거).
  }

/**
 * 본체 레이어 한 벌을 그대로 복제한다(작업 212).
 *
 * 딜레이 크러싱 잔상은 지금 착용한 모습 그대로여야 하므로 통합 바디 한 장이 아니라 `heroLayer` 의
 * 보이는 스프라이트(몸통·투구 파츠·대검 파츠·활·지팡이)를 모두 복사한다. 그리기 순서를 지키려고
 * zIndex 로 정렬하며, 색은 살짝 푸른 은빛으로 물들인다.
 */
const ghostTint = 0xbfd4ff;
function cloneHeroLayers(view: GameView): Container {
  const container = new Container();
  // 등급색 발광 복제본(작업 218·231)은 잔상에 넣지 않는다 — 넣으면 같은 파츠가 여러 번 그려진다.
  const layers = view.heroLayer.children
    .filter((child): child is Sprite => child instanceof Sprite && child.visible && child.label !== GEAR_GLOW_LABEL)
    .sort((a, b) => a.zIndex - b.zIndex);
  for (const layer of layers) {
    const ghost = new Sprite(layer.texture);
    ghost.anchor.set(layer.anchor.x, layer.anchor.y);
    ghost.position.set(layer.position.x, layer.position.y);
    ghost.scale.set(layer.scale.x, layer.scale.y);
    ghost.rotation = layer.rotation;
    ghost.tint = ghostTint;
    container.addChild(ghost);
  }
  return container;
}

export function updateAfterimages(this: GameView, world: CombatEngine, project: (x: number, y: number) => [number, number], dt: number): void {
    // 코스튬 모드에서는 캐릭터가 여러 레이어이므로 보이는 레이어를 모두 복제해 잔상을 만든다.
    // 폴백 모드는 기존처럼 통합 바디 한 장을 쓴다(작업 140 요구 4).
    const costumeSources = costumeGhostSources(this.costume);
    for (const effect of world.effects) {
      if (!['spin', 'slam', 'destroy', 'hell'].includes(effect.kind) || effect.age > .19) continue;
      const index = Math.floor(effect.age / .065);
      if (index >= 3 || index <= (this.ghostEmissions.get(effect) ?? -1)) continue;
      this.ghostEmissions.set(effect, index);
      // 회전참격(작업 215)의 잔상은 검붉은 혈풍색, 나머지 타격 계열은 종전 주황빛.
      const tint = effect.kind === 'hell' ? 0xd2352f : ['slam', 'destroy'].includes(effect.kind) ? 0xffa06c : 0x8fe6dc;
      const sprites = costumeSources
        ? costumeSources.map(source => {
          const ghost = new Sprite(source.sprite.texture);
          ghost.anchor.set(source.sprite.anchor.x, source.sprite.anchor.y);
          ghost.scale.set(this.heroLayer.scale.x * source.sprite.scale.x, this.heroLayer.scale.y * source.sprite.scale.y);
          ghost.rotation = this.heroLayer.rotation + source.sprite.rotation;
          ghost.tint = tint;
          this.ghosts.addChild(ghost);
          return { sprite: ghost, dx: source.offset.x * this.heroLayer.scale.x, dy: source.offset.y * this.heroLayer.scale.y };
        })
        : (() => {
          const ghost = new Sprite(this.hero.texture);
          ghost.anchor.set(.5, this.hero.anchor.y); ghost.scale.set(this.heroLayer.scale.x, this.heroLayer.scale.y); ghost.rotation = this.heroLayer.rotation;
          ghost.tint = tint;
          this.ghosts.addChild(ghost);
          return [{ sprite: ghost, dx: 0, dy: 0 }];
        })();
      const trail = 5 + index * 5;
      this.afterimages.push({ sprites, x: world.player.x - Math.cos(world.player.facing) * trail, y: world.player.y - Math.sin(world.player.facing) * trail, age: 0, duration: .22 });
    }
    for (const ghost of this.afterimages) {
      ghost.age += dt;
      const [x, y] = project(ghost.x, ghost.y);
      const alpha = .38 * Math.max(0, 1 - ghost.age / ghost.duration);
      for (const entry of ghost.sprites) {
        entry.sprite.position.set(x + entry.dx, y + entry.dy);
        entry.sprite.alpha = alpha;
      }
    }
    this.afterimages = this.afterimages.filter(ghost => {
      if (ghost.age < ghost.duration) return true;
      for (const entry of ghost.sprites) { this.ghosts.removeChild(entry.sprite); entry.sprite.destroy(); }
      return false;
    });
    // [작업 212] 딜레이 크러싱 10연타 잔상 — 월드가 남긴 잔상 기록 하나당 본체 복제본 한 벌을 깔고,
    // 기록이 사라지면 복제본도 함께 지운다. 본체보다 낮은 불투명도(0.14~0.42)로 본체 뒤에 깔린다.
    const trails = new Set(world.afterimages ?? []);
    const tracked: Map<HeroAfterimage, Container> = this.crushTrails instanceof Map ? this.crushTrails : new Map();
    for (const [record, container] of tracked) {
      if (trails.has(record)) continue;
      this.ghosts.removeChild(container);
      container.destroy({ children: true });
      tracked.delete(record);
    }
    for (const record of trails) {
      let container = tracked.get(record);
      if (!container) {
        // 타격 직후(record.capture)에 복제한다 — 그 순간 본체는 스윙 중간 자세다.
        if (record.age < record.capture) continue;
        container = cloneHeroLayers(this);
        this.ghosts.addChild(container);
        tracked.set(record, container);
      }
      const [x, y] = project(record.x, record.y);
      container.position.set(x, y);
      container.scale.set(Math.abs(this.heroLayer.scale.x) * (record.facingSide < 0 ? -1 : 1), this.heroLayer.scale.y);
      container.rotation = this.heroLayer.rotation;
      const life = Math.max(.01, record.duration);
      container.alpha = record.alpha * Math.min(1, Math.max(0, (1 - record.age / life) * 2.4));
    }
  }

export function updateCorpses(this: GameView, project: (x: number, y: number) => [number, number], dt: number): void {
    for (const corpse of this.corpses) {
      corpse.age += dt;
      const t = corpse.age / corpse.duration, [x, y] = project(corpse.x, corpse.y);
      corpse.sprite.position.set(x + t * 9 * Math.sign(corpse.scaleX), y + t * 13);
      corpse.sprite.scale.set(corpse.scaleX * (1 - t * .2), corpse.scaleY * (1 - t * .65));
      corpse.sprite.rotation = corpse.rotation + t * 1.1 * Math.sign(corpse.scaleX);
      corpse.sprite.alpha = Math.max(0, 1 - t);
    }
    this.corpses = this.corpses.filter(corpse => {
      if (corpse.age < corpse.duration) return true;
      this.fallen.removeChild(corpse.sprite); corpse.sprite.destroy(); return false;
    });
  }


/**
 * 한 마리의 그림·이름·틴트·배율 — 층 테마(`floorTheme.ts`) 표를 그대로 따른다.
 *
 * · 1~20층: 해골 병사·뼈 창병 2종 랜덤, 정예는 전용 '뼈 거한', 보스 '해골 군주'.
 * · 21~40층: 흑요석 기사·핏빛 교단 사제 2종 랜덤, 정예는 전용 '성채 처형자', 보스는 전부 '성채 패왕'.
 * · 계보는 `enemy.variant`(스폰에 이미 뽑힌 난수)으로 골라 **새 난수를 쓰지 않는다** — 사냥 확률·타이밍이 그대로다.
 */
type EnemyLook = {
  idle: Texture; walk: Texture[]; walkAnchor: readonly number[]; restAnchor: number;
  tint: number; scale: number; label: string;
};
/** 텍스처·걷기 시트 키 — `render.ts`의 `Art`/`Animation` 표에 있는 이름만 쓴다. */
const mobLooks: Record<MobKind, { idle: 'skeleton' | 'bonelancer' | 'knight' | 'priest'; walk: 'skeletonWalk' | 'bonelancerWalk' | 'knightWalk' | 'priestWalk' }> = {
  skeleton: { idle: 'skeleton', walk: 'skeletonWalk' },
  bonelancer: { idle: 'bonelancer', walk: 'bonelancerWalk' },
  knight: { idle: 'knight', walk: 'knightWalk' },
  priest: { idle: 'priest', walk: 'priestWalk' }
};
const eliteLooks: Record<EliteKind, { idle: 'bonebrute' | 'executioner'; walk: 'bonebruteWalk' | 'executionerWalk' }> = {
  bonebrute: { idle: 'bonebrute', walk: 'bonebruteWalk' },
  executioner: { idle: 'executioner', walk: 'executionerWalk' }
};
function enemyLook(view: GameView, enemy: Enemy, floor: number): EnemyLook {
  if (enemy.boss) {
    const art = bossArtFor(floor);
    const custom = art.idle.includes('/castle/');
    return {
      idle: custom ? view.textures.warlord : view.textures.boss,
      walk: custom ? view.animations.warlordWalk : view.animations.bossWalk,
      walkAnchor: custom ? walkAnchors.warlordWalk : walkAnchors.bossWalk,
      restAnchor: .995, tint: art.tint, scale: art.scale, label: art.name
    };
  }
  if (enemy.elite) {
    // 전용 정예 1종 — 일반 몹 확대가 아니라 그 테마의 정예 그림을 쓴다(크기·금빛 오라는 종전 코드 그대로).
    const art = eliteArtFor(floor);
    const look = eliteLooks[eliteKindFor(floor)];
    return {
      idle: view.textures[look.idle], walk: view.animations[look.walk], walkAnchor: walkAnchors[look.walk],
      restAnchor: .995, tint: 0xffffff, scale: 1, label: art.name
    };
  }
  const kind = mobKindFor(floor, enemy.variant ?? 0);
  const look = mobLooks[kind];
  return {
    idle: view.textures[look.idle], walk: view.animations[look.walk], walkAnchor: walkAnchors[look.walk],
    restAnchor: .995, tint: mobTint[kind], scale: 1, label: mobArt[kind].name
  };
}

export function drawEntities(this: GameView, world: CombatEngine, project: (x: number, y: number) => [number, number], time: number, dt: number, hx: number, hy: number, h: number): void {    const live = new Set(world.enemies);
    for (const [enemy, sprite] of this.enemies) if (!live.has(enemy)) {
      this.actors.removeChild(sprite); this.fallen.addChild(sprite); this.enemies.delete(enemy);
      this.enemyWalkDistance.delete(enemy);
      this.corpses.push({ sprite, x: enemy.x, y: enemy.y, age: 0, duration: enemy.boss ? .85 : .55, scaleX: sprite.scale.x, scaleY: sprite.scale.y, rotation: sprite.rotation });
      const label = this.enemyLabels.get(enemy); if (label) { this.labels.removeChild(label); label.destroy(); this.enemyLabels.delete(enemy); }
    }
    const depths: { sprite: Container; depth: number }[] = [];
    for (const enemy of world.enemies) {
      const elite = enemy.elite === true && !enemy.boss;
      const look = enemyLook(this, enemy, world.save.floor);
      let sprite = this.enemies.get(enemy);
      if (!sprite) {
        sprite = new Sprite(look.idle);
        sprite.anchor.set(.5, .97);
        this.actors.addChild(sprite);
        this.enemies.set(enemy, sprite);
        if (enemy.boss || elite) {
          // 보스는 이름을, 정예는 그 구역의 이름을 금빛 배지로 단다(작업 206 → 층 테마).
          const label = new Text({ text: look.label, style: { fontFamily: 'Noto Sans KR', fontSize: enemy.boss ? 11 : 10, fill: enemy.boss ? 0xf0d7c4 : 0xffd166, fontWeight: 'bold' } });
          label.anchor.set(.5, 1); this.labels.addChild(label); this.enemyLabels.set(enemy, label);
        }
      }
      const [x, y] = project(enemy.x, enemy.y);
      let gait = this.enemyWalkDistance.get(enemy);
      if (!gait) { gait = { x: enemy.x, y: enemy.y, distance: 0 }; this.enemyWalkDistance.set(enemy, gait); }
      const walked = Math.hypot(enemy.x - gait.x, enemy.y - gait.y);
      if (enemy.moving) gait.distance += Math.min(20, walked);
      gait.x = enemy.x; gait.y = enemy.y;
      const frame = Math.floor(gait.distance / (enemy.boss ? 6 : 7)) % 8;
      const texture = enemy.moving ? look.walk[frame] : look.idle;
      if (sprite.texture !== texture) sprite.texture = texture;
      sprite.anchor.y = enemy.moving ? look.walkAnchor[frame] : look.restAnchor;
      // 정예는 일반 몹보다 1.22배 큰 몸으로 서고, 발밑에 금빛 오라가 돈다(작업 206).
      // 30~39층 '군주의 그림자'는 같은 보스 시트를 층에 따라 키운다(그림 새로 0장).
      const bodyScale = enemy.boss ? .16 * look.scale : elite ? .095 * ELITE_MOB_SCALE : .095;
      // 넓은 필드(2026-12-13) — 몹만 0.72배로 줄인다. 체력바·데미지 숫자는 줄이지 않는다(가독성).
      const art = fieldArtScale(this);
      const scale = h * bodyScale * art / texture.height;
      if (elite) {
        const pulse = .5 + Math.sin(time * 2.6 + enemy.step) * .5;
        const aura = fieldArtScale(this);
        this.ground.ellipse(x, y - 3, (27 + pulse * 2) * aura, (9 + pulse) * aura).fill({ color: 0xffb347, alpha: .16 + pulse * .1 });
        this.ground.ellipse(x, y - 3, (27 + pulse * 2) * aura, (9 + pulse) * aura).stroke({ width: 1, color: 0xffd166, alpha: .32 + pulse * .18 });
      }
      // 적 공격 모션(작업 245): 때리는 순간 플레이어 쪽으로 몸을 실어 내딛고(빠르게 나갔다 천천히 돌아온다)
      // 몸을 살짝 앞으로 늘인다. 이동·피격과 무관하게 시각만 움직인다.
      const strikeLeft = enemy.attack ?? 0;
      const strike = strikeLeft > 0 ? 1 - strikeLeft / ENEMY_STRIKE_SECONDS : 0;
      const jab = strike <= 0 ? 0 : strike < .34 ? strike / .34 : Math.max(0, 1 - (strike - .34) / .66);
      const reach = (enemy.boss ? 26 : 16) * jab;
      const towardX = hx - x, towardY = hy - y, toward = Math.hypot(towardX, towardY) || 1;
      this.ground.ellipse(x, y - 3, Math.max((enemy.boss ? 32 : 19) * art, texture.width * scale * .42), (enemy.boss ? 10 : 7) * art).fill({ color: 0x000000, alpha: .48 });
      sprite.position.set(x + (enemy.hit > 0 ? Math.sin(time * 58) * 3 : 0) + towardX / toward * reach, y + (enemy.hit > 0 ? 2 : 0) + towardY / toward * reach * .55);
      const face = enemyFacing(enemy, world.player, sprite.scale.x);
      sprite.scale.set(scale * face * (enemy.hit > 0 ? 1.08 : 1) * (1 + jab * .08), scale * (enemy.hit > 0 ? .84 : 1) * (1 - jab * .07));
      sprite.rotation = 0;
      sprite.tint = enemy.hit > 0 ? 0xffffff : jab > .18 ? 0xffb9a4 : elite ? 0xffe4bb : look.tint;
      sprite.alpha = 1;
      const barWidth = enemy.boss ? 40 : elite ? 30 : 26;
      const barY = y - h * bodyScale * art - 7;
      this.effects.rect(x - barWidth / 2, barY, barWidth, 3).fill(0x251517);
      this.effects.rect(x - barWidth / 2, barY, barWidth * Math.max(0, enemy.hp / enemy.maxHp), 3).fill(elite ? 0xe0873a : 0xd53b3a);
      this.enemyLabels.get(enemy)?.position.set(x, barY - 3);
      depths.push({ sprite, depth: enemy.x + enemy.y });
    }
    this.drawHero(world, hx, hy, time);
    // [작업 214] 전사 블러드 레이지는 발밑 타원 링 대신 몸 윤곽을 따라 타오르는 붉은 투기 오라로 그린다.
    drawBloodRageAura(this, world, hx, hy, time, dt, h * heroBodyFraction, this.textures.fxFlame, this.textures.fxRageGlow);
    // [작업 261] 궁수 호크아이는 발밑 마법진 대신 몸을 감아 올라가는 옅은 바람 오라로 그린다.
    // 히어로 뒤/앞 가산 레이어(`rageBack`·`rageFront`)를 직업별 오라가 나눠 쓴다.
    // 레이어를 그대로 넘기므로 래퍼 객체가 매 프레임 새로 만들어져도 상태는 레이어 기준으로 캐시된다.
    drawHawkEyeWindAura({ windBack: this.rageBack, windFront: this.rageFront }, world, hx, hy, time, dt, h * heroBodyFraction);
    // 아케인 실드는 몸을 감싸는 결계만 표시한다.
    this.aura.alpha = 0;
    this.updateAfterimages(world, project, dt);
    this.updateCorpses(project, dt);
    depths.push({ sprite: this.heroLayer, depth: world.player.x + world.player.y });
    depths.sort((a, b) => a.depth - b.depth).forEach((entry, index) => this.actors.setChildIndex(entry.sprite, index));
  }
