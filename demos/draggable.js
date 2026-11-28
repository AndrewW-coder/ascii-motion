// createDraggable + spring: grab the blob, throw it, and a spring that starts with the throw's
// velocity carries it into the nearest slot. Unlike the other demos this one is driven by
// physics on real time rather than by seeking the timeline; the timeline only pulses the slots.
import { createTimeline, createDraggable, createAnimatable, stagger, spring, springParams, springState } from '../lib/index.js';

// Kept across rebuilds (resizing), so tuning survives.
const cfg = { bounce: 0.5, duration: 600 };
const TAIL = 7;

export default {
  id: 'draggable',
  title: 'Draggable + spring',
  blurb: 'Grab the blob and throw it. While you drag, the last 100 ms of pointer movement gives its velocity. On release that velocity is projected forward to choose the nearest slot, and a spring starting at the same velocity carries it there, so a hard flick overshoots and a gentle drop barely wobbles. Pulling past the edge rubber-bands. The tail is a chain of createAnimatable springs, each chasing the one before. Click a slot to send the blob there. Keys: - and = change bounce, [ and ] change duration, W A S D move between slots.',
  code: `
const draggable = createDraggable(blob, {
  container: bounds,
  snap: slots,                 // nearest slot to the projected throw
  releaseSpring: spring({ bounce: .5, duration: 600 }),
  velocityMultiplier: 1,
  onRelease: (d) => log(d.velocity),
  onSettle: () => pulse(slot),
});

// each tail segment springs toward the one in front
const tail = segments.map((seg, i) =>
  createAnimatable(seg, { x: { bounce: .3, duration: 300 + i * 40 },
                          y: { bounce: .3, duration: 300 + i * 40 } }));
onTick(() => tail.forEach((a, i) =>
  a.to('x', prev(i).x).to('y', prev(i).y)));

// slots breathe on a looping timeline
createTimeline({ loop: true })
  .add(slots, { glow: [{ to: 1 }, { to: 0 }],
                delay: stagger(120, { grid: [3, 3], from: 'center' }) });`,

  build({ cols, rows, aspect }) {
    // Layout: 3x3 slots over the stage; below them the spring graph, then the status line.
    const top = 1, bottom = rows - 10;
    // Slots fill their share of the grid (with a gap), and the blob sits inside a slot.
    const hh = Math.max(2, Math.floor(((bottom - top) * 0.3) / 2) - 1);
    const hw = Math.max(4, Math.min(Math.round(hh * aspect * 1.2), Math.floor((cols * 0.3) / 2) - 2));
    const R = Math.max(2, Math.min(hw, hh * aspect) / 1.6); // blob radius, in columns
    const xs = [0.2, 0.5, 0.8].map((f) => Math.round(cols * f));
    const ys = [0.2, 0.5, 0.8].map((f) => Math.round(top + (bottom - top) * f));
    const slots = [];
    for (const y of ys) for (const x of xs) slots.push({ x, y, glow: 0 });
    const container = [R, top + R / aspect, cols - 1 - R, bottom - R / aspect];

    const blob = { x: slots[4].x, y: slots[4].y };
    const press = { s: 1 };
    const pressAnim = createAnimatable(press, { s: { bounce: 0.6, duration: 350 } });
    let since = Infinity; // ms of physics time since the last release
    let releasePos = null, hover = false, flash = 0;

    const d = createDraggable(blob, {
      container, snap: slots, aspect, releaseSpring: cfg, rubber: R * 1.2,
      onGrab: () => { pressAnim.to('s', 1.12); },
      onRelease: () => { pressAnim.to('s', 1); since = 0; releasePos = { ...blob }; },
      onSettle: () => { flash = 1; },
    });
    d.destination = slots[4];
    d.snapIndex = 4;

    const tail = Array.from({ length: TAIL }, (_, i) => {
      const seg = { x: blob.x, y: blob.y };
      const o = { bounce: 0.3, duration: 260 + i * 45 };
      return { seg, anim: createAnimatable(seg, { x: o, y: o }) };
    });

    const timeline = createTimeline({ loop: true })
      .label('pulse')
      .add(slots, {
        glow: [{ to: 1, duration: 380, ease: 'outQuad' }, { to: 0, duration: 900, ease: 'inOutSine' }],
        delay: stagger(120, { grid: [3, 3], from: 'center' }),
      })
      .add([], { duration: 900 });

    const sendTo = (i) => { d.snapIndex = i; d.animateTo(slots[i]); since = 0; releasePos = null; };
    const hit = (x, y) => Math.hypot(x - blob.x, (y - blob.y) * aspect) < R * 1.35;

    // ---- drawing helpers ----
    function drawSlot(s, slot, i) {
      const active = i === d.snapIndex;
      const ink = active ? 0.45 + 0.35 * flash : 0.1 + 0.3 * slot.glow;
      const x0 = slot.x - hw, x1 = slot.x + hw, y0 = slot.y - hh, y1 = slot.y + hh;
      for (let x = x0 + 1; x < x1; x++) { s.max(x, y0, ink); s.max(x, y1, ink); }
      for (let y = y0 + 1; y < y1; y++) { s.max(x0, y, ink); s.max(x1, y, ink); }
      if (active) for (const [cx, cy] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) s.put(cx, cy, '+');
    }

    function drawBlob(s) {
      const vx = d.velocity.x, vy = d.velocity.y * aspect; // velocity in round (u, v) units
      const speed = Math.hypot(vx, vy);
      const k = 1 + Math.min(0.75, speed / 220); // stretch along the motion, squash across it
      const dx = speed > 1e-3 ? vx / speed : 1, dy = speed > 1e-3 ? vy / speed : 0;
      const Rs = R * press.s, ra = Rs * k, rp = Rs / Math.sqrt(k);
      const cu = blob.x, cv = blob.y * aspect;
      s.field((u, v) => {
        const du = u - cu, dv = v - cv;
        if (Math.abs(du) > ra + 2 || Math.abs(dv) > ra + 2) return 0;
        const a = du * dx + dv * dy, p = -du * dy + dv * dx;
        const q = Math.hypot(a / ra, p / rp);
        const dist = (q - 1) * rp; // approximate distance to the outline, in cells
        if (dist > 1) return 0;
        const edge = Math.min(1, (1 - dist) / 2);
        // Shade like a ball lit from the top left: height from the ellipse, normal from the offset.
        const z = Math.sqrt(Math.max(0, 1 - q * q));
        const lambert = Math.max(0, (-0.45 * du) / Rs + (-0.5 * dv) / Rs + 0.75 * z);
        return edge * (0.28 + 0.72 * Math.min(1, lambert + (d.dragging ? 0.1 : 0)));
      });
    }

    function drawGraph(s) {
      // The release spring's curve (one axis, normalised 0 -> 1), with a playhead at time since release.
      const W = Math.min(40, Math.floor(cols * 0.4)), H = 5, gx = 1, gy = rows - 2 - H;
      const p = springParams(cfg), T = spring(cfg).settlingDuration;
      // Each row is split in three, so the line has triple vertical resolution: ' - _ per sub-row.
      const yOf = (val) => gy + (H - 0.5) - (val / 1.5) * (H - 0.5);
      const plot = (x, val, chars = "'-_") => {
        const y = Math.max(gy, Math.min(gy + H - 0.01, yOf(val)));
        const row = Math.floor(y);
        s.put(x, row, chars[Math.min(2, Math.floor((y - row) * 3))]);
      };
      for (let i = 0; i < W; i++) s.max(gx + i, Math.floor(yOf(1)), 0.12); // target line
      for (let i = 0; i < W; i++) plot(gx + i, 1 + springState(-1, 0, ((i / (W - 1)) * T) / 1000, p)[0]);
      if (since < T) {
        const i = Math.round((since / T) * (W - 1));
        for (let y = gy; y < gy + H; y++) s.put(gx + i, y, ':');
        plot(gx + i, 1 + springState(-1, 0, since / 1000, p)[0], 'ooo');
      }
      s.text(gx, gy - 1, `spring({ bounce: ${cfg.bounce.toFixed(2)}, duration: ${cfg.duration} })  ${T} ms to settle`);
    }

    return {
      timeline,
      ramp: ' .:-=+*#%@',
      get cursor() { return d.dragging ? 'grabbing' : hover ? 'grab' : 'pointer'; },

      tick(dt, now) {
        d.tick(dt);
        pressAnim.tick(dt);
        since += dt;
        flash = Math.max(0, flash - dt / 500);
        tail.forEach(({ anim }, i) => {
          const lead = i ? tail[i - 1].seg : blob;
          anim.to('x', lead.x).to('y', lead.y).tick(dt);
        });
      },

      onPointerDown(x, y, now) {
        if (hit(x, y)) { d.grab(x, y, now); since = Infinity; return true; }
        // Clicking a slot sends the blob there.
        const i = slots.findIndex((sl) => Math.abs(x - sl.x) <= hw && Math.abs(y - sl.y) <= hh);
        if (i >= 0) sendTo(i);
        return false;
      },
      onPointerMove(x, y, now) { hover = hit(x, y); d.move(x, y, now); },
      onPointerUp(x, y, now) { d.release(now); },

      onKey(key) {
        const col = d.snapIndex % 3, row = Math.floor(d.snapIndex / 3);
        const move = { w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0] }[key.toLowerCase()];
        if (move) {
          const c = Math.max(0, Math.min(2, col + move[0])), r = Math.max(0, Math.min(2, row + move[1]));
          sendTo(r * 3 + c);
          return true;
        }
        const tune = { '-': ['bounce', -0.1], '=': ['bounce', 0.1], '+': ['bounce', 0.1], '[': ['duration', -100], ']': ['duration', 100] }[key];
        if (!tune) return false;
        const [k, step] = tune;
        cfg[k] = k === 'bounce' ? Math.round(Math.max(-0.5, Math.min(0.9, cfg[k] + step)) * 100) / 100
                                : Math.max(200, Math.min(2000, cfg[k] + step));
        d.setSpring(cfg);
        return true;
      },

      draw(s) {
        slots.forEach((sl, i) => drawSlot(s, sl, i));
        // Throw: the line from the release point to where the velocity projected it.
        if (releasePos && d.projected && since < 900) {
          const fade = 1 - since / 900, n = 24, a = releasePos, b = d.projected;
          for (let k = 1; k <= n; k++) if (k % 2) s.max(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, 0.35 * fade);
          if (fade > 0.3) s.put(b.x, b.y, 'x');
        }
        tail.forEach(({ seg }, i) => {
          const f = 1 - i / TAIL;
          s.splat(seg.x, seg.y, 0.25 + 0.6 * f);
        });
        drawBlob(s);
        drawGraph(s);

        const v = Math.hypot(d.velocity.x, d.velocity.y * aspect);
        const state = d.dragging ? 'dragging' : d.settled ? 'settled' : 'springing';
        s.text(1, rows - 1, `${state.padEnd(9)}  x ${blob.x.toFixed(1).padStart(5)}  y ${blob.y.toFixed(1).padStart(4)}  v ${Math.round(v).toString().padStart(4)} cells/s  slot ${d.snapIndex + 1}    [-/=] bounce  [[/]] duration  [wasd] move`);
      },
    };
  },
};
