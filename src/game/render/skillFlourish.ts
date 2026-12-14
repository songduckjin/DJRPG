import type { Graphics } from 'pixi.js';
import type { Effect } from '../battle/types';
import { METEOR_IMPACT_PROGRESS, destroyTravelProgress, projectedAreaRadii, skillArea } from '../battle/skillAreas';
import { slash2SecondHit } from '../skills';

/** Extra decoration only: no timers, sprites, combat events, or persistent particles. */
export const FLOURISH_BUDGET = 24;
type Layers = { effects: Graphics; glow: Graphics };
const clamp = (n: number): number => Math.max(0, Math.min(1, n));

function sparks({ effects }: Layers, x: number, y: number, p: number, color: number, reach: number, seed = 0): void {
  if (p <= 0 || p >= 1) return;
  const fade = (1 - p) ** 2;
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996 + seed;
    const distance = reach * (.2 + .8 * Math.sqrt(p)) * (.65 + (i % 3) * .15);
    const px = x + Math.cos(a) * distance;
    const py = y + Math.sin(a) * distance * .55 - Math.sin(p * Math.PI) * 18;
    effects.moveTo(px - Math.cos(a) * (3 + fade * 9), py - Math.sin(a) * (2 + fade * 5))
      .lineTo(px, py).stroke({ color: i % 3 ? color : 0xfff4d6, width: 1 + fade * 1.4, alpha: fade * .85 });
  }
}

function glint({ effects }: Layers, x: number, y: number, size: number, color: number, alpha: number): void {
  effects.moveTo(x - size, y).lineTo(x, y - size * .18).lineTo(x + size, y)
    .lineTo(x, y + size * .18).closePath().fill({ color, alpha });
  effects.moveTo(x, y - size * .6).lineTo(x + size * .14, y).lineTo(x, y + size * .6)
    .lineTo(x - size * .14, y).closePath().fill({ color: 0xffffff, alpha: alpha * .8 });
}

