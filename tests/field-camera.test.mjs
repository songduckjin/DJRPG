import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
const { followFieldCamera } = await import('../src/game/render/fieldCamera.ts');
const { projectArenaPoint } = await import('../src/game/combat/bounds.ts');

const origin = { x: 0, y: 0 };
const screen = (point, camera, width = 390, height = 844) =>
  projectArenaPoint(point.x - camera.x, point.y - camera.y, width, height);

test('during short walks toward an enemy the hero moves on screen and the map stays put', () => {
  const hero = { x: 15, y: 0 };
  const enemy = { x: 150, y: 0 };
  const camera = followFieldCamera(origin, hero, 390, 844);
  assert.equal(camera, origin);
  assert.deepEqual(screen(enemy, camera), screen(enemy, origin));
  assert(screen(hero, camera)[0] > screen(origin, origin)[0]);
  assert(screen(hero, camera)[1] > screen(origin, origin)[1]);
});

test('long pursuit follows the excess in all directions; hero stays in view and is not centered', () => {
  for (const [w, h] of [[320, 568], [390, 844], [540, 914], [844, 390]]) {
    for (const hero of [{x:200,y:50}, {x:-200,y:50}, {x:50,y:200}, {x:50,y:-200}]) {
      const camera = followFieldCamera(origin, hero, w, h);
      const [hx, hy] = screen(hero, camera, w, h);
      assert(Math.abs(hx - w / 2) <= Math.min(28, w * .08) + 1e-8);
      assert(Math.abs(hy - h / 2) <= Math.min(44, h * .08) + 1e-8);
      assert.notDeepEqual([hx,hy], [w/2,h/2]);
      assert.equal(followFieldCamera(camera, hero, w, h), camera, 'idle must not reframe');
    }
  }
});

test('changing direction first moves the hero rather than instantly sliding the map back', () => {
  const hero = { x: 180, y: 0 };
  const camera = followFieldCamera(origin, hero, 390, 844);
  const back = { x: 168, y: 0 };
  assert.equal(followFieldCamera(camera, back, 390, 844), camera);
  assert(screen(back, camera)[0] < screen(hero, camera)[0]);
});
