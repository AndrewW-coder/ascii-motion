// Site to ASCII: paste a link, then scroll through the whole site redrawn in characters.
// A static page can't load another site's HTML (CORS), so ask a screenshot service for a full-length
// picture of it and sample that picture cell by cell. Rows are converted only when they scroll into
// view, so long pages stay quick. The characters are alive: they decode as rows arrive, twinkle
// while idle, smear sideways when you scroll fast, and a lens under the cursor shows more detail.

const RAMPS = { mono: ' .:-=+*#%@', color: ' .:-=+*#%@', fine: " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$" };

// Screenshot services that send Access-Control-Allow-Origin: *, so their pixels can be read.
// Both answer with a GIF placeholder while a new screenshot is still being taken: retry then.
// thum.io returns the whole page; mShots stops at 3072 px tall.
const PROVIDERS = [
    { name: 'thum.io', tries: 6, wait: 3000, src: (u) => `https://image.thum.io/get/width/1280/fullpage/${u}` },
    { name: 'mShots', tries: 8, wait: 2500, src: (u) => `https://s0.wp.com/mshots/v1/${encodeURIComponent(u)}?vpw=1280&vph=3072&w=1280&h=3072` },
];

const SW = 4, SH = 8;       // each cell is sampled as a 4 × 8 grid of sub-pixels
const CHUNK = 24;           // rows converted at a time
const MAX_ROWS = 2000;      // very long pages are cut here
// The lens zooms until a lens cell covers about this many source pixels, so a letter of body text
// (about 7 px wide) spans four or so characters and can be read.
const LENS_PX = 1.7;
const AMBER = 0xe0b664, PAGE = 0x0d0e0f;

const $ = (id) => document.getElementById(id);
const form = $('mirror-form');
if (form) init();

