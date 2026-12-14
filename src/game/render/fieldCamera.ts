import { projectArenaPoint } from '../combat/bounds';

type Point = { x: number; y: number };

// The spawn band already leaves 30px horizontally and 46px vertically.
const MAX_DEAD_ZONE_X = 28;
const MAX_DEAD_ZONE_Y = 44;
const [projectionX, projectionY] = projectArenaPoint(1, 0, 0, 0);

/**
 * Keep the field still while the hero walks within a small central window.
 * Outside it, move the camera by only the excess; never recenter on stopping.
 * These offsets are visual only; the player, monsters and spawns are untouched.
 */
export function followFieldCamera(previous: Point, hero: Point, width: number, height: number): Point {
  const [x, y] = projectArenaPoint(hero.x - previous.x, hero.y - previous.y, 0, 0);
  const limitX = Math.min(MAX_DEAD_ZONE_X, width * .08);
  const limitY = Math.min(MAX_DEAD_ZONE_Y, height * .08);
  const dx = x - Math.max(-limitX, Math.min(limitX, x));
  const dy = y - Math.max(-limitY, Math.min(limitY, y));
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return previous;
  const horizontal = dx / projectionX;
  const vertical = dy / projectionY;
  return {
    x: previous.x + (horizontal + vertical) / 2,
    y: previous.y + (vertical - horizontal) / 2
  };
}
