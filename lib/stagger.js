// stagger(value, params): a function-based value that spreads a number (or a [from, to] range)
// across targets by their distance from a starting point, following anime.js v4.
import { parseEase } from './ease.js';
import { seededRandom } from './util.js';

/**
 * @param {number|[number,number]} value  step per unit of distance, or a range spread over all targets
 * @param {object} p
 *   start     added to every value (number steps only)
 *   from      'first' | 'center' | 'last' | 'random' | index
 *   reversed  flip the order
 *   ease      ease applied to the distance distribution
 *   grid      [cols, rows] to measure 2D distance
 *   axis      'x' | 'y' to measure along one grid axis only
 *   modifier  fn applied to the result
 * @returns {(target, index, total) => number}
 */
export function stagger(value, { start = 0, from = 'first', reversed = false, ease, grid, axis, modifier, seed = 7 } = {}) {
  const isRange = Array.isArray(value);
  const easeFn = ease ? parseEase(ease) : null;
  let cachedTotal = -1, dist = null, maxDist = 0;

  const compute = (total) => {
    dist = new Array(total);
    let fromIndex;
    if (from === 'first' || from === 'random') fromIndex = 0;
    else if (from === 'center') fromIndex = (total - 1) / 2;
    else if (from === 'last') fromIndex = total - 1;
    else fromIndex = from;

    for (let k = 0; k < total; k++) {
      if (!grid) dist[k] = Math.abs(fromIndex - k);
      else {
        const [gc, gr] = grid;
        const fx = from === 'center' ? (gc - 1) / 2 : fromIndex % gc;
        const fy = from === 'center' ? (gr - 1) / 2 : Math.floor(fromIndex / gc);
        const dx = fx - (k % gc), dy = fy - Math.floor(k / gc);
        dist[k] = axis === 'x' ? -dx : axis === 'y' ? -dy : Math.sqrt(dx * dx + dy * dy);
      }
    }
    if (from === 'random') {
      const rnd = seededRandom(seed);
      for (let k = total - 1; k > 0; k--) {
        const j = Math.floor(rnd() * (k + 1));
        [dist[k], dist[j]] = [dist[j], dist[k]];
      }
    }
    if (axis) {
      // Shift so the smallest value is 0: along an axis distances can be negative.
      const min = Math.min(...dist);
      for (let k = 0; k < total; k++) dist[k] -= min;
    }
    maxDist = Math.max(...dist, 0);
    if (easeFn && maxDist > 0) for (let k = 0; k < total; k++) dist[k] = easeFn(dist[k] / maxDist) * maxDist;
    if (reversed) for (let k = 0; k < total; k++) dist[k] = maxDist - dist[k];
    cachedTotal = total;
  };

  return (_target, i, total) => {
    if (total !== cachedTotal) compute(total);
    const d = dist[i];
    let v;
    if (isRange) v = value[0] + (maxDist ? d / maxDist : 0) * (value[1] - value[0]);
    else v = start + d * value;
    return modifier ? modifier(v) : v;
  };
}
