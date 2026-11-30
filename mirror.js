// Site to ASCII: paste a link, then scroll through the whole site redrawn in characters.
// The page's own text is kept letter for letter, in a monospace font; its boxes, lines and pictures
// are sampled cell by cell into characters. If the page can't be read, a screenshot of it is used
// instead. Rows are converted only when they scroll into view, so long pages stay quick. The
// characters are alive: they decode as rows arrive, twinkle while idle (all but the text), and smear
// sideways when you scroll fast.

const RAMPS = { mono: ' .:-=+*#%@', color: ' .:-=+*#%@', fine: " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$" };

// Screenshot services that send Access-Control-Allow-Origin: *, so their pixels can be read.
// Both answer with a GIF placeholder while a new screenshot is still being taken: retry then.
// thum.io returns the whole page; mShots stops at 3072 px tall.
const PROVIDERS = [
    { name: 'thum.io', tries: 6, wait: 3000, src: (u) => `https://image.thum.io/get/width/1280/fullpage/${u}` },
    { name: 'mShots', tries: 8, wait: 2500, src: (u) => `https://s0.wp.com/mshots/v1/${encodeURIComponent(u)}?vpw=1280&vph=3072&w=1280&h=3072` },
];

// A small banner font for big headings: each letter is 3 × 3 characters, its rows between the ~ marks.
const BANNER = Object.fromEntries(String.raw`
A~ _ ~|_|~| |~
B~ _ ~|_)~|_)~
C~ _ ~|  ~|_ ~
D~ _ ~| \~|_/~
E~ _ ~|_ ~|_ ~
F~ _ ~|_ ~|  ~
G~ _ ~|  ~|_]~
H~   ~|_|~| |~
I~   ~ | ~ | ~
J~   ~  |~|_|~
K~   ~|_/~| \~
L~   ~|  ~|_ ~
M~   ~|v|~| |~
N~   ~|\|~| |~
O~ _ ~| |~|_|~
P~ _ ~|_)~|  ~
Q~ _ ~| |~|_\~
R~ _ ~|_)~| \~
S~ _ ~(_ ~ _)~
T~___~ | ~ | ~
U~   ~| |~|_|~
V~   ~| |~ V ~
W~   ~| |~|^|~
X~   ~\_/~/ \~
Y~   ~\_/~ | ~
Z~__ ~ / ~/_ ~
0~ _ ~|/|~|_|~
1~   ~ /|~  |~
2~ _ ~ _)~/_ ~
3~ _ ~ _)~ _)~
4~   ~|_|~  |~
5~ _ ~|_ ~ _)~
6~ _ ~|_ ~|_)~
7~__ ~  /~ / ~
8~ _ ~(_)~(_)~
9~ _ ~(_|~  |~
&~ _ ~(_ ~(_\~
.~   ~   ~ . ~
,~   ~   ~ , ~
!~ | ~ | ~ . ~
?~ _ ~ _)~ . ~
-~   ~---~   ~
:~   ~ . ~ . ~
'~ | ~   ~   ~
"~| |~   ~   ~
(~ / ~|  ~ \ ~
)~ \ ~  |~ / ~
/~  /~ / ~/  ~
+~   ~_|_~ | ~
=~   ~---~---~`.split('\n').filter(Boolean).map((l) => [l[0], l.slice(2).split('~').slice(0, 3).join('')]));

