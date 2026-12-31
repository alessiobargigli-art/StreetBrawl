/**
 * Procedural animation layered on top of the sprite frames. Pure functions of state and time,
 * expressed in the fighter's own frame: origin at the feet, +x is the way they are facing.
 */
export interface Pose { dx: number; dy: number; rot: number; sx: number; sy: number }

const FALL_MS = 260;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => 1 - (1 - clamp(v)) ** 3;
const rest = (): Pose => ({ dx: 0, dy: 0, rot: 0, sx: 1, sy: 1 });

/** `lying` is true when the sprite frame is already horizontal (heroes and bosses on the floor). */
export function poseFor(state: string, action: string, ms: number, seed: number, lying: boolean): Pose {
  const p = rest();
  if (state === 'idle') {
    const breath = Math.sin(ms / 260 + seed * 1.7);
    p.sy = 1 + breath * 0.022;
    p.sx = 1 - breath * 0.012;
  } else if (state === 'windup' || state.startsWith('telegraph')) {
    const k = ease(ms / 220);
    p.dx = -10 * k + Math.sin(ms / 22) * 1.6;
    p.rot = -0.14 * k;
    p.sy = 1 - 0.06 * k;
    p.sx = 1 + 0.05 * k;
  } else if (state === 'attack' || state.startsWith('special')) {
    const kick = action === 'kick';
    // Short pull back, fast lunge, slower recovery.
    const hitAt = kick ? 170 : 100;
    const reach = kick ? 16 : 20;
    if (ms < hitAt * 0.6) {
      p.dx = -7;
      p.rot = -0.08;
    } else {
      const k = ms < hitAt * 1.8 ? ease((ms - hitAt * 0.6) / (hitAt * 0.5)) : 1 - clamp((ms - hitAt * 1.8) / 160);
      p.dx = reach * k;
      p.rot = (kick ? -0.1 : 0.12) * k;
      p.sx = 1 + 0.08 * k;
      p.sy = 1 - 0.04 * k;
    }
  } else if (state === 'hurt') {
    const k = 1 - clamp(ms / 300);
    p.dx = -12 * k;
    p.rot = -0.22 * k;
    p.sy = 1 - 0.1 * k;
    p.sx = 1 + 0.08 * k;
  } else if (state === 'down' || state === 'ko') {
    const t = clamp(ms / FALL_MS);
    p.dx = -26 * ease(t);
    p.dy = -Math.sin(t * Math.PI) * 46;
    if (lying) p.rot = -0.5 * Math.sin(t * Math.PI);
    else {
      // These frames already lean back, so less than 90 degrees lays them flat.
      p.rot = -1.2 * ease(t);
      p.dy -= 24 * ease(t);
    }
    if (ms >= FALL_MS && ms < FALL_MS + 110) {
      p.sy = 0.86;
      p.sx = 1.12;
    }
  } else if (state === 'getup') {
    const k = 1 - ease(ms / 300);
    p.rot = lying ? 0 : -1.2 * k;
    p.dy = lying ? 0 : -24 * k;
    p.dx = lying ? 0 : -26 * k;
    p.sy = 1 - 0.14 * k;
  } else if (state === 'jump') {
    const k = 1 - clamp(ms / 200);
    p.sy = 1 + 0.12 * k;
    p.sx = 1 - 0.08 * k;
  } else if (state === 'land') {
    const k = 1 - clamp(ms / 140);
    p.sy = 1 - 0.16 * k;
    p.sx = 1 + 0.12 * k;
  }
  return p;
}

/** Time window in which a swing trail is visible. */
export function trailAlpha(state: string, action: string, ms: number) {
  if (state !== 'attack') return 0;
  const hitAt = action === 'kick' ? 170 : 100;
  return ms < hitAt * 0.7 || ms > hitAt + 110 ? 0 : 1 - Math.abs(ms - hitAt) / 120;
}

export const LANDING_MS = FALL_MS;
