/** Unscaled dial layout: 280px square, center at 140. */
export const DIAL_CENTER = 140;

/**
 * A touch point in dial terms: angle around the dial's real center (degrees,
 * clockwise from 3 o'clock), distance from center and position in the dial's
 * own unscaled 280px layout. Works when the dial is shrunk with a CSS scale.
 */
export function dialPoint(
  rect: { left: number; top: number; width: number; height: number },
  x: number,
  y: number
): { angle: number; dist: number; lx: number; ly: number } {
  const scale = rect.width > 0 ? rect.width / (DIAL_CENTER * 2) : 1;
  const dx = x - (rect.left + rect.width / 2);
  const dy = y - (rect.top + rect.height / 2);
  return {
    angle: (Math.atan2(dy, dx) * 180) / Math.PI,
    dist: Math.hypot(dx, dy) / scale,
    lx: DIAL_CENTER + dx / scale,
    ly: DIAL_CENTER + dy / scale,
  };
}
