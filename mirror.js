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
    const colsSel = $('mirror-cols'), modeSel = $('mirror-mode'), go = $('mirror-go');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isStill = () => reduced.matches;
    let token = 0, shot = null, text = '';
    if (out.clientWidth < 600) colsSel.value = '80'; // phones: fewer, bigger characters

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

    async function render(mine) {
        if (!shot) return;
        const frame = convert(shot.img, +colsSel.value, modeSel.value);
        text = frame.plain.join('\n');
        copy.disabled = false;
        say(`${frame.cols} × ${frame.rows} characters · from ${shot.provider}`, 'ok');
        await reveal(frame, mine);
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
        out.innerHTML = ''; out.style.background = '';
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
    new ResizeObserver(() => { if (shot) fit(+colsSel.value); }).observe(out);
}
