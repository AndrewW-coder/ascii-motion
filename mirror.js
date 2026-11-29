// Site to ASCII: paste a link, see the site in characters.
// A static page can't load another site's HTML (CORS), so ask a screenshot service for a picture
// of it, then sample that picture cell by cell: how far a cell's colour is from the page
// background picks the character, so text and shapes become ink on any site, light or dark.

const RAMPS = { mono: ' .:-=+*#%@', color: ' .:-=+*#%@', fine: " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$" };

// Screenshot services that send Access-Control-Allow-Origin: *, so their pixels can be read.
// Both answer with a GIF placeholder while a new screenshot is still being taken: retry then.
const PROVIDERS = [
    { name: 'mShots', tries: 8, wait: 2500, src: (u) => `https://s0.wp.com/mshots/v1/${encodeURIComponent(u)}?w=1280&h=800` },
    { name: 'thum.io', tries: 6, wait: 3000, src: (u) => `https://image.thum.io/get/width/1280/crop/800/${u}` },
];

const $ = (id) => document.getElementById(id);
const form = $('mirror-form');
if (form) init();

function init() {
    const input = $('mirror-url'), out = $('mirror-out'), status = $('mirror-status');
    const title = $('mirror-title'), open = $('mirror-open'), copy = $('mirror-copy');
    const colsSel = $('mirror-cols'), modeSel = $('mirror-mode'), go = $('mirror-go'), cv = $('mirror-canvas');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isStill = () => reduced.matches;
    let token = 0, shot = null, text = '';
    colsSel.value = out.clientWidth < 600 ? '80' : '160'; // phones: fewer, bigger characters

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

    // Measure the font's character cell so `cols` characters fill the panel width.
    function fit(cols) {
        const probe = document.createElement('span');
        probe.textContent = 'M'.repeat(40);
        probe.style.cssText = 'position:absolute;visibility:hidden;font-size:100px;line-height:1.2';
        out.appendChild(probe);
        const cw = probe.getBoundingClientRect().width / 40 / 100; // em per character
        probe.remove();
        const size = out.clientWidth / (cols * cw);
        out.style.fontSize = `${size}px`;
        return 1.2 / cw; // cell height / width
    }

    function convert(img, cols, mode) {
        const aspect = fit(cols);
        const rows = Math.max(1, Math.round((cols * img.height) / img.width / aspect));
        const canvas = document.createElement('canvas');
        canvas.width = cols; canvas.height = rows;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, cols, rows);
        const px = ctx.getImageData(0, 0, cols, rows).data, n = cols * rows;

        // The page background: the most common colour (coarsely bucketed).
        const counts = new Map();
        for (let i = 0; i < n; i++) {
            const key = ((px[i * 4] >> 4) << 8) | ((px[i * 4 + 1] >> 4) << 4) | (px[i * 4 + 2] >> 4);
            counts.set(key, (counts.get(key) || 0) + 1);
        }
        let bgKey = 0, best = -1;
        for (const [k, c] of counts) if (c > best) { best = c; bgKey = k; }
        const bg = [((bgKey >> 8) & 15) * 17, ((bgKey >> 4) & 15) * 17, (bgKey & 15) * 17];

        // Ink: distance from the background, the bigger the difference, the denser the character.
        const ink = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const dr = px[i * 4] - bg[0], dg = px[i * 4 + 1] - bg[1], db = px[i * 4 + 2] - bg[2];
            ink[i] = Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db) / 255;
        }
        // Scale by the cells that aren't background, so one big dark bar doesn't wash out the text.
        const fg = Float32Array.from(ink.filter((v) => v > 0.04)).sort();
        const top = Math.max(0.12, fg.length ? fg[Math.floor(fg.length * 0.85)] : 1);

        const ramp = RAMPS[mode], last = ramp.length - 1;
        const lines = [], plain = [];
        for (let y = 0; y < rows; y++) {
            let html = '', run = '', runColor = null, line = '';
            for (let x = 0; x < cols; x++) {
                const i = y * cols + x;
                const v = Math.min(1, ink[i] / top) ** 0.7; // lift faint cells a little
                const ch = ink[i] < 0.035 || v < 0.06 ? ' ' : ramp[Math.max(1, Math.round(v * last))];
                line += ch;
                if (mode !== 'color') continue;
                // Colour: the pixel's own colour, bucketed so neighbouring cells share a span.
                // Thin text averages towards the background when shrunk into one cell, so push the
                // colour back out from the background (more for faint cells) to keep it readable.
                const gain = 1 / Math.max(0.35, v);
                const c = ch === ' ' ? null : `#${[0, 1, 2].map((k) => {
                    const c8 = Math.max(0, Math.min(255, bg[k] + (px[i * 4 + k] - bg[k]) * gain));
                    return ((c8 >> 3) << 3).toString(16).padStart(2, '0');
                }).join('')}`;
                if (c !== runColor) { html += wrap(run, runColor); run = ''; runColor = c; }
                run += ch;
            }
            plain.push(line);
            lines.push(mode === 'color' ? html + wrap(run, runColor) : escape(line));
        }
        out.style.background = mode === 'color' ? `rgb(${bg.join(',')})` : '';
        out.dataset.mode = mode;
        return { lines, plain, cols, rows };
    }
    const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const wrap = (run, c) => (!run ? '' : c ? `<span style="color:${c}">${escape(run)}</span>` : run);

    // Rows print top to bottom with a band of noise at the leading edge, like a slow terminal.
    async function reveal(frame, mine) {
        const { lines, plain, rows } = frame;
        if (isStill()) { out.innerHTML = lines.join('\n'); return; }
        const ramp = RAMPS[modeSel.value], noise = (s) => s.replace(/\S/g, () => ramp[1 + Math.floor(Math.random() * (ramp.length - 1))]);
        const start = performance.now(), dur = Math.min(1400, 300 + rows * 14);
        while (mine === token) {
            const k = Math.min(rows, Math.floor(((performance.now() - start) / dur) * rows));
            const band = plain.slice(k, k + 3).map(noise).map(escape);
            out.innerHTML = lines.slice(0, k).concat(band).join('\n');
            if (k >= rows) return;
            await new Promise(requestAnimationFrame);
        }
    }

    // ---- true colour: each cell gets its own background and ink colour, and the character whose
    // shape best matches what is inside the cell (an edge, a corner, a stroke of a letter) ----
    const SW = 4, SH = 8; // each cell is sampled as a 4 × 8 grid
    let glyphs = null;
    // How much of each of the 4 × 8 sub-cells every printable character covers, in this font.
    function glyphSet() {
        if (glyphs) return glyphs;
        const family = getComputedStyle(out).fontFamily, fs = 64;
        const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
        g.font = `${fs}px ${family}`;
        const cw = g.measureText('M').width / fs;
        const W = Math.round(cw * fs), H = Math.round(1.2 * fs);
        c.width = W; c.height = H;
        g.font = `${fs}px ${family}`; g.textBaseline = 'middle'; g.fillStyle = '#fff';
        const chars = [], masks = [], area = (W / SW) * (H / SH);
        for (let k = 32; k < 127; k++) {
            const ch = String.fromCharCode(k);
            g.clearRect(0, 0, W, H);
            g.fillText(ch, 0, H / 2);
            const d = g.getImageData(0, 0, W, H).data, m = new Float32Array(SW * SH);
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                m[Math.min(SH - 1, ((y * SH) / H) | 0) * SW + Math.min(SW - 1, ((x * SW) / W) | 0)] += d[(y * W + x) * 4 + 3] / 255;
            }
            for (let i = 0; i < m.length; i++) m[i] /= area;
            chars.push(ch); masks.push(m);
        }
        return (glyphs = { chars, masks, cw, family });
    }

    function convertTrue(img, cols) {
        const { chars, masks, cw } = glyphSet();
        const aspect = 1.2 / cw;
        const rows = Math.max(1, Math.round((cols * img.height) / img.width / aspect));
        const w = cols * SW, h = rows * SH;
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        const px = ctx.getImageData(0, 0, w, h).data;
        const n = cols * rows, code = new Uint8Array(n), bgc = new Uint8Array(n * 3), fgc = new Uint8Array(n * 3);
        const p = new Float32Array(SW * SH * 3), m = new Float32Array(SW * SH), side = new Uint8Array(SW * SH);
        const plain = [];
        for (let cy = 0; cy < rows; cy++) {
            let line = '';
            for (let cx = 0; cx < cols; cx++) {
                // The cell's sub-pixels, and its two main colours (2-means from the darkest and lightest).
                let lo = 0, hi = 0, loL = 1e9, hiL = -1;
                for (let sy = 0, s = 0; sy < SH; sy++) for (let sx = 0; sx < SW; sx++, s++) {
                    const o = ((cy * SH + sy) * w + cx * SW + sx) * 4;
                    p[s * 3] = px[o]; p[s * 3 + 1] = px[o + 1]; p[s * 3 + 2] = px[o + 2];
                    const l = 0.3 * px[o] + 0.59 * px[o + 1] + 0.11 * px[o + 2];
                    if (l < loL) { loL = l; lo = s; }
                    if (l > hiL) { hiL = l; hi = s; }
                }
                const a = [p[lo * 3], p[lo * 3 + 1], p[lo * 3 + 2]], b = [p[hi * 3], p[hi * 3 + 1], p[hi * 3 + 2]];
                let na = 0;
                for (let it = 0; it < 3; it++) {
                    const sa = [0, 0, 0], sb = [0, 0, 0];
                    na = 0;
                    for (let s = 0; s < SW * SH; s++) {
                        const da = (p[s * 3] - a[0]) ** 2 + (p[s * 3 + 1] - a[1]) ** 2 + (p[s * 3 + 2] - a[2]) ** 2;
                        const db = (p[s * 3] - b[0]) ** 2 + (p[s * 3 + 1] - b[1]) ** 2 + (p[s * 3 + 2] - b[2]) ** 2;
                        side[s] = da <= db ? 0 : 1;
                        const t = side[s] ? sb : sa;
                        t[0] += p[s * 3]; t[1] += p[s * 3 + 1]; t[2] += p[s * 3 + 2];
                        if (!side[s]) na++;
                    }
                    const nb = SW * SH - na;
                    if (na) for (let k = 0; k < 3; k++) a[k] = sa[k] / na;
                    if (nb) for (let k = 0; k < 3; k++) b[k] = sb[k] / nb;
                }
                // The colour covering more of the cell is its background; the other is the ink.
                const [bg, fg] = na >= SW * SH - na ? [a, b] : [b, a];
                const i = cy * cols + cx;
                for (let k = 0; k < 3; k++) { bgc[i * 3 + k] = bg[k]; fgc[i * 3 + k] = fg[k]; }
                const d = [fg[0] - bg[0], fg[1] - bg[1], fg[2] - bg[2]], dd = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
                if (dd < 24 * 24) { code[i] = 0; line += ' '; continue; } // flat: just the colour
                // How far each sub-pixel is from background towards ink, then the closest glyph.
                for (let s = 0; s < SW * SH; s++) {
                    const t = ((p[s * 3] - bg[0]) * d[0] + (p[s * 3 + 1] - bg[1]) * d[1] + (p[s * 3 + 2] - bg[2]) * d[2]) / dd;
                    m[s] = t < 0 ? 0 : t > 1 ? 1 : t;
                }
                let best = 0, bestE = Infinity;
                for (let gI = 0; gI < masks.length; gI++) {
                    const gm = masks[gI];
                    let e = 0;
                    for (let s = 0; s < SW * SH && e < bestE; s++) e += (m[s] - gm[s]) ** 2;
                    if (e < bestE) { bestE = e; best = gI; }
                }
                code[i] = best;
                line += chars[best];
            }
            plain.push(line);
        }
        return { cols, rows, aspect, code, bgc, fgc, plain, chars, cw, truecolor: true };
    }

    // Size the canvas to the panel and draw rows [from, to).
    function sizeCanvas(frame) {
        const dpr = window.devicePixelRatio || 1;
        const cssW = cv.parentElement.clientWidth;
        const cellW = (cssW * dpr) / frame.cols, cellH = cellW * frame.aspect;
        cv.width = Math.round(cssW * dpr);
        cv.height = Math.round(frame.rows * cellH);
        cv.style.height = `${cv.height / dpr}px`;
        frame.cellW = cellW; frame.cellH = cellH;
    }
    function paintRows(frame, from, to) {
        const g = cv.getContext('2d');
        const { cols, code, bgc, fgc, chars, cellW, cellH, cw } = frame;
        g.font = `${cellW / cw}px ${glyphs.family}`;
        g.textBaseline = 'middle';
        const rgb = (arr, i) => `rgb(${arr[i * 3]},${arr[i * 3 + 1]},${arr[i * 3 + 2]})`;
        for (let y = from; y < to; y++) {
            for (let x = 0; x < cols; x++) {
                const i = y * cols + x;
                g.fillStyle = rgb(bgc, i);
                g.fillRect(Math.floor(x * cellW), Math.floor(y * cellH), Math.ceil(cellW) + 1, Math.ceil(cellH) + 1);
            }
            for (let x = 0; x < cols; x++) {
                const i = y * cols + x;
                if (!code[i]) continue;
                g.fillStyle = rgb(fgc, i);
                g.fillText(chars[code[i]], x * cellW, y * cellH + cellH / 2);
            }
        }
    }
    async function revealCanvas(frame, mine) {
        sizeCanvas(frame);
        if (isStill()) { paintRows(frame, 0, frame.rows); return; }
        const start = performance.now(), dur = Math.min(1400, 300 + frame.rows * 14);
        let done = 0;
        while (mine === token && done < frame.rows) {
            const k = Math.min(frame.rows, Math.ceil(((performance.now() - start) / dur) * frame.rows));
            paintRows(frame, done, k);
            done = k;
            await new Promise(requestAnimationFrame);
        }
    }

    let frameNow = null;
    async function render(mine) {
        if (!shot) return;
        const mode = modeSel.value, truecolor = mode === 'true';
        out.hidden = truecolor; cv.hidden = !truecolor;
        const frame = truecolor ? convertTrue(shot.img, +colsSel.value) : convert(shot.img, +colsSel.value, mode);
        frameNow = frame;
        text = frame.plain.join('\n');
        copy.disabled = false;
        say(`${frame.cols} × ${frame.rows} characters · from ${shot.provider}`, 'ok');
        await (truecolor ? revealCanvas(frame, mine) : reveal(frame, mine));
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
        out.innerHTML = ''; out.style.background = ''; out.hidden = false; cv.hidden = true;
        say(`asking for a screenshot of ${host}…`);
        let got = null;
        try { got = await screenshot(url, mine); } finally { if (mine === token) go.disabled = false; }
        if (mine !== token) return;
        if (!got) { shot = null; say('couldn\'t get a screenshot of that site; it may be down or block screenshot services', 'error'); return; }
        shot = got;
        await render(mine);
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); run(input.value); });
    document.querySelectorAll('.presets button').forEach((b) => b.addEventListener('click', () => run(b.dataset.url)));
    colsSel.addEventListener('change', () => render(++token));
    modeSel.addEventListener('change', () => render(++token));
    copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(text); say('copied the text to your clipboard', 'ok'); }
        catch { say('your browser blocked the clipboard', 'error'); }
    });
    // Keep the characters filling the width when the panel resizes.
    new ResizeObserver(() => {
        if (!frameNow) return;
        if (frameNow.truecolor) { sizeCanvas(frameNow); paintRows(frameNow, 0, frameNow.rows); } else fit(+colsSel.value);
    }).observe(out.parentElement);
}
