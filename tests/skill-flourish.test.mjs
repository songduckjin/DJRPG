import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
const { drawSkillFlourish } = await import('../src/game/render/skillFlourish.ts');
const { METEOR_IMPACT_PROGRESS } = await import('../src/game/battle/skillAreas.ts');

function canvas() {
  const calls = [];
  const graphics = new Proxy({}, { get: (_, method) => (...args) => {
    for (const value of args) {
      if (typeof value === 'number') assert(Number.isFinite(value));
      if (value && typeof value === 'object' && 'alpha' in value) assert(value.alpha >= 0 && value.alpha <= 1);
    }
    calls.push([method, ...args]); return graphics;
  }});
  return { effects: graphics, glow: graphics, calls };
}
const effect = (patch) => Object.freeze({ kind: 'shot', source: 'fireBolt', variant: 'fire',
  x: 0, y: 0, tx: 100, ty: 0, duration: 1, age: .5, angle: 0, ...patch });

test('projectile ribbons start after launch and stop at the projectile, not at the target', () => {
  const c = canvas();
  assert.equal(drawSkillFlourish(c, effect({ launch: .6 }), 0, 0), false);
  assert.equal(c.calls.length, 0);
  drawSkillFlourish(c, effect({ launch: .2 }), 0, 0);
  const headX = 86 * .375, headY = 43 * .375 - 20;
  assert.equal(c.calls[0][0], 'moveTo');
  assert(Math.abs(c.calls[0][1] - headX) < 1e-8);
  assert(Math.abs(c.calls[0][2] - headY) < 1e-8);
  const tailEnd = c.calls[1];
  assert(tailEnd[1] <= headX && tailEnd[1] >= 0);
});

test('meteor debris begins only at the combat impact phase', () => {
  const c = canvas();
  const meteor = { kind: 'burst', source: 'meteorStrike', radius: 110 };
  assert.equal(drawSkillFlourish(c, effect({ ...meteor, age: METEOR_IMPACT_PROGRESS - .01 }), 0, 0), false);
  assert.equal(c.calls.length, 0);
  assert.equal(drawSkillFlourish(c, effect({ ...meteor, age: METEOR_IMPACT_PROGRESS + .05 }), 0, 0), true);
  assert(c.calls.length > 0);
});

test('decoration is deterministic, read-only, and finite across active effect lifetimes', () => {
  for (const kind of ['shot', 'chainArc', 'impactArea', 'burst', 'slash2', 'destroy', 'crushing', 'slam', 'rain', 'nova']) {
    for (const age of [0, .01, .18, .49, .75, .99, 1]) {
      const e = effect({ kind, age, source: kind === 'burst' ? 'meteorStrike' : 'fireBolt' });
      const a = canvas(), b = canvas();
      drawSkillFlourish(a, e, 120, 250);
      drawSkillFlourish(b, e, 120, 250);
      assert.deepEqual(a.calls, b.calls);
      assert(a.calls.length < 130, `${kind}: bounded drawing work`);
      if (age === 1) assert.equal(a.calls.length, 0);
    }
  }
});

test('ordinary attacks, expired effects, and zero-length projectiles add no decoration', () => {
  for (const patch of [{ source: undefined }, { duration: 0 }, { age: 1 }, { age: NaN }, { tx: 0, ty: 0 }, { kind: 'enemyStrike' }]) {
    const c = canvas();
    assert.equal(drawSkillFlourish(c, effect(patch), 0, 0), false);
    assert.equal(c.calls.length, 0);
  }
});
