import type { GameView } from '../render';
import type { CombatEngine } from '../combat/engine';
import { METEOR_IMPACT_PROGRESS } from '../battle/skillAreas';
import { preferences } from '../preferences';

function impactShake(world: CombatEngine): number {
  const slam = world.effects.find(effect => effect.kind === 'slam' || effect.kind === 'hell');
  const meteor = world.effects.find(effect => effect.kind === 'burst' && effect.source === 'meteorStrike'
    && effect.age >= effect.duration * METEOR_IMPACT_PROGRESS);
  const slamShake = slam ? Math.max(0, 1 - slam.age / Math.min(slam.duration, .38)) * (slam.kind === 'hell' ? 8 : 4) : 0;
  const meteorShake = meteor ? Math.max(0, 1 - (meteor.age - meteor.duration * METEOR_IMPACT_PROGRESS) / .23) * 6 : 0;
  return Math.max(slamShake, meteorShake);
}

export function applyScreenEffects(view: GameView, world: CombatEngine): void {
  const shake = preferences.shake ? impactShake(world) : 0;
  const low = preferences.effects === 'low';
  view.effects.alpha = low ? .4 : 1;
  view.skillVfx.alpha = low ? .35 : 1;
  view.groundVfx.alpha = low ? .35 : 1;
  view.rageFront.alpha = low ? .5 : 1;
  view.rageBack.alpha = low ? .5 : 1;
  view.dragonBack.alpha = low ? .35 : 1;
  view.app.stage.position.set(shake ? (Math.random() * 2 - 1) * shake : 0, shake ? (Math.random() * 2 - 1) * shake : 0);
}