const SW = 4, SH = 8;      // each cell is sampled as a 4 × 8 grid of sub-pixels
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

    // ---- effects, kept between visits ----
    const FX_KEY = 'ascii-motion-mirror-fx';
    const fx = { headings: true, lines: true, ripple: true, crt: false };
    try { Object.assign(fx, JSON.parse(localStorage.getItem(FX_KEY)) || {}); } catch { /* private mode: defaults */ }
    const fxMenu = $('mirror-fx');
    fxMenu.querySelectorAll('input[data-fx]').forEach((box) => {
        box.checked = !!fx[box.dataset.fx];
        box.addEventListener('change', () => {
            fx[box.dataset.fx] = box.checked;
            try { localStorage.setItem(FX_KEY, JSON.stringify(fx)); } catch { /* not saved */ }
            cv.classList.toggle('is-crt', fx.crt);
            if (box.dataset.fx === 'headings' || box.dataset.fx === 'lines') render(); else wake();
        });
    });
    cv.classList.toggle('is-crt', fx.crt);
    document.addEventListener('click', (e) => { if (fxMenu.open && !fxMenu.contains(e.target)) fxMenu.open = false; });
    fxMenu.addEventListener('keydown', (e) => { if (e.key === 'Escape' && fxMenu.open) { fxMenu.open = false; fxMenu.querySelector('summary').focus(); } });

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
    function globalsOf(px, n, known = null) {
        const counts = new Map();
        for (let i = 0; i < n; i++) {
            const key = ((px[i * 4] >> 4) << 8) | ((px[i * 4 + 1] >> 4) << 4) | (px[i * 4 + 2] >> 4);
            counts.set(key, (counts.get(key) || 0) + 1);
        }
        let bgKey = 0, best = -1;
        for (const [k, c] of counts) if (c > best) { best = c; bgKey = k; }
        const bg = known ?? [((bgKey >> 8) & 15) * 17, ((bgKey >> 4) & 15) * 17, (bgKey & 15) * 17];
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
        return { img, cols, rows, mode, aspect, cw, srcCellW, srcCellH, noise: noiseFor(mode), G: globals(img, cols, rows, srcCellH), chunks: new Map() };
    }
    // The characters cells flicker through while they decode.
    const noiseFor = (mode) => (mode === 'true'
        ? Array.from({ length: 94 }, (_, k) => 33 + k)
        : [...RAMPS[mode].slice(1)].map((c) => c.charCodeAt(0)));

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
        if (d.page) return pageChunk(d, ci);
        const r0 = ci * CHUNK, nr = Math.min(CHUNK, d.rows - r0), w = d.cols * SW;
        const px = sample(d.img, 0, r0 * d.srcCellH, d.img.width, nr * d.srcCellH, w, nr * SH);
        c = { code: new Uint16Array(d.cols * nr), fg: new Uint32Array(d.cols * nr), bg: new Uint32Array(d.cols * nr), born: -1 };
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
        // As tall as the window allows, after the bars above and below it.
        const chrome = cv.parentElement.offsetHeight - cv.offsetHeight;
        const cssH = Math.max(200, Math.min(doc.rows * cellHCss, window.innerHeight - chrome - 12));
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
                // the page's own text decodes in once, but never twinkles
                if (age < 140 + hash(id) * 560 || (!c.txt?.[k] && hash(id, tick) < 0.004)) code = d.noise[Math.floor(hash(id, tick + 99) * d.noise.length)];
            }
            if (c.fg[k] !== fill) { fill = c.fg[k]; g.fillStyle = colour(fill); }
            g.fillText(String.fromCharCode(code), x0 + (x + shift) * cellW, y + cellH / 2);
        }
    }

    let dirty = true, settling = false;
    const bgOf = (d) => colour(d.mode === 'true' ? 0x000000 : d.mode === 'color' ? pack(...d.G.bg) : PAGE);
    function draw(now, tick) {
        const g = cv.getContext('2d'), still = isStill();
        settling = false;
        // While a ripple is leaving a page, the old page stays underneath it.
        const d = doc ?? (trans?.phase === 'out' ? trans.old : null);
        if (life) drawLife(g, now, tick, still);
        else if (d) drawLayer(g, d, doc ? pos : trans.oldPos, now, tick, still);
        else { g.fillStyle = colour(PAGE); g.fillRect(0, 0, cv.width, cv.height); }
        if (trans) drawRipple(g, now);
        if (fx.crt) drawCrt(g, now, still, d);
    }
    function drawLife(g, now, tick, still) {
        const { cellW, cellH } = view, L = life, c = { code: L.shown, fg: L.fg, bg: L.bg, txt: L.txt, born: -1 };
        g.fillStyle = bgOf(doc);
        g.fillRect(0, 0, cv.width, cv.height);
        g.font = `${cellW / doc.cw}px ${glyphs.family}`;
        g.textBaseline = 'middle';
        for (let r = 0; r < L.rows; r++) drawCells(g, L.cols, r, c, r, 0, r * cellH, still, now, tick, doc, 0);
    }
    function drawLayer(g, d, p, now, tick, still) {
        const { cellW, cellH } = view;
        g.fillStyle = bgOf(d);
        g.fillRect(0, 0, cv.width, cv.height);
        g.font = `${cellW / d.cw}px ${glyphs.family}`;
        g.textBaseline = 'middle';
        const r0 = Math.floor(p), off = (p - r0) * cellH, shown = Math.ceil(view.rowsShown) + 1;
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
        if (d === doc && d.rows > view.rowsShown) {
            const h = Math.max(20 * view.dpr, (cv.height * view.rowsShown) / d.rows);
            const y = (cv.height - h) * (p / maxScroll());
            g.fillStyle = 'rgba(242,184,75,.65)';
            g.fillRect(cv.width - 4 * view.dpr, y, 3 * view.dpr, h);
        }
    }

    // ---- ripple between pages: the old page dissolves into noise from where you clicked, the new one opens out of it ----
    const RIPPLE_MS = 650;
    let trans = null, rippleNext = null; // trans: { phase: 'out' | 'in', t0, u, v, old?, oldPos? }
    function drawRipple(g, now) {
        const t = now - trans.t0, out = trans.phase === 'out';
        if (!out && t >= RIPPLE_MS) { trans = null; dirty = true; return; }
        const e = 1 - (1 - Math.min(1, t / RIPPLE_MS)) ** 3;
        const W = cv.width, H = cv.height, cx = trans.u * W, cy = trans.v * H;
        const { cellW, cellH } = view, ring = 2.5 * cellW;
        const R = (Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) + ring) * e;
        const cols = Math.ceil(W / cellW), rows = Math.ceil(H / cellH), beat = Math.floor(now / 60);
        const noise = (doc ?? trans.old)?.noise ?? noiseFor('true');
        g.font = `${cellW / glyphSet().cw}px ${glyphs.family}`;
        g.textBaseline = 'middle';
        for (let r = 0; r < rows; r++) {
            const y = r * cellH, dy = y + cellH / 2 - cy;
            const half = Math.abs(dy) < R ? Math.sqrt(R * R - dy * dy) : -1;
            const ia = half < 0 ? 0 : clamp(Math.floor((cx - half) / cellW), 0, cols), ib = half < 0 ? -1 : clamp(Math.floor((cx + half) / cellW), -1, cols - 1);
            // Going out, the noise is inside the circle; coming in, it's outside.
            const spans = out ? (half < 0 ? [] : [[ia, ib]]) : half < 0 ? [[0, cols - 1]] : [[0, ia - 1], [ib + 1, cols - 1]];
            for (const [a, b] of spans) {
                if (b < a) continue;
                g.fillStyle = colour(PAGE);
                g.fillRect(Math.floor(a * cellW), Math.floor(y), Math.ceil((b - a + 1) * cellW) + 1, Math.ceil(cellH) + 1);
                for (let x = a; x <= b; x++) {
                    const id = r * cols + x, edge = Math.abs(Math.hypot((x + 0.5) * cellW - cx, dy) - R);
                    const near = edge < ring;
                    if (hash(id, beat) >= (near ? 0.6 : 0.03)) continue;
                    g.fillStyle = colour(near ? AMBER : 0x55524c);
                    g.fillText(String.fromCharCode(noise[Math.floor(hash(id, beat + 5) * noise.length)]), x * cellW, y + cellH / 2);
                }
            }
        }
    }
    function endRipple() {
        trans = null; rippleNext = null;
        if (!doc) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
    }

    // ---- crt screen: glow, scanlines, a vignette, and (unless motion is reduced) a rolling band and flicker ----
    let crt = null;
    function crtParts() {
        const W = cv.width, H = cv.height, key = `${W}x${H}x${view.dpr}`;
        if (crt?.key === key) return crt;
        const glow = document.createElement('canvas');
        glow.width = Math.max(1, Math.round(W / 4)); glow.height = Math.max(1, Math.round(H / 4));
        const line = document.createElement('canvas'), lh = Math.max(3, Math.round(3 * view.dpr)), dark = Math.max(1, Math.round(view.dpr));
        line.width = 1; line.height = lh;
        const lg = line.getContext('2d');
        lg.fillStyle = 'rgba(0,0,0,.25)'; lg.fillRect(0, lh - dark, 1, dark);
        const g = cv.getContext('2d');
        const vign = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
        vign.addColorStop(0, 'rgba(0,0,0,0)'); vign.addColorStop(1, 'rgba(0,0,0,.6)');
        return (crt = { key, glow, gctx: glow.getContext('2d'), scan: g.createPattern(line, 'repeat'), vign });
    }
    function drawCrt(g, now, still, d) {
        const { glow, gctx, scan, vign } = crtParts(), W = cv.width, H = cv.height;
        // A soft glow: the picture shrunk to a quarter and stretched back over itself (faint on light pages,
        // where it would wash the text out).
        const page = !d ? 0 : d.mode === 'true' ? (d.page ? d.root : pack(...d.G.bg)) : d.mode === 'color' ? pack(...d.G.bg) : PAGE, light = (0.3 * (page >> 16) + 0.59 * ((page >> 8) & 255) + 0.11 * (page & 255)) / 255;
        gctx.clearRect(0, 0, glow.width, glow.height);
        gctx.drawImage(cv, 0, 0, glow.width, glow.height);
        g.save();
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.28 - 0.22 * light;
        g.imageSmoothingEnabled = true;
        g.drawImage(glow, 0, 0, W, H);
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
        if (!still) {
            const y = ((now / 7000) % 1) * (H * 1.3) - H * 0.15, bh = H * 0.15;
            const band = g.createLinearGradient(0, y, 0, y + bh);
            band.addColorStop(0, 'rgba(255,255,255,0)'); band.addColorStop(0.5, 'rgba(255,255,255,.05)'); band.addColorStop(1, 'rgba(255,255,255,0)');
            g.fillStyle = band; g.fillRect(0, y, W, bh);
            g.fillStyle = `rgba(255,255,255,${(hash(Math.floor(now / 90)) * 0.025).toFixed(3)})`;
            g.fillRect(0, 0, W, H);
        }
        g.fillStyle = scan; g.fillRect(0, 0, W, H);
        g.fillStyle = vign; g.fillRect(0, 0, W, H);
        g.restore();
    }

    // ---- the loop: runs while the view is on screen ----
    let raf = 0, last = 0, lastTick = -1, visible = true;
    function frame(now) {
        raf = 0;
        if (!doc && !trans) return;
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
        if (life?.run && now >= life.next) { lifeTick(); life.next = now + LIFE_MS; dirty = true; }
        // A ripple draws every frame while it spreads; once it has covered the old page it just twinkles.
        const rippling = trans && (trans.phase === 'in' || now - trans.t0 < RIPPLE_MS + 50);
        if (dirty || settling || speed > 0 || rippling || (!isStill() && tick !== lastTick)) {
            draw(now, tick);
            dirty = false; lastTick = tick;
        }
        // Keep going while something moves; when still and settled, sleep until the next input.
        if (visible && !document.hidden && (!isStill() || pos !== target || fling || settling || trans || life?.run)) raf = requestAnimationFrame(frame);
    }
    function wake() {
        dirty = true;
        if (!raf && (doc || trans) && visible && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); }
    }

    // ---- game of life: every character on screen is a living cell ----
    // Conway's rules on the cells in view: a character with 2 or 3 neighbours lives on, a space with exactly 3
    // comes alive as a copy of one of them (its character and colour), and a cell that dies leaves a '.' for a moment.
    const lifeGo = $('life-go'), lifeStep = $('life-step'), lifeStop = $('life-stop');
    const LIFE_MS = 120;
    let life = null, lifeBrush = null;
    const bgNum = (d) => (d.mode === 'true' ? 0 : d.mode === 'color' ? pack(...d.G.bg) : PAGE);
    function lifeStart() {
        if (!doc || life) return;
        const d = doc, cols = d.cols, r0 = Math.round(pos), rows = Math.ceil(view.rowsShown), n = cols * rows;
        pos = target = clamp(r0, 0, maxScroll()); fling = false;
        const L = { cols, rows, code: new Uint16Array(n), fg: new Uint32Array(n), bg: new Uint32Array(n).fill(bgNum(d)),
            ghost: new Uint8Array(n), shown: new Uint16Array(n), txt: new Uint8Array(n).fill(1), born: -1,
            gen: 0, run: !isStill(), next: 0, status: status.textContent, kind: status.dataset.kind };
        for (let r = 0; r < rows; r++) {
            const row = pos + r;
            if (row >= d.rows) break;
            const ci = Math.floor(row / CHUNK), c = chunk(d, ci), o = (row - ci * CHUNK) * cols;
            L.code.set(c.code.subarray(o, o + cols), r * cols);
            L.fg.set(c.fg.subarray(o, o + cols), r * cols);
            L.bg.set(c.bg.subarray(o, o + cols), r * cols);
        }
        L.shown.set(L.code);
        life = L;
        lifeUI();
        cv.focus();
        wake();
    }
    function lifeEnd() {
        if (!life) return;
        say(life.status, life.kind);
        life = null; lifeBrush = null;
        lifeUI();
        wake();
    }
    function lifeTick() {
        const { cols, rows, code, fg, ghost } = life, n = cols * rows;
        const nc = new Uint16Array(n), nf = new Uint32Array(n), alive = [];
        let pop = 0;
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
            const i = y * cols + x;
            let k = 0;
            for (let dy = -1; dy <= 1; dy++) {
                const yy = y + dy;
                if (yy < 0 || yy >= rows) continue;
                for (let dx = -1; dx <= 1; dx++) {
                    const xx = x + dx;
                    if ((dx || dy) && xx >= 0 && xx < cols && code[yy * cols + xx] !== 32) alive[k++] = yy * cols + xx;
                }
            }
            const on = code[i] !== 32;
            if (on && (k === 2 || k === 3)) { nc[i] = code[i]; nf[i] = fg[i]; }
            else if (!on && k === 3) { const p = alive[Math.floor(hash(i, life.gen) * 3)]; nc[i] = code[p]; nf[i] = fg[p]; }
            else { nc[i] = 32; nf[i] = fg[i]; if (on) ghost[i] = 2; }
            if (nc[i] !== 32) { pop++; ghost[i] = 0; } else if (!on && ghost[i]) ghost[i]--;
        }
        life.code = nc; life.fg = nf; life.gen++;
        for (let i = 0; i < n; i++) life.shown[i] = nc[i] !== 32 ? nc[i] : ghost[i] ? 46 : 32;
        life.pop = pop;
        lifeSay();
    }
    function lifeSay() {
        const pop = life.pop ?? life.code.reduce((a, c) => a + (c !== 32), 0);
        say(`life · generation ${life.gen} · ${pop} alive · ${life.run ? 'space pauses' : 'space plays'}, → steps, drag to draw or erase, esc returns to the page`, 'ok');
    }
    function lifeUI() {
        lifeGo.disabled = !doc && !life;
        lifeGo.textContent = !life ? 'life' : life.run ? 'pause' : 'play';
        lifeGo.classList.toggle('is-on', !!life);
        lifeStep.hidden = lifeStop.hidden = !life;
        if (life) lifeSay();
    }
    function lifeToggle() {
        if (!life) { lifeStart(); return; }
        life.run = !life.run; life.next = 0;
        lifeUI(); wake();
    }
    // Drawing: a press on a living cell erases as you drag, a press on a space draws.
    function lifeCell(e) {
        const b = cv.getBoundingClientRect();
        const x = Math.floor(((e.clientX - b.left) * view.dpr) / view.cellW), y = Math.floor(((e.clientY - b.top) * view.dpr) / view.cellH);
        return x >= 0 && x < life.cols && y >= 0 && y < life.rows ? y * life.cols + x : -1;
    }
    function lifePaint(i) {
        if (i < 0) return;
        if (lifeBrush.draw) {
            const b = life.bg[i], lum = 0.3 * (b >> 16) + 0.59 * ((b >> 8) & 255) + 0.11 * (b & 255);
            life.code[i] = 35; life.fg[i] = lum > 128 ? 0x202020 : AMBER;
        } else life.code[i] = 32;
        life.ghost[i] = 0; life.shown[i] = life.code[i]; life.pop = undefined;
        dirty = true;
    }
    // Paint every cell between the last point and this one, so a quick drag still leaves an unbroken line.
    function lifeLine(i) {
        if (i < 0) return;
        const w = life.cols, a = lifeBrush.last, ax = a % w, ay = (a - ax) / w, bx = i % w, by = (i - bx) / w;
        const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
        for (let k = 1; k <= n; k++) lifePaint(Math.round(ay + ((by - ay) * k) / n) * w + Math.round(ax + ((bx - ax) * k) / n));
        lifeBrush.last = i;
    }
    lifeGo.addEventListener('click', lifeToggle);
    lifeStep.addEventListener('click', () => { if (!life) return; life.run = false; lifeTick(); lifeUI(); wake(); });
    lifeStop.addEventListener('click', lifeEnd);

    // ---- input ----
    const scrollBy = (rows) => { fling = false; target = clamp(target + rows, 0, maxScroll()); wake(); };
    cv.addEventListener('wheel', (e) => {
        if (!doc || life) return; // life holds the view still
        const rows = (e.deltaMode === 1 ? e.deltaY * 3 : e.deltaMode === 2 ? e.deltaY * view.rowsShown : e.deltaY / (view.cellH / view.dpr));
        // Let the page scroll on once the view is at its end.
        if ((rows < 0 && target <= 0) || (rows > 0 && target >= maxScroll())) return;
        e.preventDefault();
        scrollBy(rows);
    }, { passive: false });
    cv.addEventListener('keydown', (e) => {
        if (!doc) return;
        if (life) {
            const act = { ' ': lifeToggle, ArrowRight: () => lifeStep.click(), Escape: lifeEnd, l: lifeEnd, L: lifeEnd }[e.key];
            if (act) { e.preventDefault(); act(); }
            return;
        }
        if (e.key === 'l' || e.key === 'L') { e.preventDefault(); lifeStart(); return; }
        const page = Math.max(1, view.rowsShown * 0.9);
        const step = { ArrowDown: 3, ArrowUp: -3, PageDown: page, PageUp: -page, ' ': e.shiftKey ? -page : page, Home: -1e9, End: 1e9 }[e.key];
        if (step === undefined) return;
        e.preventDefault();
        scrollBy(step);
    });
    cv.addEventListener('pointerdown', (e) => {
        if (!doc || e.button > 0) return;
        if (life) {
            const i = lifeCell(e);
            if (i < 0) return;
            lifeBrush = { draw: life.code[i] === 32, last: i };
            lifePaint(i);
            cv.setPointerCapture(e.pointerId);
            wake();
            return;
        }
        drag = { x: e.clientX, y: e.clientY, t0: e.timeStamp, start: target, lastY: e.clientY, lastT: e.timeStamp };
        fling = false; vel = 0;
        cv.setPointerCapture(e.pointerId);
        cv.classList.add('is-grabbing');
        wake();
    });
    cv.addEventListener('pointermove', (e) => {
        if (!doc) return;
        if (life) {
            cv.style.cursor = 'crosshair';
            if (lifeBrush) { lifeLine(lifeCell(e)); wake(); }
            return;
        }
        if (!drag) { cv.style.cursor = linkAt(e) ? 'pointer' : ''; return; }
        const rowPx = view.cellH / view.dpr;
        target = clamp(drag.start - (e.clientY - drag.y) / rowPx, 0, maxScroll());
        const dt = Math.max(1, e.timeStamp - drag.lastT);
        vel = vel * 0.5 + (-(e.clientY - drag.lastY) / rowPx / dt) * 0.5;
        drag.lastY = e.clientY; drag.lastT = e.timeStamp;
        wake();
    });
    const release = (e) => {
        if (lifeBrush) { lifeBrush = null; if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId); return; }
        if (!drag) return;
        if (e.timeStamp - drag.lastT > 80) vel = 0; // held still before letting go: no fling
        // A press that barely moved is a click: follow the link under it, if any.
        const href = e.type === 'pointerup' && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5 && e.timeStamp - drag.t0 < 700 ? linkAt(e) : null;
        if (href) { vel = 0; target = pos; }
        drag = null;
        fling = !isStill() && Math.abs(vel) > 0.002;
        if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
        cv.classList.remove('is-grabbing');
        wake();
        if (href) follow(href, e);
    };
    cv.addEventListener('pointerup', release);
    cv.addEventListener('pointercancel', release);


    // ==== the page itself: its own text, everything else in characters ====
    // The page's HTML comes through r.jina.ai (it renders the page, so script-built pages work too,
    // and it answers with CORS). It is laid out off-screen, without its scripts, in the same monospace
    // font the canvas draws with, sized so every character of its text fills exactly one cell. Its
    // boxes, borders and pictures are painted into a picture of each chunk of rows and converted to
    // characters like a screenshot; then the page's own text is written over them, letter for letter.
    const pageFrame = $('mirror-frame');
    let page = null; // { url, html, L }
    let layoutSeq = 0;
    const LINK = 0xfff1cf;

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
    const pictures = new Map(), ready = new Map(), waiting = new Set();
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
    // Start loading a picture the first time a chunk needs it; redraw the chunks it covers once it's in.
    function want(src) {
        if (waiting.has(src)) return;
        waiting.add(src);
        picture(src).then((im) => {
            ready.set(src, im);
            const d = doc;
            if (!d?.page) return;
            for (const it of d.srcItems.get(src) ?? []) {
                for (let k = it.c0; k <= it.c1; k++) {
                    const c = d.chunks.get(k);
                    if (c) { d.chunks.delete(k); d.reborn.set(k, c.born); }
                }
            }
            wake();
        });
    }

    // Colours as the browser computed them (rgb(), oklch(), color(), …) as [r, g, b, alpha].
    const tint = document.createElement('canvas');
    tint.width = tint.height = 1;
    const tctx = tint.getContext('2d', { willReadFrequently: true });
    const rgbaSeen = new Map();
    function rgba(s) {
        let v = rgbaSeen.get(s);
        if (v) return v;
        const m = s.match(/^rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\)$/);
        if (m) v = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
        else {
            tctx.clearRect(0, 0, 1, 1);
            tctx.fillStyle = '#0000'; tctx.fillStyle = s;
            tctx.fillRect(0, 0, 1, 1);
            const p = tctx.getImageData(0, 0, 1, 1).data;
            v = [p[0], p[1], p[2], p[3] / 255];
        }
        rgbaSeen.set(s, v);
        return v;
    }

    // Text is shown as it is, in plain ASCII where there's an obvious match: curly quotes, dashes, accents.
    const PUNCT = { '‘': "'", '’': "'", '‚': "'", '′': "'", '“': '"', '”': '"', '„': '"', '″': '"',
        '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '―': '-', '−': '-', '…': '.', '•': '*',
        '·': '.', '«': '<', '»': '>', '‹': '<', '›': '>', '×': 'x', '→': '>', '←': '<', '©': 'c' };
    function asciiCode(ch) {
        const k = ch.charCodeAt(0);
        if (k < 127) return k >= 32 ? k : 32;
        if (PUNCT[ch]) return PUNCT[ch].charCodeAt(0);
        if (/\s/.test(ch)) return 32;
        const plain = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
        if (plain.length === 1 && plain.charCodeAt(0) < 127) return plain.charCodeAt(0);
        return k < 0xd800 || (k > 0xdfff && k < 0xfff0) ? k : 63; // other letters stay; emoji and the like become ?
    }
    function cased(ch, tt, prev) {
        if (tt === 'uppercase' || (tt === 'capitalize' && (!prev || /[\s\-([{"'/]/.test(prev)))) return ch.toUpperCase()[0];
        if (tt === 'lowercase') return ch.toLowerCase()[0];
        return ch;
    }

    // An inline <svg> as a picture: a copy with its size, its colour and any sprites it <use>s.
    const svgURLs = new Map();
    function svgURL(svg, s, r, fd) {
        const copy = svg.cloneNode(true);
        copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        copy.setAttribute('width', r.width); copy.setAttribute('height', r.height);
        copy.style.color = s.color; // currentColor follows the text colour it sat in
        if (!copy.getAttribute('fill') && s.fill) copy.setAttribute('fill', s.fill);
        const defs = fd.createElementNS('http://www.w3.org/2000/svg', 'defs');
        copy.querySelectorAll('use').forEach((u) => {
            const h = u.getAttribute('href') || u.getAttribute('xlink:href');
            if (!h?.startsWith('#') || copy.querySelector(`[id="${CSS.escape(h.slice(1))}"]`)) return;
            const t = fd.getElementById(h.slice(1));
            if (t) defs.append(t.cloneNode(true));
        });
        if (defs.childNodes.length) copy.prepend(defs);
        const text = new XMLSerializer().serializeToString(copy);
        if (text.length > 400000) return null;
        if (!svgURLs.has(text)) svgURLs.set(text, URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })));
        return svgURLs.get(text);
    }

    // Lay the page out off-screen in the canvas's monospace font, one character per cell, and list what to paint.
    async function layoutPage(cols, seq) {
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
        const { family, cw } = glyphSet();
        const big = fx.headings;
        const rules = (lh, extra = '') => `*, *::before, *::after { font-family: ${family} !important; font-size: 12px !important; line-height: ${lh} !important;
            letter-spacing: 0 !important; word-spacing: 0 !important; font-style: normal !important; font-variant: normal !important;
            font-stretch: normal !important; text-indent: 0 !important; animation: none !important; transition: none !important; }
            html { scrollbar-width: none !important; } ::-webkit-scrollbar { display: none !important; } ${extra}`;
        const fix = src.createElement('style');
        fix.id = 'ascii-motion-font';
        fix.textContent = rules('normal');
        src.head.append(fix);
        pageFrame.style.width = `${Math.round(cols * 12 * cw)}px`;
        await new Promise((r) => {
            const t = setTimeout(r, 10000); // don't wait forever for slow pictures
            pageFrame.onload = () => { clearTimeout(t); r(); };
            pageFrame.srcdoc = `<!DOCTYPE html>${src.documentElement.outerHTML}`;
        });
        if (seq !== layoutSeq) return null;
        const fd = pageFrame.contentDocument, win = pageFrame.contentWindow;
        if (!fd?.body) return null;

        // Measure the font as this frame draws it, then make every line exactly one cell tall.
        const probe = fd.createElement('span');
        probe.textContent = 'M'.repeat(200);
        probe.style.cssText = 'position:absolute;left:0;top:0;white-space:pre';
        fd.body.append(probe);
        const cellW = probe.getBoundingClientRect().width / 200;
        probe.remove();
        const cellH = cellW * (1.2 / cw);
        // Big headings: every letter gets four cells across and three rows, for a banner letter drawn later.
        const banner = big ? `h1, h1 *, h2, h2 * { letter-spacing: ${3 * cellW}px !important; line-height: ${3 * cellH}px !important; }
            h1, h2 { padding-bottom: ${cellH}px !important; }` : ''; // room before an underline
        fd.getElementById('ascii-motion-font').textContent = rules(`${cellH}px`, banner);
        pageFrame.style.width = `${cols * cellW}px`;
        win.scrollTo(0, 0);

        const items = [], texts = [], links = [], linkIx = new Map();
        const linkOf = (el) => {
            const a = el.closest('a[href]');
            if (!a) return -1;
            let href;
            try { href = new URL(a.getAttribute('href'), fd.baseURI).href; } catch { return -1; }
            if (!/^https?:/.test(href)) return -1;
            if (!linkIx.has(href)) { linkIx.set(href, links.length); links.push(href); }
            return linkIx.get(href);
        };
        // Characters that aren't text nodes: form fields, list bullets.
        const direct = (x, y, str, color, clip, link) => {
            const row = Math.floor(y / cellH), c0 = Math.round(x / cellW), chars = [];
            [...str].forEach((ch, i) => {
                const code = asciiCode(ch), cx = (c0 + i + 0.5) * cellW;
                if (code === 32 || (clip && (cx < clip.l || cx > clip.r || y < clip.t || y > clip.b))) return;
                chars.push(row, c0 + i, code);
            });
            if (chars.length) texts.push({ t: y, b: y, chars, color, link });
        };
        const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
        function paint(el, tag, s, r, clip) {
            if (s.visibility !== 'visible' || r.width < 0.5 || r.height < 0.5) return;
            const fill = rgba(s.backgroundColor);
            const bw = SIDES.map((k) => (/none|hidden/.test(s[`border${k}Style`]) ? 0 : parseFloat(s[`border${k}Width`]) || 0));
            const bc = SIDES.map((k) => rgba(s[`border${k}Color`]));
            if (fill[3] > 0.02 || bw.some((w, i) => w > 0 && bc[i][3] > 0.05)) {
                const rad = parseFloat(s.borderTopLeftRadius) || 0;
                // An inline element that wraps gets one box per line.
                const boxes = s.display === 'inline' ? [...el.getClientRects()] : [r];
                for (const b of boxes) items.push({ k: 'box', x: b.left, y: b.top, w: b.width, h: b.height, clip, fill, bw, bc, rad, inl: s.display === 'inline' });
            }
            const box = { x: r.left, y: r.top, w: r.width, h: r.height, clip };
            const m = s.backgroundImage.match(/url\(["']?([^"')]+)["']?\)/);
            if (m) {
                try { items.push({ k: 'bg', ...box, src: new URL(m[1], fd.baseURI).href, size: s.backgroundSize, px: s.backgroundPositionX, py: s.backgroundPositionY, rep: s.backgroundRepeat }); } catch { /* not a URL */ }
            }
            const color = rgba(s.color), type = (el.type || '').toLowerCase();
            if (tag === 'img' || (tag === 'video' && el.poster) || (tag === 'input' && type === 'image')) {
                const pic = tag === 'video' ? el.poster : el.currentSrc || el.src;
                if (pic) items.push({ k: 'pic', ...box, src: pic, fit: s.objectFit, link: linkOf(el) });
            } else if (tag === 'svg') {
                const pic = svgURL(el, s, r, fd);
                if (pic) items.push({ k: 'pic', ...box, src: pic, fit: 'fill', link: linkOf(el) });
            } else if (tag === 'input' || tag === 'textarea' || tag === 'select') {
                const x = r.left + (parseFloat(s.paddingLeft) || 0) + bw[3];
                const y = tag === 'textarea' ? r.top + (parseFloat(s.paddingTop) || 0) + bw[0] + cellH / 2 : r.top + r.height / 2;
                let str = '', col = color, at = x;
                if (tag === 'select') str = `${el.selectedOptions?.[0]?.text ?? ''} v`;
                else if (type === 'checkbox') { str = el.checked ? '[x]' : '[ ]'; at = r.left; }
                else if (type === 'radio') { str = el.checked ? '(*)' : '( )'; at = r.left; }
                else if (/^(hidden|range|color|file)$/.test(type)) str = '';
                else if (/^(submit|button|reset)$/.test(type)) {
                    str = el.value || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '');
                    at = r.left + (r.width - str.length * cellW) / 2;
                } else if (type === 'password') str = '*'.repeat(el.value.length);
                else {
                    str = (el.value || '').split('\n')[0];
                    if (!str && el.placeholder) { str = el.placeholder; col = [color[0], color[1], color[2], color[3] * 0.55]; }
                }
                if (str) direct(at, y, str, col, clip, -1);
            }
            if (s.display === 'list-item' && s.listStyleType !== 'none' && s.listStylePosition !== 'inside') {
                const t = s.listStyleType;
                let mark = t === 'circle' ? 'o' : t === 'square' ? '#' : '*';
                if (/decimal|roman|alpha|latin|greek/.test(t)) {
                    const list = el.parentElement;
                    const start = list?.localName === 'ol' ? parseInt(list.getAttribute('start'), 10) || 1 : 1;
                    mark = `${start + [...(list?.children ?? [])].filter((c) => c.localName === 'li').indexOf(el)}.`;
                }
                direct(r.left - (mark.length + 1) * cellW, r.top + (parseFloat(s.paddingTop) || 0) + bw[0] + cellH / 2, mark, color, clip, -1);
            }
        }
        const cut = (a, b) => (a ? { l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) } : b);
        const SKIP = new Set(['head', 'style', 'script', 'template', 'title', 'meta', 'link', 'option', 'optgroup', 'datalist']);
        function walk(el, s, clip) {
            for (const n of el.childNodes) {
                if (n.nodeType === 3) {
                    if (s.visibility === 'visible' && /\S/.test(n.data)) texts.push({ node: n, color: rgba(s.color), tt: s.textTransform, clip, link: linkOf(el), big: big && !!el.closest('h1, h2') });
                    continue;
                }
                if (n.nodeType !== 1 || SKIP.has(n.localName)) continue;
                const ns = win.getComputedStyle(n);
                if (ns.display === 'none' || parseFloat(ns.opacity) < 0.05) continue;
                const tag = n.localName, r = n.getBoundingClientRect();
                let c = ns.position === 'fixed' ? null : clip;
                paint(n, tag, ns, r, c);
                // Hidden-but-readable text (skip links, screen-reader labels) is clipped to nothing.
                if ((ns.clip !== 'auto' && /absolute|fixed/.test(ns.position)) || /inset\((50|100)%/.test(ns.clipPath)) continue;
                if (ns.overflowX !== 'visible' || ns.overflowY !== 'visible' || ns.clipPath !== 'none') c = cut(c, { l: r.left, t: r.top, r: r.right, b: r.bottom });
                if (c && (c.r - c.l < 1 || c.b - c.t < 1)) continue;
                if (/^(svg|img|video|canvas|select|textarea|input)$/.test(tag)) continue;
                walk(n, ns, c);
            }
        }
        walk(fd.documentElement, win.getComputedStyle(fd.documentElement), null);

        // Sort everything into the chunks of rows it touches.
        const height = Math.max(fd.documentElement.scrollHeight, fd.body.scrollHeight);
        const rows = Math.max(1, Math.min(MAX_ROWS, Math.ceil(height / cellH)));
        const nChunks = Math.ceil(rows / CHUNK), bottom = rows * cellH;
        const span = (t, b) => [clamp(Math.floor(t / cellH / CHUNK), 0, nChunks - 1), clamp(Math.floor(b / cellH / CHUNK), 0, nChunks - 1)];
        const byChunk = Array.from({ length: nChunks }, () => []), textByChunk = Array.from({ length: nChunks }, () => []);
        const srcItems = new Map();
        for (const it of items) {
            if (it.y > bottom || it.y + it.h < 0) continue;
            [it.c0, it.c1] = span(it.y, it.y + it.h);
            for (let k = it.c0; k <= it.c1; k++) byChunk[k].push(it);
            if (it.src) { if (!srcItems.has(it.src)) srcItems.set(it.src, []); srcItems.get(it.src).push(it); }
        }
        const range = fd.createRange();
        for (const t of texts) {
            if (t.node) {
                range.selectNodeContents(t.node);
                const b = range.getBoundingClientRect();
                if (b.width < 0.5) continue;
                t.t = b.top; t.b = b.bottom;
            }
            if (t.b < 0 || t.t > bottom) continue;
            const pad = t.big ? cellH : 0; // a banner letter reaches a row above and below its line
            const [a, b] = span(t.t - pad, t.b + pad);
            for (let k = a; k <= b; k++) textByChunk[k].push(t);
        }
        const htmlBg = rgba(win.getComputedStyle(fd.documentElement).backgroundColor), bodyBg = rgba(win.getComputedStyle(fd.body).backgroundColor);
        const root = htmlBg[3] > 0.5 ? htmlBg : bodyBg[3] > 0.5 ? bodyBg : [255, 255, 255, 1];
        return { cols, rows, cellW, cellH, byChunk, textByChunk, srcItems, links, fd, range, root: pack(root[0], root[1], root[2]), cut: height > bottom, big };
    }

    // Where each letter of a text node landed, as (row, column, character) triples.
    function measure(t, L) {
        const out = [], s = t.node.data, rg = L.range, cl = t.clip;
        let prevRow = -1, prevCol = 0, prevLeft = 0;
        for (let i = 0; i < s.length; i++) {
            const k = s.charCodeAt(i), len = k >= 0xd800 && k < 0xdc00 ? 2 : 1;
            const ch = s.substr(i, len), prev = s[i - 1];
            rg.setStart(t.node, i); rg.setEnd(t.node, i + len);
            i += len - 1;
            if (/\s/.test(ch)) continue;
            const r = rg.getBoundingClientRect();
            if (r.width < 0.5) continue;
            const cx = r.left + r.width / 2, cy = (r.top + r.bottom) / 2;
            if (cl && (cx < cl.l || cx > cl.r || cy < cl.t || cy > cl.b)) continue;
            const code = len === 2 ? 63 : asciiCode(cased(ch, t.tt, prev));
            if (code === 32) continue;
            const row = Math.floor(cy / L.cellH);
            // Along a line, step from the previous letter, so rounding never stacks two letters in one cell.
            const col = row === prevRow ? prevCol + Math.max(1, Math.round((r.left - prevLeft) / L.cellW)) : Math.floor(r.left / L.cellW + 0.5);
            prevRow = row; prevCol = col; prevLeft = r.left;
            out.push(row, col, code);
        }
        return out;
    }

    // Paint the boxes, borders and pictures of one chunk of rows (no text) at 4 × 8 sub-pixels per cell.
    const css4 = (c) => `rgba(${c[0]},${c[1]},${c[2]},${c[3]})`;
    function paintChunk(d, ci, nr) {
        const w = d.cols * SW, h = nr * SH, g = sctx;
        scratch.width = w; scratch.height = h; // also resets the context
        g.fillStyle = colour(d.root);
        g.fillRect(0, 0, w, h);
        const sx = SW / d.cellW, sy = SH / d.cellH;
        g.setTransform(sx, 0, 0, sy, 0, -ci * CHUNK * SH);
        g.imageSmoothingQuality = 'high';
        for (const it of d.byChunk[ci]) {
            if (it.k === 'box' && it.la === undefined) it.la = lineKind(it, d);
            paintItem(g, it, sx, sy, d.lines && it.la);
        }
        g.setTransform(1, 0, 0, 1, 0, 0);
        return g.getImageData(0, 0, w, h).data;
    }
    function paintItem(g, it, sx, sy, lined) {
        g.save();
        if (it.clip) { g.beginPath(); g.rect(it.clip.l, it.clip.t, it.clip.r - it.clip.l, it.clip.b - it.clip.t); g.clip(); }
        if (it.k === 'box') {
            const rad = Math.min(it.rad, it.w / 2, it.h / 2);
            if (it.fill[3] > 0.02) {
                g.fillStyle = css4(it.fill);
                if (rad > 1) { g.beginPath(); g.roundRect(it.x, it.y, it.w, it.h, rad); g.fill(); } else g.fillRect(it.x, it.y, it.w, it.h);
            }
            // Lines at least one sub-pixel thick, so even hairlines come out as characters.
            const [t, r, b, l] = it.bw, minX = 1 / sx, minY = 1 / sy;
            if (lined) { /* drawn as line characters instead */ } else if (rad > 1 && t > 0 && t === r && r === b && b === l) {
                g.strokeStyle = css4(it.bc[0]); g.lineWidth = Math.max(t, minX);
                g.beginPath(); g.roundRect(it.x + t / 2, it.y + t / 2, it.w - t, it.h - t, Math.max(0, rad - t / 2)); g.stroke();
            } else {
                const side = (w, c, x, y, ww, hh) => { if (w > 0 && c[3] > 0.05) { g.fillStyle = css4(c); g.fillRect(x, y, ww, hh); } };
                side(t, it.bc[0], it.x, it.y, it.w, Math.max(t, minY));
                side(b, it.bc[2], it.x, it.y + it.h - Math.max(b, minY), it.w, Math.max(b, minY));
                side(l, it.bc[3], it.x, it.y, Math.max(l, minX), it.h);
                side(r, it.bc[1], it.x + it.w - Math.max(r, minX), it.y, Math.max(r, minX), it.h);
            }
        } else {
            const im = ready.get(it.src);
            if (im === undefined) want(it.src);
            else if (im) {
                g.beginPath(); g.rect(it.x, it.y, it.w, it.h); g.clip();
                if (it.k === 'pic') drawFit(g, im, it); else drawTiles(g, im, it);
            } else if (it.k === 'pic' && it.w > 8 && it.h > 8) {
                // couldn't read it: an empty frame where it was
                g.strokeStyle = 'rgba(128,128,128,.9)'; g.lineWidth = Math.max(1 / sx, 1 / sy);
                g.strokeRect(it.x + 1, it.y + 1, it.w - 2, it.h - 2);
            }
        }
        g.restore();
    }
    function drawFit(g, im, it) {
        const iw = im.naturalWidth || it.w, ih = im.naturalHeight || it.h;
        if (/contain|cover|scale-down/.test(it.fit)) {
            let s = it.fit === 'cover' ? Math.max(it.w / iw, it.h / ih) : Math.min(it.w / iw, it.h / ih);
            if (it.fit === 'scale-down') s = Math.min(1, s);
            g.drawImage(im, it.x + (it.w - iw * s) / 2, it.y + (it.h - ih * s) / 2, iw * s, ih * s);
        } else if (it.fit === 'none') g.drawImage(im, it.x + (it.w - iw) / 2, it.y + (it.h - ih) / 2);
        else g.drawImage(im, it.x, it.y, it.w, it.h);
    }
    // A CSS background: its size, position and repeat, as the browser would place it (first layer only).
    function drawTiles(g, im, it) {
        const iw = im.naturalWidth || 1, ih = im.naturalHeight || 1, first = (v) => v.split(',')[0].trim();
        let dw = iw, dh = ih;
        const size = first(it.size);
        if (size === 'cover' || size === 'contain') {
            const s = size === 'cover' ? Math.max(it.w / iw, it.h / ih) : Math.min(it.w / iw, it.h / ih);
            dw = iw * s; dh = ih * s;
        } else {
            const [a, b = 'auto'] = size.split(/\s+/);
            const len = (v, ref) => (v === 'auto' ? null : v.endsWith('%') ? (parseFloat(v) / 100) * ref : parseFloat(v));
            const A = len(a, it.w), B = len(b, it.h);
            if (A != null && B != null) { dw = A; dh = B; } else if (A != null) { dw = A; dh = (ih * A) / iw; } else if (B != null) { dh = B; dw = (iw * B) / ih; }
        }
        if (!(dw >= 1 && dh >= 1)) return;
        const at = (v, room) => { v = first(v); return v.endsWith('%') ? (parseFloat(v) / 100) * room : parseFloat(v) || 0; };
        const px = it.x + at(it.px, it.w - dw), py = it.y + at(it.py, it.h - dh);
        const rep = first(it.rep).split(/\s+/), again = (v) => /^(repeat|round|space)$/.test(v);
        const [rx, ry] = rep.length > 1 ? [again(rep[0]), again(rep[1])] : rep[0] === 'repeat-x' ? [true, false] : rep[0] === 'repeat-y' ? [false, true] : [again(rep[0]), again(rep[0])];
        const x0 = rx ? px - Math.ceil((px - it.x) / dw) * dw : px, y0 = ry ? py - Math.ceil((py - it.y) / dh) * dh : py;
        const x1 = rx ? it.x + it.w : x0 + 1, y1 = ry ? it.y + it.h : y0 + 1;
        let n = 0;
        for (let y = y0; y < y1 && n < 400; y += dh) for (let x = x0; x < x1 && n < 400; x += dw, n++) g.drawImage(im, x, y, dw, dh);
    }

    // ---- line art: borders as - | + and buttons as [ ] ----
    // What a box's border becomes in characters, or null to leave it painted.
    function lineKind(it, d) {
        const vis = it.bw.map((w, i) => w > 0 && it.bc[i][3] > 0.05);
        if (it.inl || !vis.some(Boolean)) return null;
        const [T, R, B, L] = vis, col = it.bc[vis.indexOf(true)], cw = d.cellW, ch = d.cellH;
        if (it.h <= ch * 0.6 && it.w >= cw * 2) return { kind: 'h', code: it.h >= 3 ? 61 : 45, col };   // a rule: - or =
        if (it.w <= cw * 0.6 && it.h >= ch * 1.5) return { kind: 'v', col };                            // a divider: |
        if (it.h < ch * 2.2) return L && R && it.w >= cw * 3 ? { kind: 'br', col } : null;           // a button or field: [ ]
        return { kind: 'box', col, T, R, B, L, round: it.rad > 4 };
    }
    // The border's colour, pushed far enough from the background behind it to read as a line.
    const LINE_AMBER = 0x9c8350;
    function lineColour(d, c, b) {
        if (d.mode !== 'true' && d.mode !== 'color') return LINE_AMBER;
        const bg = d.mode === 'true' ? [(b >> 16) & 255, (b >> 8) & 255, b & 255] : d.G.bg;
        let rgb = [0, 1, 2].map((k) => bg[k] + (c[k] - bg[k]) * c[3]);
        const lum = (x) => 0.3 * x[0] + 0.59 * x[1] + 0.11 * x[2], lb = lum(bg), l = lum(rgb);
        if (Math.abs(l - lb) < 70) {
            if (lb > 128) { const k = l > 0 ? Math.max(0, lb - 70) / l : 0; rgb = rgb.map((v) => v * k); }
            else { const k = (Math.min(255, lb + 70) - l) / Math.max(1, 255 - l); rgb = rgb.map((v) => v + (255 - v) * k); }
        }
        return pack(...rgb);
    }
    function drawLine(d, c, it, r0, nr) {
        const la = it.la, cw = d.cellW, chh = d.cellH, cols = d.cols, cl = it.clip;
        const put = (row, col, code) => {
            if (row < r0 || row >= r0 + nr || col < 0 || col >= cols) return;
            if (cl) { const x = (col + 0.5) * cw, y = (row + 0.5) * chh; if (x < cl.l || x > cl.r || y < cl.t || y > cl.b) return; }
            const i = (row - r0) * cols + col;
            c.code[i] = code; c.fg[i] = lineColour(d, la.col, c.bg[i]); c.txt[i] = 1;
        };
        // Each edge in the cell its border line runs through (the middle of the line, for thick ones).
        const half = (k) => Math.max(0.5, it.bw[k]) / 2;
        const x0 = Math.floor((it.x + half(3)) / cw), x1 = Math.floor((it.x + it.w - half(1)) / cw);
        const y0 = Math.floor((it.y + half(0)) / chh), y1 = Math.floor((it.y + it.h - half(2)) / chh);
        if (la.kind === 'h') { const y = Math.floor((it.y + it.h / 2) / chh); for (let x = x0; x <= x1; x++) put(y, x, la.code); return; }
        if (la.kind === 'v') { const x = Math.floor((it.x + it.w / 2) / cw); for (let y = Math.max(y0, r0); y <= Math.min(y1, r0 + nr - 1); y++) put(y, x, 124); return; }
        if (la.kind === 'br') { const y = Math.floor((it.y + it.h / 2) / chh); put(y, x0, 91); put(y, x1, 93); return; }
        for (let y = Math.max(y0, r0); y <= Math.min(y1, r0 + nr - 1); y++) {
            if ((y === y0 && la.T) || (y === y1 && la.B)) { for (let x = x0; x <= x1; x++) put(y, x, 45); continue; }
            if (la.L) put(y, x0, 124);
            if (la.R) put(y, x1, 124);
        }
        const top = la.round ? 46 : 43, bot = la.round ? 39 : 43;
        if (la.T && la.L) put(y0, x0, top);
        if (la.T && la.R) put(y0, x1, top);
        if (la.B && la.L) put(y1, x0, bot);
        if (la.B && la.R) put(y1, x1, bot);
    }

    // One chunk of the page: the painted parts converted to characters, then the page's text written in.
    function pageChunk(d, ci) {
        const r0 = ci * CHUNK, nr = Math.min(CHUNK, d.rows - r0), w = d.cols * SW, n = d.cols * nr;
        const px = paintChunk(d, ci, nr);
        const c = { code: new Uint16Array(n), fg: new Uint32Array(n), bg: new Uint32Array(n), txt: new Uint8Array(n), link: new Int32Array(n).fill(-1), born: d.reborn.get(ci) ?? -1 };
        for (let ry = 0; ry < nr; ry++) for (let cx = 0; cx < d.cols; cx++) convertCell(px, w, cx, ry, d, c, ry * d.cols + cx);
        // pictures that are links
        for (const it of d.byChunk[ci]) {
            if (!(it.link >= 0)) continue;
            const ya = Math.max(r0, Math.floor(it.y / d.cellH)), yb = Math.min(r0 + nr - 1, Math.floor((it.y + it.h) / d.cellH));
            const xa = Math.max(0, Math.floor(it.x / d.cellW)), xb = Math.min(d.cols - 1, Math.floor((it.x + it.w) / d.cellW));
            for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) c.link[(y - r0) * d.cols + x] = it.link;
        }
        if (d.lines) for (const it of d.byChunk[ci]) if (it.la) drawLine(d, c, it, r0, nr);
        // the page's own text, letter for letter
        for (const t of d.textByChunk[ci]) {
            if (!t.chars) t.chars = measure(t, d);
            const ch = t.chars, [cr, cg, cb, ca] = t.color;
            const write = (row, col, code) => {
                if (row < 0 || row >= nr || col < 0 || col >= d.cols) return;
                const i = row * d.cols + col;
                c.code[i] = code; c.txt[i] = 1;
                if (t.link >= 0) c.link[i] = t.link;
                if (d.mode === 'true') {
                    const b = c.bg[i], br = (b >> 16) & 255, bgn = (b >> 8) & 255, bb = b & 255;
                    c.fg[i] = pack(br + (cr - br) * ca, bgn + (cg - bgn) * ca, bb + (cb - bb) * ca);
                } else if (d.mode === 'color') {
                    c.bg[i] = pack(...d.G.bg); c.fg[i] = pack(cr, cg, cb);
                } else { c.bg[i] = PAGE; c.fg[i] = t.link >= 0 ? LINK : AMBER; }
            };
            for (let j = 0; j < ch.length; j += 3) {
                const row = ch[j] - r0, col = ch[j + 1], code = ch[j + 2];
                if (!t.big) { write(row, col, code); continue; }
                // a banner letter, 3 × 3, centred on the letter's row; anything the font lacks stays plain
                const gl = BANNER[String.fromCharCode(code).toUpperCase()];
                if (!gl) { write(row, col + 1, code); continue; }
                for (let k = 0; k < 9; k++) if (gl.charCodeAt(k) !== 32) write(row - 1 + Math.floor(k / 3), col + (k % 3), gl.charCodeAt(k));
            }
        }
        d.chunks.set(ci, c);
        return c;
    }

    function pageDoc(L, mode) {
        const d = { page: true, ...L, mode, lines: fx.lines, aspect: L.cellH / L.cellW, cw: glyphSet().cw, noise: noiseFor(mode), G: null, chunks: new Map(), reborn: new Map() };
        if (mode !== 'true') {
            const nr = Math.min(CHUNK, L.rows);
            // Measured against the page's own background, not whatever fills its first rows (a dark banner, say).
            d.G = globalsOf(paintChunk(d, 0, nr), d.cols * SW * nr * SH, [(L.root >> 16) & 255, (L.root >> 8) & 255, L.root & 255]);
        }
        return d;
    }

    // ---- links ----
    function linkAt(e) {
        if (!doc?.page) return null;
        const b = cv.getBoundingClientRect();
        const col = Math.floor(((e.clientX - b.left) * view.dpr) / view.cellW), row = Math.floor(pos + ((e.clientY - b.top) * view.dpr) / view.cellH);
        if (col < 0 || col >= doc.cols || row < 0 || row >= doc.rows) return null;
        const c = doc.chunks.get(Math.floor(row / CHUNK));
        const k = c ? c.link[(row % CHUNK) * doc.cols + col] : -1;
        return k >= 0 ? doc.links[k] : null;
    }
    // Where on the canvas a pointer event was, as fractions of its size: where a ripple starts.
    const spot = (e) => { const b = cv.getBoundingClientRect(); return { u: clamp((e.clientX - b.left) / b.width, 0, 1), v: clamp((e.clientY - b.top) / b.height, 0, 1) }; };
    function follow(href, e) {
        const to = new URL(href);
        if (doc?.page && to.hash && to.href.split('#')[0] === page.url.split('#')[0]) {
            const id = decodeURIComponent(to.hash.slice(1));
            const el = doc.fd.getElementById(id) || doc.fd.getElementsByName(id)[0];
            if (el) { fling = false; target = clamp(el.getBoundingClientRect().top / doc.cellH, 0, maxScroll()); wake(); }
            return;
        }
        run(to.href, e ? spot(e) : null);
    }

    // ---- loading ----
    const colsNow = () => clamp(Math.round(cv.parentElement.clientWidth / +sizeSel.value), 40, 360);
    let bringIn = false;
    function show(d) {
        lifeEnd();
        const frac = doc && doc.rows > 1 ? pos / doc.rows : 0;
        doc = d;
        sizeView();
        pos = target = clamp(frac * doc.rows, 0, maxScroll());
        fling = false;
        lifeUI();
        // A newly opened site brings the whole viewer into the window.
        if (bringIn) { bringIn = false; cv.parentElement.scrollIntoView({ block: 'start', behavior: isStill() ? 'auto' : 'smooth' }); }
        if (rippleNext) { trans = { phase: 'in', t0: performance.now(), ...rippleNext }; rippleNext = null; }
        wake();
    }
    async function render() {
        if (page) {
            const seq = ++layoutSeq, cols = colsNow();
            if (!page.L || page.L.cols !== cols || page.L.big !== fx.headings) {
                say(`laying out ${new URL(page.url).hostname} in characters…`);
                const L = await layoutPage(cols, seq);
                if (seq !== layoutSeq) return null; // a newer layout took over
                if (!L) return false;
                page.L = L;
            }
            const L = page.L;
            show(pageDoc(L, modeSel.value));
            say(`${L.cols} × ${L.rows}${L.cut ? ' (cut short)' : ''} · the page's own text; its boxes, lines and pictures in characters · via r.jina.ai · scroll, drag or click a link`, 'ok');
            return true;
        }
        if (!shot) return false;
        show(makeDoc(shot.img, colsNow(), modeSel.value));
        const cut = doc.rows === MAX_ROWS ? ' (cut short)' : '';
        say(`couldn't read the page itself, so this is a screenshot in characters · ${doc.cols} × ${doc.rows}${cut} · from ${shot.provider} · scroll or drag`, 'ok');
        return true;
    }

    async function run(raw, at = null) {
        const url = normalize(raw);
        if (!url) { say('that doesn\'t look like a web address; try something like example.com', 'error'); input.focus(); return; }
        const mine = ++token;
        input.value = url;
        const host = new URL(url).hostname;
        title.textContent = host; title.classList.remove('dim');
        open.href = url; open.hidden = false;
        go.disabled = true;
        bringIn = true;
        // Ripple from the click (or the middle): the old page dissolves now, the new one opens when it's ready.
        const from = at ?? { u: 0.5, v: 0.5 }, old = doc ?? trans?.old;
        if (fx.ripple && !isStill()) {
            rippleNext = from;
            trans = old ? { phase: 'out', t0: performance.now(), ...from, old, oldPos: doc ? pos : trans.oldPos } : null;
        } else { trans = null; rippleNext = null; }
        lifeEnd();
        doc = null; page = null; shot = null; pos = target = 0;
        lifeUI();
        if (!trans) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
        wake();
        try {
            say(`fetching ${host}…`);
            const html = await fetchPage(url, mine);
            if (mine !== token) return;
            if (html) {
                page = { url, html };
                if ((await render()) !== false || mine !== token) return;
                page = null;
            }
            say(`couldn't read ${host} directly; asking for a screenshot instead…`);
            const got = await screenshot(url, mine);
            if (mine !== token) return;
            if (!got) { say('couldn\'t get that site; it may be down or block these services', 'error'); endRipple(); return; }
            shot = got;
            render();
        } catch (err) {
            if (mine === token) { say('something went wrong drawing that page', 'error'); endRipple(); }
            console.error(err);
        } finally { if (mine === token) go.disabled = false; }
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); run(input.value); });
    document.querySelectorAll('.presets button').forEach((b) => b.addEventListener('click', () => run(b.dataset.url)));
    sizeSel.addEventListener('change', render);
    modeSel.addEventListener('change', render);
    new ResizeObserver(() => { sizeView(); wake(); }).observe(cv.parentElement);
    window.addEventListener('resize', () => { sizeView(); wake(); });
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }).observe(cv);
    document.addEventListener('visibilitychange', wake);
    reduced.addEventListener('change', wake);
}
