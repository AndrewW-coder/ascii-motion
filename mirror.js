// Site to ASCII: paste a link, then scroll through the whole site redrawn in characters.
// A static page can't load another site's HTML (CORS), so ask a screenshot service for a full-length
// picture of it and sample that picture cell by cell. Rows are converted only when they scroll into
// view, so long pages stay quick. The characters are alive: they decode as rows arrive, twinkle
// while idle, and smear sideways when you scroll fast.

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
    const title = $('mirror-title'), open = $('mirror-open');
    const sizeSel = $('mirror-size'), modeSel = $('mirror-mode'), go = $('mirror-go');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isStill = () => reduced.matches;
    let token = 0, shot = null, doc = null;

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
        return globalsOf(sample(img, 0, 0, img.width, rows * srcCellH, cols, h), cols * h);
    }
    function globalsOf(px, n) {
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
    let pos = 0, target = 0, vel = 0, fling = false, speed = 0, drag = null;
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

    function drawCells(g, cols, row, c, lr, x0, y, still, now, tick, d, shift, cell = view) {
        const { cellW, cellH } = cell;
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
        if (!doc || !drag) return;
        const rowPx = view.cellH / view.dpr;
        target = clamp(drag.start - (e.clientY - drag.y) / rowPx, 0, maxScroll());
        const dt = Math.max(1, e.timeStamp - drag.lastT);
        vel = vel * 0.5 + (-(e.clientY - drag.lastY) / rowPx / dt) * 0.5;
        drag.lastY = e.clientY; drag.lastT = e.timeStamp;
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

    // ==== the page itself: real text, pictures in characters ====
    // The page's HTML comes through r.jina.ai (it renders the page, so script-built pages work too,
    // and it answers with CORS). It is shown in a sandboxed frame with no scripts, on this page's
    // origin so it can be reached into: every picture (img, inline svg, CSS background) is redrawn
    // in characters at its own size, and the text is left alone.
    const pageFrame = $('mirror-frame');
    let page = null; // { url, html, n, done }

    async function fetchPage(url, mine) {
        const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 25000);
        try {
            const res = await fetch(`https://r.jina.ai/${url}`, { headers: { 'X-Return-Format': 'html' }, signal: ctl.signal, referrerPolicy: 'no-referrer' });
            if (!res.ok || mine !== token) return null;
            const html = await res.text();
            return /<(body|div|p)\b/i.test(html) ? html : null;
        } catch { return null; } finally { clearTimeout(timer); }
    }

    // Pixels of a picture: straight from its host if that allows it, else through images.weserv.nl.
    const pictures = new Map();
    let busy = 0;
    const queue = [];
    const slot = () => (busy < 6 ? (busy++, Promise.resolve()) : new Promise((r) => queue.push(r)));
    const free = () => { const next = queue.shift(); if (next) next(); else busy--; };
    function picture(src) {
        if (!pictures.has(src)) pictures.set(src, (async () => {
            await slot();
            try {
                const tries = src.startsWith('data:') || src.startsWith('blob:') ? [src] : [src, `https://wsrv.nl/?url=${encodeURIComponent(src)}&output=png`];
                for (const u of tries) {
                    try {
                        const res = await fetch(u, { mode: 'cors', referrerPolicy: 'no-referrer' });
                        if (!res.ok) continue;
                        const blob = await res.blob();
                        if (!blob.type.startsWith('image/')) continue;
                        // SVG won't decode through createImageBitmap; an <img> from a blob URL draws fine.
                        const im = new Image();
                        im.src = URL.createObjectURL(blob);
                        await im.decode();
                        return im;
                    } catch { /* try the next way */ }
                }
                return null;
            } finally { free(); }
        })());
        return pictures.get(src);
    }

    // Draw a picture (or, if it couldn't be read, a framed label) in characters at w × h CSS pixels.
    function asciiPicture(im, w, h, matte, label, cellPx, scale = window.devicePixelRatio || 1) {
        const { cw } = glyphSet(), aspect = 1.2 / cw;
        const cell = clamp(Math.min(w, h * 0.6) / 4, 2.5, cellPx); // small icons get small characters
        const cols = Math.max(1, Math.round(w / cell)), rows = Math.max(1, Math.round(h / (cell * aspect)));
        const W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale));
        const out = document.createElement('canvas');
        out.width = W; out.height = H;
        const g = out.getContext('2d');
        const size = { cellW: W / cols, cellH: H / rows };
        g.font = `${size.cellW / cw}px ${glyphs.family}`;
        g.textBaseline = 'middle';
        const cells = { code: new Uint8Array(cols * rows), fg: new Uint32Array(cols * rows), bg: new Uint32Array(cols * rows), born: -1 };
        const mattePacked = pack(...matte);
        if (im) {
            const sw = cols * SW, sh = rows * SH;
            scratch.width = sw; scratch.height = sh;
            sctx.fillStyle = colour(mattePacked); // transparent parts show what was behind the picture
            sctx.fillRect(0, 0, sw, sh);
            sctx.drawImage(im, 0, 0, sw, sh);
            const px = sctx.getImageData(0, 0, sw, sh).data;
            const d = { mode: modeSel.value, G: modeSel.value === 'true' ? null : globalsOf(px, sw * sh) };
            for (let ry = 0; ry < rows; ry++) for (let x = 0; x < cols; x++) convertCell(px, sw, x, ry, d, cells, ry * cols + x);
        } else {
            // +----+ with the picture's alt text in the middle
            const ink = (matte[0] * 0.3 + matte[1] * 0.59 + matte[2] * 0.11) > 128 ? 0x8a8a8a : 0x6d6a62;
            const text = (label || 'image').slice(0, Math.max(0, cols - 4));
            const ty = rows >> 1, tx = (cols - text.length) >> 1;
            for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
                const i = y * cols + x, edgeY = y === 0 || y === rows - 1, edgeX = x === 0 || x === cols - 1;
                let ch = edgeY && edgeX ? '+' : edgeY ? '-' : edgeX ? '|' : ' ';
                if (y === ty && x >= tx && x < tx + text.length && !edgeX) ch = text[x - tx];
                cells.code[i] = ch.charCodeAt(0) < 127 ? ch.charCodeAt(0) : 63;
                cells.fg[i] = ink; cells.bg[i] = mattePacked;
            }
        }
        for (let y = 0; y < rows; y++) drawCells(g, cols, y, cells, y, 0, y * size.cellH, true, 0, 0, null, 0, size);
        return out;
    }
    const toURL = (canvas) => new Promise((r) => canvas.toBlob((b) => r(URL.createObjectURL(b)), 'image/png'));

    // The colour behind an element: the first ancestor with a solid background, else white.
    function behind(el) {
        const win = el.ownerDocument.defaultView;
        for (let e = el.parentElement; e; e = e.parentElement) {
            const m = win.getComputedStyle(e).backgroundColor.match(/[\d.]+/g);
            if (m && (m.length < 4 || +m[3] > 0.5)) return [+m[0], +m[1], +m[2]];
        }
        return [255, 255, 255];
    }

    async function asciiImg(img, mine) {
        const r = img.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return 'skip';
        const src = img.currentSrc || img.src;
        const im = src ? await picture(src) : null;
        if (mine !== token) return false;
        const url = await toURL(asciiPicture(im, r.width, r.height, behind(img), img.alt, +sizeSel.value));
        img.closest('picture')?.querySelectorAll('source').forEach((s) => s.remove());
        img.removeAttribute('srcset'); img.removeAttribute('sizes');
        img.width = Math.round(r.width); img.height = Math.round(r.height);
        img.src = url;
        return true;
    }
    async function asciiSvg(svg, mine) {
        const r = svg.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return 'skip';
        const win = svg.ownerDocument.defaultView, cs = win.getComputedStyle(svg);
        const copySvg = svg.cloneNode(true);
        copySvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        copySvg.setAttribute('width', r.width); copySvg.setAttribute('height', r.height);
        copySvg.style.color = cs.color; // currentColor fills follow the text colour they sat in
        if (!copySvg.getAttribute('fill') && cs.fill) copySvg.setAttribute('fill', cs.fill);
        const blob = new Blob([new XMLSerializer().serializeToString(copySvg)], { type: 'image/svg+xml' });
        const im = await picture(URL.createObjectURL(blob));
        if (mine !== token) return false;
        const img = svg.ownerDocument.createElement('img');
        img.width = Math.round(r.width); img.height = Math.round(r.height);
        img.setAttribute('class', svg.getAttribute('class') || '');
        img.setAttribute('alt', svg.getAttribute('aria-label') || '');
        img.style.cssText = `display:${cs.display === 'inline' ? 'inline-block' : cs.display};vertical-align:${cs.verticalAlign}`;
        img.dataset.ascii = '1';
        img.src = await toURL(asciiPicture(im, r.width, r.height, behind(svg), '', +sizeSel.value));
        svg.replaceWith(img);
        return true;
    }
    async function asciiBackground(el, mine, src) {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return 'skip';
        const im = await picture(src);
        if (mine !== token || !im) return false;
        // Same pixel size as the original, so background-size and -position still place it the same.
        const nw = im.naturalWidth || r.width, nh = im.naturalHeight || r.height;
        const cellPx = clamp(+sizeSel.value * (nw / r.width), 2.5, 40);
        el.style.setProperty('background-image', `url("${await toURL(asciiPicture(im, nw, nh, behind(el), '', cellPx, 1))}")`, 'important');
        return true;
    }

    // Load the page into the frame and turn its pictures into characters as they scroll into view.
    async function showPage(mine) {
        const keepScroll = pageFrame.contentDocument?.scrollingElement?.scrollTop || 0;
        const src = new DOMParser().parseFromString(page.html, 'text/html');
        src.querySelectorAll('script, noscript, iframe, frame, object, embed, base, meta[http-equiv], link[rel~="preload"], link[rel~="modulepreload"]').forEach((e) => e.remove());
        src.querySelectorAll('img').forEach((img) => {
            const lazy = img.dataset.src || img.dataset.lazySrc || img.dataset.original;
            if (lazy && (!img.getAttribute('src') || img.getAttribute('src').startsWith('data:'))) img.src = lazy;
            img.loading = 'eager';
        });
        const base = src.createElement('base');
        base.href = page.url;
        src.head.prepend(base);
        const style = src.createElement('style');
        // Pictures stay hidden (but keep their space) until their character version is ready.
        style.textContent = 'img:not([data-ascii]), svg:not([data-ascii]) { visibility: hidden !important; }';
        src.head.append(style);
        pageFrame.hidden = false; cv.hidden = true;
        await new Promise((r) => { pageFrame.onload = r; pageFrame.srcdoc = `<!DOCTYPE html>${src.documentElement.outerHTML}`; });
        if (mine !== token) return;
        const fd = pageFrame.contentDocument, win = pageFrame.contentWindow;
        fd.scrollingElement.scrollTop = keepScroll;
        page.n = 0; page.done = 0;
        const note = () => say(page.n
          ? `the page's own text · ${page.done} of ${page.n} pictures in characters so far · via r.jina.ai`
          : `the page's own text · no pictures on it (anything its scripts draw isn't shown) · via r.jina.ai`, 'ok');

        // Links open the next page here; links within the page just scroll.
        fd.addEventListener('click', (e) => {
            const a = e.target.closest('a[href]');
            if (!a) return;
            e.preventDefault();
            const to = new URL(a.href);
            if (to.hash && to.href.split('#')[0] === page.url.split('#')[0]) {
                fd.getElementById(decodeURIComponent(to.hash.slice(1)))?.scrollIntoView({ behavior: isStill() ? 'auto' : 'smooth' });
            } else if (/^https?:$/.test(to.protocol)) run(to.href);
        }, true);
        fd.addEventListener('submit', (e) => e.preventDefault(), true);

        const jobs = new Map();
        const io = new IntersectionObserver((entries) => {
            for (const e of entries) {
                if (!e.isIntersecting) continue;
                io.unobserve(e.target);
                const el = e.target, shown = () => { if (el.isConnected) el.dataset.ascii = '1'; };
                // A picture with no size yet (inside something hidden) stays hidden rather than showing the original.
                jobs.get(el)(el, mine).then((ok) => {
                    if (ok === 'skip') return;
                    shown();
                    if (ok && mine === token) { page.done++; note(); }
                }, shown);
            }
        }, { root: fd, rootMargin: '600px 0px' });
        const watch = (el, job) => { jobs.set(el, job); io.observe(el); page.n++; };
        fd.querySelectorAll('img').forEach((img) => {
            if (img.complete) { watch(img, asciiImg); return; }
            const go = () => watch(img, asciiImg);
            img.addEventListener('load', go, { once: true });
            img.addEventListener('error', go, { once: true });
        });
        fd.querySelectorAll('svg').forEach((svg) => { if (!svg.parentElement?.closest('svg')) watch(svg, asciiSvg); });
        for (const el of fd.body.querySelectorAll('*')) {
            if (el.tagName === 'IMG' || el.closest('svg')) continue;
            const m = win.getComputedStyle(el).backgroundImage.match(/url\(["']?([^"')]+)["']?\)/);
            if (!m) continue;
            // Hide the original background until its character version is ready.
            const bgUrl = new URL(m[1], fd.baseURI).href;
            el.style.setProperty('background-image', 'none', 'important');
            watch(el, (node, my) => asciiBackground(node, my, bgUrl));
        }
        note();
    }

    // ---- loading ----
    const colsNow = () => clamp(Math.round(cv.parentElement.clientWidth / +sizeSel.value), 40, 360);
    function render() {
        if (page) { showPage(++token); return; }
        if (!shot) return;
        const frac = doc && doc.rows > 1 ? pos / doc.rows : 0;
        doc = makeDoc(shot.img, colsNow(), modeSel.value);
        pageFrame.hidden = true; cv.hidden = false;
        sizeView();
        pos = target = clamp(frac * doc.rows, 0, maxScroll());
        fling = false;
        const cut = doc.rows === MAX_ROWS ? ' (cut short)' : '';
        say(`couldn't read the page itself, so this is a screenshot in characters · ${doc.cols} × ${doc.rows}${cut} · from ${shot.provider} · scroll or drag`, 'ok');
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
        go.disabled = true;
        doc = null; page = null; shot = null; pos = target = 0;
        cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
        try {
            say(`fetching ${host}…`);
            const html = await fetchPage(url, mine);
            if (mine !== token) return;
            if (html) { page = { url, html }; await showPage(mine); return; }
            say(`couldn't read ${host} directly; asking for a screenshot instead…`);
            const got = await screenshot(url, mine);
            if (mine !== token) return;
            if (!got) { say('couldn\'t get that site; it may be down or block these services', 'error'); return; }
            shot = got;
            render();
        } finally { if (mine === token) go.disabled = false; }
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); run(input.value); });
    document.querySelectorAll('.presets button').forEach((b) => b.addEventListener('click', () => run(b.dataset.url)));
    sizeSel.addEventListener('change', render);
    modeSel.addEventListener('change', render);
    new ResizeObserver(() => { sizeView(); wake(); }).observe(cv.parentElement);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }).observe(cv);
    document.addEventListener('visibilitychange', wake);
    reduced.addEventListener('change', wake);
}