/** Returns whether the effect consumed the per-frame decoration budget. */
export function drawSkillFlourish(layers: Layers, effect: Effect, x: number, y: number): boolean {
  const { effects, glow } = layers;
  if (effect.duration <= 0 || !Number.isFinite(effect.age)) return false;
  const t = clamp(effect.age / effect.duration);
  if (t >= 1) return false;
  if (effect.kind === 'shot' && effect.source) {
    const launch = effect.launch ?? 0;
    if (effect.age <= launch) return false;
    const p = clamp((effect.age - launch) / Math.max(.01, effect.duration - launch));
    const dx = (effect.tx ?? effect.x) - effect.x, dy = (effect.ty ?? effect.y) - effect.y;
    const vx = (dx - dy) * .86, vy = (dx + dy) * .43;
    const length = Math.hypot(vx, vy);
    if (length < 1) return false;
    const fire = effect.variant === 'fire';
    const color = fire ? 0xff9238 : effect.variant === 'ice' ? 0x8eeaff : 0xffdc8b;
    const headX = x + vx * p, headY = y + vy * p - (fire ? 20 : 46);
    const ux = vx / length, uy = vy / length;
    // A tapering ribbon follows the projectile; it never runs ahead of the actual arrow.
    const tail = Math.min(length * p, fire ? 76 : effect.variant === 'pierce' ? 100 : 64);
    for (let i = 0; i < 4; i++) {
      const a = i / 4, b = (i + 1) / 4;
      effects.moveTo(headX - ux * tail * a, headY - uy * tail * a)
        .lineTo(headX - ux * tail * b, headY - uy * tail * b)
        .stroke({ color, width: (fire ? 6 : 3) * (1 - a), alpha: .65 * (1 - a) });
    }
    glint(layers, headX, headY, fire ? 9 : 6, color, .8);
    for (let i = 0; i < 3; i++) {
      const q = (effect.age * 3 + i / 3) % 1;
      const distance = tail * q;
      const drift = Math.sin(i * 5 + effect.age * 9) * q * 9;
      effects.circle(headX - ux * distance - uy * drift, headY - uy * distance + ux * drift, 1.8 * (1 - q))
        .fill({ color, alpha: .6 * (1 - q) });
    }
    return true;
  }
  if (effect.kind === 'chainArc') {
    const dx = (effect.tx ?? effect.x) - effect.x, dy = (effect.ty ?? effect.y) - effect.y;
    const ex = x + (dx - dy) * .86, ey = y + (dx + dy) * .43 - 38;
    glint(layers, ex, ey, 20 * (1 - t), 0xa8dfff, .85 * (1 - t));
    sparks(layers, ex, ey, t, 0x91baff, 29, effect.hits ?? 0);
    return true;
  }
  if (effect.kind === 'impactArea') {
    const color = effect.variant === 'fire' ? 0xff8a32 : effect.variant === 'frost' ? 0x9eeaff : 0xffdd91;
    glint(layers, x, y - 38, 24 * (1 - t), color, .8 * (1 - t) ** 2);
    sparks(layers, x, y - 38, t, color, Math.min(34, (effect.radius ?? 34) * .7));
    return true;
  }
  if (effect.kind === 'burst' && effect.source === 'meteorStrike') {
    if (t < METEOR_IMPACT_PROGRESS) return false;
    const p = clamp((t - METEOR_IMPACT_PROGRESS) / (1 - METEOR_IMPACT_PROGRESS));
    const radius = projectedAreaRadii(effect.radius ?? skillArea('meteorStrike', effect.level ?? 1).radius!).x;
    sparks(layers, x, y - 8, p, 0xff993a, radius * .75);
    glint(layers, x, y - 12, radius * .5 * (1 - p) ** 3, 0xffe9bb, .8 * (1 - p) ** 3);
    // Broken incandescent seams inside the existing impact footprint.
    for (let i = 0; i < 7; i++) {
      const a = i * Math.PI * 2 / 7 + .3;
      const reach = radius * (.35 + (i % 3) * .16) * Math.min(1, p * 7);
      effects.moveTo(x + Math.cos(a) * 13, y + Math.sin(a) * 6)
        .lineTo(x + Math.cos(a + .12) * reach * .55, y + Math.sin(a + .12) * reach * .275)
        .lineTo(x + Math.cos(a) * reach, y + Math.sin(a) * reach * .5)
        .stroke({ color: 0xffb35b, width: 2 * (1 - p), alpha: .75 * (1 - p) ** 2 });
    }
    return true;
  }
  if (effect.kind === 'slash2' || effect.kind === 'destroy' || effect.kind === 'crushing' || effect.kind === 'slam') {
    const a = Math.atan2((Math.sin(effect.angle) + Math.cos(effect.angle)) * .43,
      (Math.cos(effect.angle) - Math.sin(effect.angle)) * .86);
    const offset = effect.kind === 'slash2' ? 45 : 0;
    const travel = effect.kind === 'destroy' ? skillArea('destroy', effect.level ?? 1).range * destroyTravelProgress(effect.age, effect.duration) : 0;
    const dx = Math.cos(effect.angle) * travel, dy = Math.sin(effect.angle) * travel;
    const px = x + Math.cos(a) * offset + (dx - dy) * .86;
    const py = y + Math.sin(a) * offset - 22 + (dx + dy) * .43;
    const second = effect.kind === 'slash2' && effect.age >= slash2SecondHit;
    const p = effect.kind === 'crushing' ? (effect.age % (effect.strikeInterval ?? .062)) / (effect.strikeInterval ?? .062)
      : second ? clamp((effect.age - slash2SecondHit) / .3) : clamp(effect.age / .4);
    const color = effect.kind === 'destroy' ? 0xff5679 : effect.kind === 'crushing' ? 0xa7dcff : 0xffcc76;
    sparks(layers, px, py, p, color, effect.kind === 'slam' ? 55 : 36, second ? 1.4 : .2);
    glint(layers, px, py, 30 * (1 - p), color, .65 * (1 - p) ** 2);
    return true;
  }
  if (effect.kind === 'rain') {
    const radius = projectedAreaRadii(effect.radius ?? skillArea('arrowRain', effect.level ?? 1).radius!);
    // Match the fourteen existing arrows' landing positions and phases exactly.
    for (let i = 0; i < 14; i++) {
      const a = i * 2.39996, spread = Math.sqrt((i + .5) / 14) * .86;
      const px = x + Math.cos(a) * radius.x * spread, py = y + Math.sin(a) * radius.y * spread;
      const fall = (effect.age * 2.5 + i / 14) % 1;
      if (fall < .9) {
        effects.moveTo(px, py - 145 * (1 - fall) - 26).lineTo(px, py - 145 * (1 - fall))
          .stroke({ color: 0xffd88a, width: 1.4, alpha: .4 * Math.min(1, fall * 5, (1 - t) * 6) });
      } else glint(layers, px, py, 12 * (1 - (fall - .9) * 10), 0xffe6af, .7 * (1 - t));
    }
    return true;
  }
  if (effect.kind === 'nova') {
    const radius = projectedAreaRadii(effect.radius ?? skillArea('frostNova', effect.level ?? 1).radius!);
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5;
      const spread = .25 + .65 * Math.sqrt(t);
      const px = x + Math.cos(a) * radius.x * spread, py = y + Math.sin(a) * radius.y * spread;
      glint(layers, px, py - 12, 9 * Math.sin(Math.PI * t), 0xb9efff, .7 * (1 - t));
    }
    glow.ellipse(x, y, radius.x * .3, radius.y * .3).fill({ color: 0x93dcff, alpha: .08 * (1 - t) });
    return true;
  }
  return false;
}