// A small, repeatable hash in [0, 1), for per-cell randomness that doesn't flicker between frames.
function hash(a, b = 0) {
    let h = Math.imul(a, 374761393) ^ Math.imul(b + 1, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pack = (r, g, b) => (clamp(Math.round(r), 0, 255) << 16) | (clamp(Math.round(g), 0, 255) << 8) | clamp(Math.round(b), 0, 255);
const css = new Map();
const colour = (c) => css.get(c) ?? (css.set(c, `#${c.toString(16).padStart(6, '0')}`), css.get(c));

function init() {
    const input = $('mirror-url'), cv = $('mirror-canvas'), status = $('mirror-status');
    const title = $('mirror-title'), open = $('mirror-open'), copy = $('mirror-copy');
    const colsSel = $('mirror-cols'), modeSel = $('mirror-mode'), go = $('mirror-go');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isStill = () => reduced.matches;
    let token = 0, shot = null, doc = null;
    colsSel.value = cv.clientWidth < 600 ? '80' : '160'; // phones: fewer, bigger characters

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const say = (msg, kind = '') => { status.textContent = msg; status.dataset.kind = kind; };

    function normalize(raw) {
        let s = raw.trim();
        if (!s) return null;
        if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
        try {
            const u = new URL(s);
            if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
            return u.href;
        } catch { return null; }
    }

    // Fetch a real screenshot (not a placeholder) from the first provider that gives one.
    async function screenshot(url, mine) {
        for (const p of PROVIDERS) {
            for (let n = 0; n < p.tries; n++) {
                if (mine !== token) return null;
                try {
                    const res = await fetch(p.src(url), { cache: 'no-store', referrerPolicy: 'no-referrer' });
                    if (!res.ok) break;
                    const blob = await res.blob();
                    if (blob.type.startsWith('image/') && blob.type !== 'image/gif') return { img: await createImageBitmap(blob), provider: p.name };
                } catch { break; } // network or CORS failure: try the next provider
                say(`${p.name} is taking the screenshot${'.'.repeat(1 + (n % 3))}`);
                await sleep(p.wait);
            }
        }
        return null;
    }

    // ---- sampling ----
    const scratch = document.createElement('canvas');
    const sctx = scratch.getContext('2d', { willReadFrequently: true });
    // Pixels of the source rectangle (sx, sy, sw, sh), scaled to w × h.
    function sample(img, sx, sy, sw, sh, w, h) {
        scratch.width = w; scratch.height = h;
        sctx.clearRect(0, 0, w, h);
        sctx.imageSmoothingQuality = 'high';
        sctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
        return sctx.getImageData(0, 0, w, h).data;
    }

    // How much of each sub-pixel every printable character covers, in this font.
    let glyphs = null;
    function glyphSet() {
        if (glyphs) return glyphs;
        const family = getComputedStyle(cv).fontFamily, fs = 64;
        const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
        g.font = `${fs}px ${family}`;
        const cw = g.measureText('M').width / fs;
        const W = Math.round(cw * fs), H = Math.round(1.2 * fs);
        c.width = W; c.height = H;
        g.font = `${fs}px ${family}`; g.textBaseline = 'middle'; g.fillStyle = '#fff';
        const masks = [], area = (W / SW) * (H / SH);
        for (let k = 32; k < 127; k++) {
            g.clearRect(0, 0, W, H);
            g.fillText(String.fromCharCode(k), 0, H / 2);
            const d = g.getImageData(0, 0, W, H).data, m = new Float32Array(SW * SH);
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                m[Math.min(SH - 1, ((y * SH) / H) | 0) * SW + Math.min(SW - 1, ((x * SW) / W) | 0)] += d[(y * W + x) * 4 + 3] / 255;
            }
            for (let i = 0; i < m.length; i++) m[i] /= area;
            masks.push(m);
        }
        return (glyphs = { masks, cw, family });
    }

    // The page background (most common colour) and how strong "full ink" is, for the ramp styles.
    function globals(img, cols, rows, srcCellH) {
        const h = Math.min(rows, 600);
        const px = sample(img, 0, 0, img.width, rows * srcCellH, cols, h), n = cols * h;
        const counts = new Map();
        for (let i = 0; i < n; i++) {
            const key = ((px[i * 4] >> 4) << 8) | ((px[i * 4 + 1] >> 4) << 4) | (px[i * 4 + 2] >> 4);
            counts.set(key, (counts.get(key) || 0) + 1);
        }
        let bgKey = 0, best = -1;
        for (const [k, c] of counts) if (c > best) { best = c; bgKey = k; }
        const bg = [((bgKey >> 8) & 15) * 17, ((bgKey >> 4) & 15) * 17, (bgKey & 15) * 17];
        const ink = [];
        for (let i = 0; i < n; i++) {
            const v = inkOf(px[i * 4], px[i * 4 + 1], px[i * 4 + 2], bg);
            if (v > 0.04) ink.push(v);
        }
        ink.sort((a, b) => a - b);
        // Scale by the cells that aren't background, so one big dark bar doesn't wash out the text.
        return { bg, top: Math.max(0.12, ink.length ? ink[Math.floor(ink.length * 0.85)] : 1) };
    }
    const inkOf = (r, g, b, bg) => Math.sqrt(0.3 * (r - bg[0]) ** 2 + 0.59 * (g - bg[1]) ** 2 + 0.11 * (b - bg[2]) ** 2) / 255;

    function makeDoc(img, cols, mode) {
        const { cw } = glyphSet();
        const aspect = 1.2 / cw; // cell height / width
        const srcCellW = img.width / cols, srcCellH = srcCellW * aspect;
        const rows = Math.max(1, Math.min(MAX_ROWS, Math.floor(img.height / srcCellH)));
        const noise = mode === 'true'
            ? Array.from({ length: 94 }, (_, k) => 33 + k)
            : [...RAMPS[mode].slice(1)].map((c) => c.charCodeAt(0));
        return { img, cols, rows, mode, aspect, cw, srcCellW, srcCellH, noise, G: globals(img, cols, rows, srcCellH), chunks: new Map() };
    }

    // Convert one cell of a sampled block (px is w wide) into a character and two colours.
    const P = new Float32Array(SW * SH * 3), M = new Float32Array(SW * SH);
    function convertCell(px, w, cx, ry, d, out, i) {
        const n = SW * SH;
        let lo = 0, hi = 0, loL = 1e9, hiL = -1, mr = 0, mg = 0, mb = 0;
        for (let sy = 0, s = 0; sy < SH; sy++) for (let sx = 0; sx < SW; sx++, s++) {
            const o = ((ry * SH + sy) * w + cx * SW + sx) * 4;
            const r = px[o], g = px[o + 1], b = px[o + 2];
            P[s * 3] = r; P[s * 3 + 1] = g; P[s * 3 + 2] = b;
            mr += r; mg += g; mb += b;
            const l = 0.3 * r + 0.59 * g + 0.11 * b;
            if (l < loL) { loL = l; lo = s; }
            if (l > hiL) { hiL = l; hi = s; }
        }
        if (d.mode !== 'true') {
            // Ramp styles: the cell's average colour, measured against the page background.
            mr /= n; mg /= n; mb /= n;
            const { bg, top } = d.G, ink = inkOf(mr, mg, mb, bg);
            const v = Math.min(1, ink / top) ** 0.7; // lift faint cells a little
            const ramp = RAMPS[d.mode];
            const blank = ink < 0.035 || v < 0.06;
            out.code[i] = blank ? 32 : ramp.charCodeAt(Math.max(1, Math.round(v * (ramp.length - 1))));
            if (d.mode === 'color') {
                // Thin text averages towards the background when shrunk into one cell: push it back out.
                const gain = 1 / Math.max(0.35, v);
                out.fg[i] = pack(bg[0] + (mr - bg[0]) * gain, bg[1] + (mg - bg[1]) * gain, bg[2] + (mb - bg[2]) * gain);
                out.bg[i] = pack(bg[0], bg[1], bg[2]);
            } else { out.fg[i] = AMBER; out.bg[i] = PAGE; }
            return;
        }
        // True colour: split the sub-pixels into two colours (2-means, seeded with the darkest and lightest).
        const a = [P[lo * 3], P[lo * 3 + 1], P[lo * 3 + 2]], b = [P[hi * 3], P[hi * 3 + 1], P[hi * 3 + 2]];
        let na = 0;
        for (let it = 0; it < 3; it++) {
            let ar = 0, ag = 0, ab = 0, br = 0, bgg = 0, bb = 0;
            na = 0;
            for (let s = 0; s < n; s++) {
                const r = P[s * 3], g = P[s * 3 + 1], bl = P[s * 3 + 2];
                const da = (r - a[0]) ** 2 + (g - a[1]) ** 2 + (bl - a[2]) ** 2;
                const db = (r - b[0]) ** 2 + (g - b[1]) ** 2 + (bl - b[2]) ** 2;
                if (da <= db) { ar += r; ag += g; ab += bl; na++; } else { br += r; bgg += g; bb += bl; }
            }
            const nb = n - na;
            if (na) { a[0] = ar / na; a[1] = ag / na; a[2] = ab / na; }
            if (nb) { b[0] = br / nb; b[1] = bgg / nb; b[2] = bb / nb; }
        }
        // The colour covering more of the cell is its background; the other is the ink.
        const [bg, fg] = na >= n - na ? [a, b] : [b, a];
        out.bg[i] = pack(bg[0], bg[1], bg[2]);
        out.fg[i] = pack(fg[0], fg[1], fg[2]);
        const dr = fg[0] - bg[0], dg = fg[1] - bg[1], db = fg[2] - bg[2], dd = dr * dr + dg * dg + db * db;
        if (dd < 24 * 24) { out.code[i] = 32; return; } // flat: just the colour
        // How far each sub-pixel is from background towards ink; then the closest glyph shape.
        for (let s = 0; s < n; s++) {
            const t = ((P[s * 3] - bg[0]) * dr + (P[s * 3 + 1] - bg[1]) * dg + (P[s * 3 + 2] - bg[2]) * db) / dd;
            M[s] = t < 0 ? 0 : t > 1 ? 1 : t;
        }
        const { masks } = glyphs;
        let best = 0, bestE = Infinity;
        for (let gI = 0; gI < masks.length; gI++) {
            const gm = masks[gI];
            let e = 0;
            for (let s = 0; s < n && e < bestE; s++) e += (M[s] - gm[s]) ** 2;
            if (e < bestE) { bestE = e; best = gI; }
        }
        out.code[i] = 32 + best;
    }

    // Rows [ci * CHUNK, ...) of the document, converted on first use.
    function chunk(d, ci) {
        let c = d.chunks.get(ci);
        if (c) return c;
        const r0 = ci * CHUNK, nr = Math.min(CHUNK, d.rows - r0), w = d.cols * SW;
        const px = sample(d.img, 0, r0 * d.srcCellH, d.img.width, nr * d.srcCellH, w, nr * SH);
        c = { code: new Uint8Array(d.cols * nr), fg: new Uint32Array(d.cols * nr), bg: new Uint32Array(d.cols * nr), born: -1 };
        for (let ry = 0; ry < nr; ry++) for (let cx = 0; cx < d.cols; cx++) convertCell(px, w, cx, ry, d, c, ry * d.cols + cx);
        d.chunks.set(ci, c);
        return c;
    }

    // ---- the view ----
    const view = { dpr: 1, cellW: 1, cellH: 1, rowsShown: 1 };
    let pos = 0, target = 0, vel = 0, fling = false, speed = 0, drag = null, lens = null;
    const maxScroll = () => (doc ? Math.max(0, doc.rows - view.rowsShown) : 0);

    function sizeView() {
        if (!doc) return;
        const dpr = window.devicePixelRatio || 1, cssW = cv.parentElement.clientWidth;
        const cellCss = cssW / doc.cols, cellHCss = cellCss * doc.aspect;
        const cssH = Math.max(200, Math.min(doc.rows * cellHCss, window.innerHeight * (cssW < 600 ? 0.6 : 0.72)));
        cv.width = Math.round(cssW * dpr); cv.height = Math.round(cssH * dpr);
        cv.style.height = `${cssH}px`;
        Object.assign(view, { dpr, cellW: cellCss * dpr, cellH: cellHCss * dpr, rowsShown: cssH / cellHCss });
        target = clamp(target, 0, maxScroll()); pos = clamp(pos, 0, maxScroll());
        dirty = true;
    }

    function drawCells(g, cols, row, c, lr, x0, y, still, now, tick, d, shift) {
        const { cellW, cellH } = view;
        // backgrounds, one rectangle per run of the same colour
        let run = 0, cur = c.bg[lr * cols];
        for (let x = 1; x <= cols; x++) {
            const b = x < cols ? c.bg[lr * cols + x] : -1;
            if (b !== cur) {
                g.fillStyle = colour(cur);
                g.fillRect(Math.floor(x0 + (run + shift) * cellW), Math.floor(y), Math.ceil((x - run) * cellW) + 1, Math.ceil(cellH) + 1);
                run = x; cur = b;
            }
        }
        // characters: still decoding for a moment after a chunk first appears, then twinkling now and then
        let fill = -1;
        const age = c.born < 0 ? 1e9 : now - c.born;
        for (let x = 0; x < cols; x++) {
            const k = lr * cols + x;
            let code = c.code[k];
            if (code === 32) continue;
            if (!still) {
                const id = row * cols + x;
                if (age < 140 + hash(id) * 560 || hash(id, tick) < 0.004) code = d.noise[Math.floor(hash(id, tick + 99) * d.noise.length)];
            }
            if (c.fg[k] !== fill) { fill = c.fg[k]; g.fillStyle = colour(fill); }
            g.fillText(String.fromCharCode(code), x0 + (x + shift) * cellW, y + cellH / 2);
        }
    }

    let dirty = true, settling = false;
    function draw(now, tick) {
        const g = cv.getContext('2d'), d = doc, still = isStill();
        const { cellW, cellH } = view;
        g.fillStyle = colour(d.mode === 'true' ? 0x000000 : d.mode === 'color' ? pack(...d.G.bg) : PAGE);
        g.fillRect(0, 0, cv.width, cv.height);
        g.font = `${cellW / d.cw}px ${glyphs.family}`;
        g.textBaseline = 'middle';
        const r0 = Math.floor(pos), off = (pos - r0) * cellH, shown = Math.ceil(view.rowsShown) + 1;
        settling = false;
        // Fast scrolling smears some rows sideways.
        const smear = still ? 0 : Math.min(6, speed * 60), smearOdds = Math.min(0.5, speed * 8);
        for (let r = r0; r < Math.min(d.rows, r0 + shown); r++) {
            const ci = Math.floor(r / CHUNK), c = chunk(d, ci);
            if (c.born < 0) c.born = now;
            if (now - c.born < 800) settling = true;
            const shift = smear >= 0.5 && hash(r, tick + 7) < smearOdds ? Math.round((hash(r, tick) - 0.5) * 2 * smear) : 0;
            drawCells(g, d.cols, r, c, r - ci * CHUNK, 0, (r - r0) * cellH - off, still, now, tick, d, shift);
        }
        // scroll position
        if (d.rows > view.rowsShown) {
            const h = Math.max(20 * view.dpr, (cv.height * view.rowsShown) / d.rows);
            const y = (cv.height - h) * (pos / maxScroll());
            g.fillStyle = 'rgba(242,184,75,.65)';
            g.fillRect(cv.width - 4 * view.dpr, y, 3 * view.dpr, h);
        }
        if (lens && !drag) drawLens(g, d);
    }

    // The lens: the area under the cursor, re-sampled several times finer, in a circle.
    const lensCells = { code: new Uint8Array(0), fg: new Uint32Array(0), bg: new Uint32Array(0), born: -1 };
    function drawLens(g, d) {
        const { cellW, cellH, dpr } = view;
        const R = Math.min(150, cv.clientWidth * 0.24) * dpr;
        const cx = lens.x * dpr, cy = lens.y * dpr;
        const nC = Math.ceil((2 * R) / cellW) + 2, nR = Math.ceil((2 * R) / cellH) + 2;
        // the source point under the cursor, and the size of one lens cell in the source
        const sx = (cx / cellW) * d.srcCellW, sy = (pos + cy / cellH) * d.srcCellH;
        const zoom = clamp(d.srcCellW / LENS_PX, 2, 6), zw = d.srcCellW / zoom, zh = d.srcCellH / zoom;
        const w = nC * SW, px = sample(d.img, sx - (nC / 2) * zw, sy - (nR / 2) * zh, nC * zw, nR * zh, w, nR * SH);
        if (lensCells.code.length < nC * nR) {
            lensCells.code = new Uint8Array(nC * nR); lensCells.fg = new Uint32Array(nC * nR); lensCells.bg = new Uint32Array(nC * nR);
        }
        for (let ry = 0; ry < nR; ry++) for (let x = 0; x < nC; x++) convertCell(px, w, x, ry, d, lensCells, ry * nC + x);
        g.save();
        g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
        const x0 = cx - (nC / 2) * cellW, y0 = cy - (nR / 2) * cellH;
        for (let ry = 0; ry < nR; ry++) drawCells(g, nC, ry, lensCells, ry, x0, y0 + ry * cellH, true, 0, 0, d, 0);
        g.restore();
        g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2);
        g.lineWidth = 1.5 * dpr; g.strokeStyle = '#f2b84b'; g.stroke();
    }

    // ---- the loop: runs while the view is on screen ----
    let raf = 0, last = 0, lastTick = -1, visible = true;
    function frame(now) {
        raf = 0;
        if (!doc) return;
        const dt = Math.min(64, now - (last || now));
        last = now;
        if (fling && !drag) {
            target += vel * dt;
            vel *= Math.exp(-dt / 320);
            if (Math.abs(vel) < 0.0005 || target <= 0 || target >= maxScroll()) fling = false;
        }
        target = clamp(target, 0, maxScroll());
        const prev = pos;
        pos = isStill() || drag ? target : pos + (target - pos) * (1 - Math.exp(-dt / 70));
        if (Math.abs(target - pos) < 0.002) pos = target;
        speed = dt ? Math.abs(pos - prev) / dt : 0;
        if (pos !== prev) dirty = true;
        const tick = Math.floor(now / 110);
        if (dirty || settling || speed > 0 || (!isStill() && tick !== lastTick)) {
            draw(now, tick);
            dirty = false; lastTick = tick;
        }
        // Keep going while something moves; when still and settled, sleep until the next input.
        if (visible && !document.hidden && (!isStill() || pos !== target || fling || settling)) raf = requestAnimationFrame(frame);
    }
    function wake() {
        dirty = true;
        if (!raf && doc && visible && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); }
    }

    // ---- input ----
    const scrollBy = (rows) => { fling = false; target = clamp(target + rows, 0, maxScroll()); wake(); };
    cv.addEventListener('wheel', (e) => {
        if (!doc) return;
        const rows = (e.deltaMode === 1 ? e.deltaY * 3 : e.deltaMode === 2 ? e.deltaY * view.rowsShown : e.deltaY / (view.cellH / view.dpr));
        // Let the page scroll on once the view is at its end.
        if ((rows < 0 && target <= 0) || (rows > 0 && target >= maxScroll())) return;
        e.preventDefault();
        scrollBy(rows);
    }, { passive: false });
    cv.addEventListener('keydown', (e) => {
        if (!doc) return;
        const page = Math.max(1, view.rowsShown * 0.9);
        const step = { ArrowDown: 3, ArrowUp: -3, PageDown: page, PageUp: -page, ' ': e.shiftKey ? -page : page, Home: -1e9, End: 1e9 }[e.key];
        if (step === undefined) return;
        e.preventDefault();
        scrollBy(step);
    });
    cv.addEventListener('pointerdown', (e) => {
        if (!doc || e.button > 0) return;
        drag = { y: e.clientY, start: target, lastY: e.clientY, lastT: e.timeStamp };
        fling = false; vel = 0;
        cv.setPointerCapture(e.pointerId);
        cv.classList.add('is-grabbing');
        wake();
    });
    cv.addEventListener('pointermove', (e) => {
        if (!doc) return;
        const r = cv.getBoundingClientRect();
        lens = e.pointerType === 'mouse' && !drag ? { x: e.clientX - r.left, y: e.clientY - r.top } : null;
        if (drag) {
            const rowPx = view.cellH / view.dpr;
            target = clamp(drag.start - (e.clientY - drag.y) / rowPx, 0, maxScroll());
            const dt = Math.max(1, e.timeStamp - drag.lastT);
            vel = vel * 0.5 + (-(e.clientY - drag.lastY) / rowPx / dt) * 0.5;
            drag.lastY = e.clientY; drag.lastT = e.timeStamp;
        }
        wake();
    });
    const release = (e) => {
        if (!drag) return;
        if (e.timeStamp - drag.lastT > 80) vel = 0; // held still before letting go: no fling
        drag = null;
        fling = !isStill() && Math.abs(vel) > 0.002;
        if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
        cv.classList.remove('is-grabbing');
        wake();
    };
    cv.addEventListener('pointerup', release);
    cv.addEventListener('pointercancel', release);
    cv.addEventListener('pointerleave', () => { lens = null; wake(); });

    // ---- loading ----
    function render() {
        if (!shot) return;
        const frac = doc && doc.rows > 1 ? pos / doc.rows : 0;
        doc = makeDoc(shot.img, +colsSel.value, modeSel.value);
        sizeView();
        pos = target = clamp(frac * doc.rows, 0, maxScroll());
        fling = false;
        copy.disabled = false;
        const cut = doc.rows === MAX_ROWS ? ' (cut short)' : '';
        say(`${doc.cols} × ${doc.rows} characters${cut} · from ${shot.provider} · scroll or drag${matchMedia('(hover: hover)').matches ? ', hover to magnify' : ''}`, 'ok');
        wake();
    }

    async function run(raw) {
        const url = normalize(raw);
        if (!url) { say('that doesn\'t look like a web address; try something like example.com', 'error'); input.focus(); return; }
        const mine = ++token;
        input.value = url;
        const host = new URL(url).hostname;
        title.textContent = host; title.classList.remove('dim');
        open.href = url; open.hidden = false;
        copy.disabled = true; go.disabled = true;
        doc = null; pos = target = 0;
        cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
        say(`asking for a screenshot of ${host}…`);
        let got = null;
        try { got = await screenshot(url, mine); } finally { if (mine === token) go.disabled = false; }
        if (mine !== token) return;
        if (!got) { shot = null; say('couldn\'t get a screenshot of that site; it may be down or block screenshot services', 'error'); return; }
        shot = got;
        render();
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); run(input.value); });
    document.querySelectorAll('.presets button').forEach((b) => b.addEventListener('click', () => run(b.dataset.url)));
    colsSel.addEventListener('change', render);
    modeSel.addEventListener('change', render);
    copy.addEventListener('click', async () => {
        if (!doc) return;
        say('preparing the text…');
        await sleep(20);
        const lines = [];
        for (let r = 0; r < doc.rows; r++) {
            const ci = Math.floor(r / CHUNK), c = chunk(doc, ci), lr = r - ci * CHUNK;
            lines.push(String.fromCharCode(...c.code.subarray(lr * doc.cols, (lr + 1) * doc.cols)).trimEnd());
        }
        try { await navigator.clipboard.writeText(lines.join('\n')); say(`copied all ${doc.rows} rows to your clipboard`, 'ok'); }
        catch { say('your browser blocked the clipboard', 'error'); }
    });
    new ResizeObserver(() => { sizeView(); wake(); }).observe(cv.parentElement);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }).observe(cv);
    document.addEventListener('visibilitychange', wake);
    reduced.addEventListener('change', wake);
}
