// ascii/motion: music → ascii.
// The sound comes from a little song played by oscillators, an audio file or the microphone. An AnalyserNode reads
// its spectrum and waveform every frame, and the chosen mode turns them into characters on a grid.
const $ = (id) => document.getElementById(id);
const cv = $('viz-canvas'), statusEl = $('viz-status');
const modeSel = $('viz-mode'), sizeSel = $('viz-size'), palSel = $('viz-palette');
const btnMic = $('src-mic'), btnTab = $('src-tab'), btnAll = $('src-all'), btnFile = $('src-file'), fileIn = $('viz-file');
const btnPlay = $('viz-play'), btnAuto = $('viz-auto'), btnCrt = $('viz-crt'), btnFull = $('viz-full');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rnd = Math.random;
const FAMILY = getComputedStyle(document.body).fontFamily;
const BG = '#0d0e0f';
const RAMP = ' .:-=+*#%@';
const code = (s) => [...s].map((c) => c.codePointAt(0));
const RAMPC = code(RAMP);

// ---- colours: each palette is 16 steps from dark to bright ----
function ramp(stops, n = 16) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const t = (i / (n - 1)) * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(t)), f = t - k;
        const mix = (s) => Math.round(((stops[k] >> s) & 255) * (1 - f) + ((stops[k + 1] >> s) & 255) * f);
        out.push(`rgb(${mix(16)},${mix(8)},${mix(0)})`);
    }
    return out;
}
const PALETTES = {
    amber: ramp([0x2b2925, 0x6d6a62, 0xd8d4c8, 0xf2b84b]),
    fire: ramp([0x2a0d06, 0x8a2a0c, 0xe0601c, 0xf2b84b, 0xfff4d6]),
    ice: ramp([0x0b1a26, 0x1f5873, 0x4fb3c9, 0xbfeef0, 0xffffff]),
    phosphor: ramp([0x07200f, 0x1d6b33, 0x45d16a, 0xc8ffd2]),
    mono: ramp([0x262626, 0x8a8a8a, 0xf0f0f0]),
};

// ---- the grid: a character and a brightness (0 = nothing, 1-15) per cell ----
const view = { dpr: 1, cols: 0, rows: 0, cellW: 0, cellH: 0, ox: 0, oy: 0, font: '', aspect: 2 };
let ch = new Uint32Array(0), lv = new Uint8Array(0);
function put(x, y, c, l) {
    if (x < 0 || y < 0 || x >= view.cols || y >= view.rows) return;
    const i = y * view.cols + x;
    ch[i] = c; lv[i] = clamp(Math.round(l), 1, 15);
}
function text(x, y, s, l) { let k = 0; for (const c of s) put(x + k++, y, c.codePointAt(0), l); }

// ---- sound ----
let ac = null, analyser = null, src = null;
let freq = new Uint8Array(1024), wave = new Uint8Array(2048).fill(128);
function audio() {
    if (ac) return ac;
    ac = new (window.AudioContext || window.webkitAudioContext)();
    analyser = ac.createAnalyser();
    analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.55;
    analyser.minDecibels = -90; analyser.maxDecibels = -22;
    freq = new Uint8Array(analyser.frequencyBinCount); wave = new Uint8Array(analyser.fftSize).fill(128);
    return ac;
}
function stopSource() {
    if (!src) return;
    src.stop();
    src = null;
    if (ac?.state === 'suspended') ac.resume();
    sourceUI();
}

// An audio file of your own: one <audio> element, wired into the analyser once and reused for each.
const player = new Audio();
let playerNode = null, playerUrl = '';
player.addEventListener('ended', () => { say('the song ended · space plays it again'); sourceUI(); });
player.addEventListener('play', () => sourceUI());
player.addEventListener('pause', () => sourceUI());
async function playUrl(url, kind, name) {
    const a = audio();
    stopSource();
    if (a.state === 'suspended') a.resume();
    if (playerUrl) { URL.revokeObjectURL(playerUrl); playerUrl = ''; }
    player.src = url;
    if (!playerNode) playerNode = a.createMediaElementSource(player);
    playerNode.connect(analyser); playerNode.connect(a.destination);
    src = {
        kind, name, player: true,
        get paused() { return player.paused; },
        toggle() { return player.paused ? player.play() : player.pause(); },
        stop() { player.pause(); playerNode.disconnect(); },
    };
    sourceUI();
    try { await player.play(); } catch (e) { if (e?.name !== 'AbortError' && src?.player) say(`couldn't play ${name}${kind === 'file' ? ': the browser may not know this format' : ''}`, 'error'); }
}
function startFile(file) {
    if (!file) return;
    if (!/^audio\//.test(file.type) && !/\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|webm)$/i.test(file.name)) { say(`${file.name} doesn't look like an audio file`, 'error'); return; }
    const url = URL.createObjectURL(file);
    playUrl(url, 'file', file.name.replace(/\.[^.]+$/, ''));
    playerUrl = url;
}

// ---- requesting a song: search Apple's iTunes catalogue and offer up to five matches, played whole by default ----
const songForm = $('song-form'), songQ = $('song-q'), songList = $('song-results');
let songSeq = 0;
async function searchSongs(q) {
    const seq = ++songSeq;
    songList.replaceChildren();
    songList.hidden = false;
    const note = (t, kind = '') => { const li = document.createElement('li'); li.className = `song-note ${kind}`; li.textContent = t; songList.replaceChildren(li); };
    note(`searching for “${q}”…`);
    layout();
    let results;
    try {
        const r = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: q, media: 'music', entity: 'song', limit: '12' })}`);
        if (!r.ok) throw new Error(`the search answered ${r.status}`);
        results = (await r.json()).results ?? [];
    } catch (e) {
        if (seq === songSeq) note(`couldn't search: ${e.message ?? e}`, 'error');
        return;
    }
    if (seq !== songSeq) return;
    // Up to five, with no repeats of the same song by the same artist.
    const seen = new Set(), picks = [];
    for (const t of results) {
        const key = `${t.trackName}|${t.artistName}`.toLowerCase();
        if (!t.trackName || seen.has(key)) continue;
        seen.add(key); picks.push(t);
        if (picks.length === 5) break;
    }
    if (!picks.length) { note(`nothing found for “${q}” · try the artist and the song name`, 'error'); return; }
    songList.replaceChildren(...picks.map((t, k) => {
        const li = document.createElement('li'), b = document.createElement('button');
        li.className = 'song-row';
        b.type = 'button';
        b.className = 'song-main';
        const num = document.createElement('span'), name = document.createElement('span'), who = document.createElement('span');
        num.className = 'song-n'; num.textContent = `${k + 1}`;
        name.className = 'song-name'; name.textContent = t.trackName;
        who.className = 'dim'; who.textContent = ` · ${t.artistName}${t.collectionName ? ` · ${t.collectionName}` : ''}${t.releaseDate ? ` (${t.releaseDate.slice(0, 4)})` : ''}`;
        b.append(num, name, who);
        const label = `${t.trackName} · ${t.artistName}`;
        b.title = `play the whole song: opens it on ${SERVICES[songFrom.value].name}, then you share that tab`;
        b.addEventListener('click', () => { pick(b); fullSong(t, label); });
        li.append(b);
        return li;
    }));
    songList.querySelector('button').focus();
    layout();
}
// Whole songs can't be streamed into a page from the big services, so a requested song opens on one of them in a new
// tab, where you start it, and then that tab's sound is shared back here. Only Chrome and Edge on a computer can share
// a tab's sound; elsewhere the song still opens, and the page says why it can't be drawn.
const songFrom = $('song-from');
const SERVICES = {
    youtube: { name: 'YouTube', url: (t) => `https://www.youtube.com/results?${new URLSearchParams({ search_query: `${t.artistName} ${t.trackName}` })}` },
    spotify: { name: 'Spotify', url: (t) => `https://open.spotify.com/search/${encodeURIComponent(`${t.artistName} ${t.trackName}`)}` },
    soundcloud: { name: 'SoundCloud', url: (t) => `https://soundcloud.com/search/sounds?${new URLSearchParams({ q: `${t.artistName} ${t.trackName}` })}` },
    apple: { name: 'Apple Music', url: (t) => t.trackViewUrl || `https://music.apple.com/search?${new URLSearchParams({ term: `${t.artistName} ${t.trackName}` })}` },
};
const canShareTab = () => !!navigator.mediaDevices?.getDisplayMedia && !matchMedia('(pointer: coarse)').matches;
let pending = null; // { label, li }: a song opened in another tab, waiting for its tab to be shared
function pick(b) { for (const x of songList.querySelectorAll('.song-main')) x.classList.toggle('is-picked', x === b); }
function clearPending() { pending?.li.remove(); pending = null; layout(); }
function fullSong(t, label) {
    clearPending();
    const svc = SERVICES[songFrom.value];
    const url = svc.url(t);
    window.open(url, '_blank', 'noopener');
    const li = document.createElement('li'), msg = document.createElement('span'), go = document.createElement('button');
    // If the browser blocked the new tab, the link opens it again.
    const again = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: `open ${svc.name} ↗` });
    li.className = 'song-share';
    msg.append(`start “${t.trackName}” in the new tab (no tab? `, again, `), come back, then`);
    go.type = 'button'; go.className = 'song-go'; go.textContent = 'share that tab ▸';
    go.title = 'choose the tab playing the song and tick “share tab audio” (Enter)';
    go.addEventListener('click', async () => { const p = pending; await startTab(label); if (src?.kind === 'tab' && pending === p) clearPending(); });
    li.append(msg, go);
    if (!canShareTab()) {
        msg.replaceChildren(`“${t.trackName}” opened on ${svc.name} (`, again, `), but this browser can't share a tab's sound, so it can't be drawn here · use Chrome or Edge on a computer`);
        li.classList.add('error'); go.remove();
    }
    songList.append(li);
    pending = { label, li, go };
    if (canShareTab()) say(`opened ${svc.name} in a new tab · start the song there, then share that tab`, 'ok');
    layout();
}
// Coming back from the song's tab: the share button is ready, so Enter (or space) opens the picker.
addEventListener('focus', () => { if (pending?.go.isConnected && src?.kind !== 'tab') pending.go.focus({ preventScroll: true }); });
const SFROM = 'ascii-motion-viz-from';
try { if (localStorage.getItem(SFROM) in SERVICES) songFrom.value = localStorage.getItem(SFROM); } catch {}
songFrom.addEventListener('change', () => {
    try { localStorage.setItem(SFROM, songFrom.value); } catch {}
    for (const b of songList.querySelectorAll('.song-main')) b.title = `play the whole song: opens it on ${SERVICES[songFrom.value].name}, then you share that tab`;
});
songForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = songQ.value.trim();
    if (q) searchSongs(q);
    else songQ.focus();
});
// Arrow keys move through the choices and 1-5 pick one; Esc goes back to the box.
songList.addEventListener('keydown', (e) => {
    const bs = [...songList.querySelectorAll('.song-main')], i = bs.indexOf(document.activeElement);
    if (i < 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus(); e.preventDefault(); e.stopPropagation(); }
    else if (e.key === 'Escape') { songQ.focus(); e.stopPropagation(); }
    else if (/^[1-5]$/.test(e.key) && bs[+e.key - 1]) { bs[+e.key - 1].click(); e.preventDefault(); e.stopPropagation(); }
});

// Another tab's sound: the browser's screen-sharing prompt, with "share tab audio" ticked, hands over a live stream
// of whatever that tab plays (Spotify, YouTube, SoundCloud…), so whole songs can be drawn. Chrome and Edge on desktop.
// whole = true listens to everything the computer plays (any app, any tab): the browser's screen-sharing prompt with
// "entire screen" and "also share system audio". Chrome and Edge on Windows and ChromeOS offer that; on a Mac only
// tabs can share sound.
async function startTab(label, whole = false) {
    const a = audio();
    if (!navigator.mediaDevices?.getDisplayMedia) { say('this browser can’t share sound from other tabs or apps · try Chrome or Edge on a computer', 'error'); return; }
    say(whole ? 'pick “entire screen” and turn on “also share system audio”…' : 'pick the tab that plays your song, and tick “share tab audio”…');
    let stream;
    try {
        // Chrome only offers sound alongside a picture, so a picture is asked for and dropped straight away.
        const audioOpts = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false };
        stream = await navigator.mediaDevices.getDisplayMedia(whole
            ? { video: { displaySurface: 'monitor' }, audio: audioOpts, monitorTypeSurfaces: 'include', systemAudio: 'include', selfBrowserSurface: 'include', surfaceSwitching: 'exclude' }
            : { video: true, audio: audioOpts, selfBrowserSurface: 'exclude', systemAudio: 'include', surfaceSwitching: 'include', preferCurrentTab: false });
    } catch (e) {
        say(e?.name === 'NotAllowedError' ? 'nothing shared · the other sources still work' : `couldn’t share: ${e?.message ?? e}`, e?.name === 'NotAllowedError' ? '' : 'error');
        return;
    }
    const sound = stream.getAudioTracks()[0];
    stream.getVideoTracks().forEach((t) => t.stop());
    if (!sound) {
        stream.getTracks().forEach((t) => t.stop());
        say(whole ? 'that share had no sound · choose “entire screen” and turn on “also share system audio” (Windows or ChromeOS; on a Mac use tab)'
            : 'that share had no sound · share a browser tab and tick “share tab audio” (a window can’t share sound)', 'error');
        return;
    }
    stopSource();
    if (a.state === 'suspended') a.resume();
    const node = a.createMediaStreamSource(new MediaStream([sound]));
    node.connect(analyser); // the tab already plays it; sending it to the speakers too would double it
    const mine = {
        kind: whole ? 'all' : 'tab', live: true, paused: false,
        name: whole ? 'all sound on this computer' : label ?? (sound.label && !/^(tab|system) audio$/i.test(sound.label) ? sound.label : 'tab audio'),
        stop() { sound.stop(); node.disconnect(); },
    };
    sound.addEventListener('ended', () => { if (src === mine) { stopSource(); say(whole ? 'stopped listening to this computer' : 'the tab stopped sharing'); } });
    src = mine;
    sourceUI();
}

async function startMic() {
    const a = audio();
    if (!navigator.mediaDevices?.getUserMedia) { say('this browser has no microphone access here (it needs https)', 'error'); return; }
    say('asking to use the microphone…');
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
        say(e?.name === 'NotAllowedError' ? 'microphone not allowed · songs and files still work' : `no microphone: ${e?.message ?? e}`, 'error');
        return;
    }
    stopSource();
    if (a.state === 'suspended') a.resume();
    const node = a.createMediaStreamSource(stream);
    node.connect(analyser); // listened to only: never sent to the speakers, so it can't feed back
    src = { kind: 'mic', name: 'microphone', live: true, paused: false, stop() { stream.getTracks().forEach((t) => t.stop()); node.disconnect(); } };
    sourceUI();
}

// ---- all sound, with no prompt: a loopback recording device ----
// Windows' Stereo Mix (or a virtual cable) records whatever the speakers play. The page reaches it the way it reaches
// a microphone, and the browser remembers that permission, so once it has been used the page starts listening by
// itself on every visit. Without such a device, "all sound" falls back to sharing the entire screen with its sound.
const LOOP = /stereo ?mix|what ?u ?hear|wave ?out mix|loopback|cable output|vb-audio|voicemeeter out|blackhole|soundflower|monitor of/i;
const SALL = 'ascii-motion-viz-all';
const remember = (on) => { try { on ? localStorage.setItem(SALL, '1') : localStorage.removeItem(SALL); } catch {} };
async function micState() { try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch { return 'prompt'; } }
async function findLoop() {
    const ds = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && LOOP.test(d.label));
    return ds.find((d) => d.deviceId !== 'default' && d.deviceId !== 'communications') ?? ds[0];
}
async function startLoop(dev, auto = false) {
    const a = audio();
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: dev.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
        if (!auto) say(`couldn’t open ${dev.label}: ${e?.message ?? e}`, 'error');
        return false;
    }
    if (auto && src) { stream.getTracks().forEach((t) => t.stop()); return true; } // something else started meanwhile
    stopSource();
    a.resume().catch(() => {});
    const node = a.createMediaStreamSource(stream), track = stream.getAudioTracks()[0];
    node.connect(analyser); // only listened to: it is the speakers' own sound already
    const mine = {
        kind: 'all', name: `all sound (${dev.label.replace(/\s*\(.*\)\s*$/, '') || 'stereo mix'})`, live: true, paused: false,
        stop() { stream.getTracks().forEach((t) => t.stop()); node.disconnect(); },
    };
    track.addEventListener('ended', () => { if (src === mine) { stopSource(); say('the sound device went away'); } });
    src = mine;
    remember(true);
    sourceUI();
    return true;
}
async function startAll() {
    const md = navigator.mediaDevices;
    if (md?.getUserMedia && md.enumerateDevices) {
        let state = await micState();
        if (state === 'prompt') {
            // Device names are only visible once the microphone is allowed.
            say('allow the microphone: the page uses it to hear Stereo Mix, your computer’s own sound…');
            try { (await md.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); state = 'granted'; } catch { state = 'denied'; }
            if (state === 'granted') {
                const dev = await findLoop();
                if (dev && await startLoop(dev)) return;
                say('no Stereo Mix found · turn it on in Windows’ sound settings (Recording tab), or press all sound again to share the screen’s sound', 'error');
                return;
            }
        } else if (state === 'granted') {
            const dev = await findLoop();
            if (dev && await startLoop(dev)) return;
        }
    }
    startTab(null, true);
}
// Used before and still allowed: start listening as soon as the page opens.
(async () => {
    try { if (localStorage.getItem(SALL) !== '1') return; } catch { return; }
    if (!navigator.mediaDevices?.enumerateDevices || await micState() !== 'granted') return;
    const dev = await findLoop();
    if (dev && !src) startLoop(dev, true);
})();
// Browsers may hold sound back until the page has been clicked once; any click or key lets it through.
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { if (ac?.state === 'suspended' && src?.live) ac.resume(); }, true);

// ---- what the modes read: a log-spaced spectrum, three bands, loudness and beats ----
const A = { bass: 0, mid: 0, high: 0, level: 0, kick: 0, avg: 0, last: 0, beats: 0, frame: 0 };
const specs = new Map();
function spectrum(n) {
    let s = specs.get(n);
    if (!s) {
        const hz = (ac?.sampleRate ?? 48000) / (freq.length * 2), lo = 35, hi = 16000, e = [];
        for (let i = 0; i <= n; i++) e.push((lo * (hi / lo) ** (i / n)) / hz);
        specs.set(n, (s = { e, v: new Float32Array(n), frame: -1 }));
    }
    if (s.frame !== A.frame) {
        s.frame = A.frame;
        for (let i = 0; i < n; i++) {
            const a = s.e[i], b = s.e[i + 1];
            let v;
            if (b - a < 1) { // narrower than one bin: read between bins
                const m = (a + b) / 2, k = Math.floor(m), f = m - k;
                v = (freq[k] ?? 0) * (1 - f) + (freq[k + 1] ?? 0) * f;
            } else { v = 0; for (let k = Math.floor(a); k < Math.ceil(b); k++) v = Math.max(v, freq[k] ?? 0); }
            v = (v / 255) * (0.9 + (0.25 * i) / n); // the highs are quieter; lift them a little
            v = clamp((v - 0.12) / 0.88, 0, 1) ** 1.35; // more contrast between loud and quiet
            s.v[i] = v > s.v[i] ? v : s.v[i] * 0.82 + v * 0.18;
        }
    }
    return s.v;
}
const at = (s, t) => { const m = clamp(t, 0, 1) * (s.length - 1), k = Math.floor(m), f = m - k; return s[k] * (1 - f) + (s[Math.min(s.length - 1, k + 1)] ?? 0) * f; };
function analyse(now, dt) {
    A.frame++;
    if (analyser && src && !src.paused) { analyser.getByteFrequencyData(freq); analyser.getByteTimeDomainData(wave); }
    else { for (let i = 0; i < freq.length; i++) freq[i] *= 0.9; for (let i = 0; i < wave.length; i++) wave[i] = 128 + (wave[i] - 128) * 0.8; }
    const hz = (ac?.sampleRate ?? 48000) / (freq.length * 2);
    const band = (lo, hi) => { let s = 0, k = Math.floor(lo / hz), e = Math.max(k + 1, Math.ceil(hi / hz)); for (let i = k; i < e; i++) s += freq[i]; return s / (e - k) / 255; };
    A.bass = band(35, 160); A.mid = band(300, 2500); A.high = band(4000, 12000);
    let sq = 0;
    for (let i = 0; i < wave.length; i++) sq += (wave[i] - 128) ** 2;
    A.level = Math.min(1, Math.sqrt(sq / wave.length) / 50);
    // A beat: the bass jumps well above its recent average.
    A.kick *= Math.exp(-dt / 160);
    if (A.bass > A.avg * 1.22 + 0.04 && A.bass > 0.25 && now - A.last > 260) { A.kick = 1; A.last = now; A.beats++; }
    A.avg += (A.bass - A.avg) * Math.min(1, dt / 400);
}

// ---- the modes ----
const BLOCKS = code(' ▁▂▃▄▅▆▇█');
const modes = {
    bars: {
        palette: 'amber', peaks: [],
        reset() { this.peaks = []; },
        draw(now, dt) {
            const { cols, rows } = view, w = cols >= 100 ? 2 : 1, n = Math.max(4, Math.floor((cols + 1) / (w + 1)));
            const s = spectrum(n), x0 = Math.floor((cols - (n * (w + 1) - 1)) / 2);
            if (this.peaks.length !== n) this.peaks = new Array(n).fill(0);
            for (let i = 0; i < n; i++) {
                const h = s[i] * (rows - 1), full = Math.floor(h), part = Math.floor((h - full) * 8), x = x0 + i * (w + 1);
                this.peaks[i] = Math.max(h, this.peaks[i] - (dt * rows) / 1800);
                for (let k = 0; k <= full && k < rows; k++) {
                    const c = k < full ? BLOCKS[8] : BLOCKS[part];
                    if (c === 32) continue;
                    for (let j = 0; j < w; j++) put(x + j, rows - 1 - k, c, 3 + (12 * k) / rows);
                }
                const py = rows - 1 - Math.floor(this.peaks[i]) - 1;
                if (this.peaks[i] > 0.6) for (let j = 0; j < w; j++) put(x + j, py, 95, 15);
                else for (let j = 0; j < w; j++) put(x + j, rows - 1, 95, 2);
            }
        },
    },
    radial: {
        palette: 'amber', key: '', d: null, a: null,
        reset() { this.key = ''; },
        draw(now) {
            const { cols, rows, aspect } = view, n = 48, s = spectrum(n), key = `${cols}x${rows}`;
            if (this.key !== key) { // distance (in cell widths) and angle of each cell from the centre
                this.key = key; this.d = new Float32Array(cols * rows); this.a = new Float32Array(cols * rows);
                for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
                    const dx = x - (cols - 1) / 2, dy = (y - (rows - 1) / 2) * aspect;
                    this.d[y * cols + x] = Math.hypot(dx, dy); this.a[y * cols + x] = (Math.atan2(dy, dx) / Math.PI + 1) / 2;
                }
            }
            const S = Math.min(cols, rows * aspect) / 2, R0 = S * 0.26 * (1 + 0.18 * A.kick), rot = reduced.matches ? 0 : now / 40000;
            for (let i = 0; i < cols * rows; i++) {
                const d = this.d[i];
                if (d > S * 1.05 + R0) continue;
                const u = (this.a[i] + rot) % 1, t = u < 0.5 ? u * 2 : (1 - u) * 2, v = at(s, t);
                const R = R0 + v * S * 0.78;
                if (Math.abs(d - R0) < 0.5) { ch[i] = 111; lv[i] = 6 + Math.round(9 * A.kick); }
                else if (d > R0 && d <= R) {
                    const f = (d - R0) / (R - R0);
                    ch[i] = RAMPC[clamp(Math.round(v * 9 * (1 - 0.55 * f)), 1, 9)]; lv[i] = clamp(Math.round(3 + v * 12 * (1 - 0.4 * f)), 1, 15);
                } else if (d < R0 * 0.85 * A.bass) { ch[i] = RAMPC[1 + ((d * 0.9 - now / 90) & 3)]; lv[i] = 2 + Math.round(5 * A.bass); }
            }
        },
    },
    waterfall: {
        palette: 'ice', h: null, top: 0, acc: 0,
        reset() { this.h = null; },
        draw(now, dt) {
            const { cols, rows } = view;
            if (!this.h || this.h.length !== cols * rows) { this.h = new Uint8Array(cols * rows); this.top = 0; }
            const s = spectrum(cols);
            this.acc += dt;
            while (this.acc > 33) { // a new line every 33 ms, newest on top
                this.acc -= 33;
                this.top = (this.top + rows - 1) % rows;
                for (let x = 0; x < cols; x++) this.h[this.top * cols + x] = Math.round(s[x] * 255);
            }
            for (let y = 0; y < rows; y++) {
                const r = ((this.top + y) % rows) * cols;
                for (let x = 0; x < cols; x++) {
                    const v = this.h[r + x] / 255;
                    if (v < 0.12) continue;
                    put(x, y, RAMPC[clamp(Math.round(v * 9), 1, 9)], 1 + v * 14 * (1 - (0.5 * y) / rows));
                }
            }
        },
    },
    tunnel: {
        // A corridor: rings spaced evenly in depth flow toward you. Each ring is born at the far end with the
        // spectrum of that moment pressed into its shape (bass at the bottom, treble at the top), so the walls carry
        // the last second or two of the music past you. Guide lines run down the corridor's length.
        palette: 'amber', rings: [], beats: 0, spin: 0,
        reset() { this.rings = []; },
        draw(now, dt) {
            const { cols, rows, aspect } = view, cx = (cols - 1) / 2, cy = (rows - 1) / 2, S = Math.min(cols, rows * aspect) / 2;
            const R0 = S * 0.08, GAP = 0.1, FAR = 1;
            const speed = (reduced.matches ? 0.00012 : 0.00025) * (0.6 + A.level * 2.4 + A.kick * 1.5);
            if (!reduced.matches) this.spin += dt * 0.00006 * (0.4 + A.high * 2);
            for (const r of this.rings) r.z -= speed * dt;
            this.rings = this.rings.filter((r) => R0 / r.z < S * 2.2);
            const newest = this.rings[this.rings.length - 1];
            if (!newest || newest.z < FAR - GAP) this.rings.push({ z: newest ? newest.z + GAP : FAR, s: Float32Array.from(spectrum(24)), kick: 0 });
            if (A.beats !== this.beats) { this.beats = A.beats; const r = this.rings[this.rings.length - 1]; r.kick = 1; }
            // The line char that follows a step of (dx, dy) cells.
            const dir = (dx, dy) => { const ax = Math.abs(dx), ay = Math.abs(dy) * aspect; return ay < ax * 0.45 ? 45 : ax < ay * 0.45 ? 124 : (dx > 0) === (dy > 0) ? 92 : 47; };
            // Guide lines, from the far end out to the edge.
            const K = 8;
            for (let k = 0; k < K; k++) {
                const a = (k / K) * Math.PI * 2 + this.spin, c = Math.cos(a), s = Math.sin(a) / aspect;
                const ch0 = dir(c, s);
                for (let p = Math.max(R0 / FAR, 3); p < S * 2; p += 0.6) {
                    const f = Math.min(1, (p - R0) / S);
                    put(Math.round(cx + c * p), Math.round(cy + s * p), ch0, 1 + f * 3);
                }
            }
            // Rings, far to near so the near ones are on top.
            for (const r of this.rings) {
                const p = R0 / r.z, near = clamp(1 - (r.z - 0.08) / (FAR - 0.08), 0, 1);
                if (p < 3) continue; // too small to read: the far end is the glow
                const steps = clamp(Math.round(p * 7), 24, 520);
                let px = null, py = null;
                for (let k = 0; k <= steps; k++) {
                    const a = (k / steps) * Math.PI * 2, u = ((a / (Math.PI * 2)) + 0.25) % 1, t = u < 0.5 ? u * 2 : (1 - u) * 2;
                    const v = at(r.s, 1 - t), R = p * (1 + 0.22 * v);
                    const x = cx + Math.cos(a + this.spin) * R, y = cy + (Math.sin(a + this.spin) * R) / aspect;
                    if (px !== null) {
                        put(Math.round(x), Math.round(y), dir(x - px, y - py), (2 + near * 8 + v * 4) * (r.kick ? 1.6 : 1));
                    }
                    px = x; py = y;
                }
            }
            // The far end glows with the bass.
            const g = clamp(A.bass * 1.4 + A.kick * 0.6, 0, 1);
            if (g > 0.15) put(Math.round(cx), Math.round(cy), g > 0.7 ? 64 : g > 0.4 ? 111 : 46, 4 + g * 11);
        },
    },
    ripples: {
        // The pond is simulated on square cells (each character covers about two rows of it), so the rings stay round.
        palette: 'ice', a: null, b: null, W: 0, H: 0, acc: 0, beats: 0, splashes: [],
        reset() { this.a = null; this.splashes = []; },
        // A drop: a smooth dent of radius r (in cell widths) at character x, y.
        drop(x, y, r, s) {
            const { W, H } = this, sy = y * view.aspect, R = Math.ceil(r);
            for (let py = Math.max(1, Math.floor(sy - R)); py <= Math.min(H - 2, Math.ceil(sy + R)); py++)
                for (let px = Math.max(1, x - R); px <= Math.min(W - 2, x + R); px++) {
                    const d = Math.hypot(px - x, py - sy);
                    if (d < r) this.a[py * W + px] -= (s * (1 + Math.cos((Math.PI * d) / r))) / 2;
                }
            this.splashes.push({ x, y, t: 0 });
        },
        draw(now, dt) {
            const { cols, rows, aspect } = view, W = cols, H = Math.max(3, Math.round(rows * aspect));
            if (!this.a || this.W !== W || this.H !== H) {
                this.W = W; this.H = H; this.a = new Float32Array(W * H); this.b = new Float32Array(W * H); this.beats = A.beats;
            }
            const spot = () => [1 + Math.floor(rnd() * (cols - 2)), 1 + Math.floor(rnd() * (rows - 2))];
            // A big drop on every beat, small ones as often as the mids and treble are loud.
            if (A.beats !== this.beats) { this.beats = A.beats; this.drop(...spot(), 1.6 + A.bass * 1.4, 1.1 + A.bass); }
            const rate = (A.mid * 0.4 + A.high * 1.2) * 0.002 * dt * (reduced.matches ? 0.4 : 1);
            for (let k = Math.floor(rate) + (rnd() < rate % 1 ? 1 : 0); k > 0; k--) this.drop(...spot(), 1.2, 0.45 + A.high * 0.5);
            // The wave equation, two steps every 33 ms.
            this.acc = Math.min(this.acc + dt, 150);
            while (this.acc > 16.5) {
                this.acc -= 16.5;
                const a = this.a, b = this.b;
                for (let y = 1; y < H - 1; y++) for (let x = 1, i = y * W + 1; x < W - 1; x++, i++)
                    b[i] = (2 * a[i] - b[i] + 0.5 * (a[i - 1] + a[i + 1] + a[i - W] + a[i + W] - 4 * a[i])) * 0.984;
                this.a = b; this.b = a;
            }
            // Crests are drawn along the ring with - / | \ (across the slope), troughs as faint dots.
            const a = this.a;
            for (let y = 0; y < rows; y++) {
                const r = clamp(Math.round((y + 0.5) * aspect - 0.5), 1, H - 2) * W;
                for (let x = 1; x < cols - 1; x++) {
                    const i = r + x, h = a[i];
                    if (h < -0.15) { put(x, y, 46, 2 - h * 6); continue; }
                    if (h < 0.14) continue;
                    const gx = a[i + 1] - a[i - 1], gy = a[i + W] - a[i - W];
                    const c = Math.abs(gx) > 2 * Math.abs(gy) ? 124 : Math.abs(gy) > 2 * Math.abs(gx) ? 45 : gx * gy > 0 ? 47 : 92;
                    put(x, y, h > 0.8 ? 35 : c, 4 + h * 14);
                }
            }
            this.splashes = this.splashes.filter((s) => (s.t += dt) < 260);
            for (const s of this.splashes) put(s.x, s.y, s.t < 110 ? 42 : 111, 15 - s.t / 30);
        },
    },
};
const MODE_KEYS = Object.keys(modes);

// ---- settings ----
const STORE = 'ascii-motion-viz';
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } })();
const set = { mode: MODE_KEYS.includes(saved.mode) ? saved.mode : 'bars', palette: saved.palette in PALETTES ? saved.palette : '', size: ['10', '14', '20'].includes(saved.size) ? saved.size : '14', crt: !!saved.crt, auto: !!saved.auto };
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(set)); } catch {} };
modeSel.value = set.mode; palSel.value = set.palette; sizeSel.value = set.size;
let autoAt = 0, autoBeats = 0;
function setMode(m) {
    set.mode = m; modeSel.value = m; save();
    modes[m].reset();
    autoAt = performance.now(); autoBeats = A.beats;
    lastSay = 0;
}
function step(k) { setMode(MODE_KEYS[(MODE_KEYS.indexOf(set.mode) + k + MODE_KEYS.length) % MODE_KEYS.length]); }
const palette = () => PALETTES[set.palette || modes[set.mode].palette];

// ---- status ----
let lastSay = 0, sayHold = 0;
function say(msg, kind = '') { statusEl.textContent = msg; statusEl.dataset.kind = kind; sayHold = performance.now() + (kind === 'error' ? 6000 : 2500); }
const clock = (t) => (isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : '-:--');
function status(now) {
    if (now < sayHold || now - lastSay < 250) return;
    lastSay = now;
    if (!src) { statusEl.textContent = 'ask for a song above: it plays whole in its own tab, which you share back here'; statusEl.dataset.kind = ''; return; }
    const t = src.player ? ` · ${clock(player.currentTime)} / ${clock(player.duration)}` : '';
    statusEl.textContent = `${set.mode}${set.auto ? ' (auto)' : ''} · ${src.name}${src.paused ? ' (paused)' : ''}${t} · 1–5 modes, space ${src.live ? 'stops' : src.paused ? 'plays' : 'pauses'}`;
    statusEl.dataset.kind = 'ok';
}
function sourceUI() {
    btnFile.classList.toggle('is-on', src?.kind === 'file');
    if (src?.kind !== 'song') for (const x of songList.querySelectorAll('.is-picked')) x.classList.remove('is-picked');
    btnMic.classList.toggle('is-on', src?.kind === 'mic');
    btnTab.classList.toggle('is-on', src?.kind === 'tab');
    btnAll.classList.toggle('is-on', src?.kind === 'all');
    btnPlay.disabled = !src;
    btnPlay.textContent = src?.live ? 'stop' : src?.paused ? 'play' : 'pause';
    lastSay = 0;
    wake();
}
function toggle() {
    if (!src) { if (pending?.go.isConnected) pending.go.click(); else songQ.focus(); return; }
    if (src.live) { stopSource(); return; }
    Promise.resolve(src.toggle()).finally(sourceUI);
}

// ---- size and drawing ----
function layout() {
    const top = cv.getBoundingClientRect().top + scrollY, foot = $('viz-foot').offsetHeight;
    cv.style.height = `${Math.max(260, innerHeight - top - foot - 14)}px`;
}
function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (!W || !H) return;
    cv.width = W; cv.height = H;
    const px = +set.size * dpr, g = cv.getContext('2d');
    view.dpr = dpr; view.font = `${px}px ${FAMILY}`;
    g.font = view.font;
    view.cellW = g.measureText('M').width || px * 0.6; view.cellH = px * 1.2;
    view.cols = Math.max(8, Math.floor(W / view.cellW)); view.rows = Math.max(6, Math.floor(H / view.cellH));
    view.ox = (W - view.cols * view.cellW) / 2; view.oy = (H - view.rows * view.cellH) / 2;
    view.aspect = view.cellH / view.cellW;
    const n = view.cols * view.rows;
    ch = new Uint32Array(n); lv = new Uint8Array(n);
    specs.clear();
    for (const m of Object.values(modes)) m.reset();
    crt = null;
    wake();
}
function render(now) {
    const g = cv.getContext('2d'), pal = palette(), { cols, cellW, cellH, ox, oy } = view;
    g.fillStyle = BG; g.fillRect(0, 0, cv.width, cv.height);
    g.font = view.font; g.textBaseline = 'middle'; g.textAlign = 'center';
    // One pass per brightness, so the fill colour changes at most 15 times a frame.
    for (let l = 1; l < 16; l++) {
        g.fillStyle = pal[l];
        for (let i = 0; i < lv.length; i++) {
            if (lv[i] !== l) continue;
            const x = i % cols, y = (i - x) / cols;
            g.fillText(String.fromCodePoint(ch[i]), ox + (x + 0.5) * cellW, oy + (y + 0.5) * cellH);
        }
    }
    if (set.crt) drawCrt(g, now);
}
const IDLE = ['music -> ascii', '', 'song>   ask for any song above', 'then    share its tab to see it', 'all     or listen to this computer', 'drop    a song of your own here', '1 - 5   change mode'];
// A live source (all sound, a tab, the mic) that has been quiet for a while: the drawing waits for sound to come back.
let quietSince = 0;
function quiet(now) {
    if (!src?.live || A.level > 0.015) { quietSince = 0; return false; }
    if (!quietSince) quietSince = now;
    return now - quietSince > 1800;
}
function idleCard(now, lines = IDLE) {
    const { cols, rows } = view;
    const w = Math.max(...lines.map((s) => s.length)) + 4, x0 = Math.floor((cols - w) / 2), y0 = Math.floor((rows - lines.length - 2) / 2);
    if (w > cols || lines.length + 2 > rows) return;
    for (let y = y0; y < y0 + lines.length + 2; y++) for (let x = x0; x < x0 + w; x++) { const i = y * cols + x; ch[i] = 0; lv[i] = 0; }
    text(x0, y0, `+${'-'.repeat(w - 2)}+`, 5); text(x0, y0 + lines.length + 1, `+${'-'.repeat(w - 2)}+`, 5);
    lines.forEach((s, k) => { text(x0, y0 + 1 + k, '|', 5); text(x0 + w - 1, y0 + 1 + k, '|', 5); text(x0 + 2, y0 + 1 + k, s, k === 0 ? 15 : 10); });
    if (Math.floor(now / 530) % 2) put(x0 + 2 + lines[0].length + 1, y0 + 1, 9608, 15);
}

// ---- crt screen: glow, scanlines, a vignette, and (unless motion is reduced) a rolling band and flicker ----
let crt = null;
function crtParts() {
    const W = cv.width, H = cv.height;
    if (crt) return crt;
    const glow = document.createElement('canvas');
    glow.width = Math.max(1, Math.round(W / 4)); glow.height = Math.max(1, Math.round(H / 4));
    const line = document.createElement('canvas'), lh = Math.max(3, Math.round(3 * view.dpr)), dark = Math.max(1, Math.round(view.dpr));
    line.width = 1; line.height = lh;
    const lg = line.getContext('2d');
    lg.fillStyle = 'rgba(0,0,0,.32)'; lg.fillRect(0, lh - dark, 1, dark);
    const g = cv.getContext('2d');
    const vign = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    vign.addColorStop(0, 'rgba(0,0,0,0)'); vign.addColorStop(1, 'rgba(0,0,0,.6)');
    return (crt = { glow, gctx: glow.getContext('2d'), scan: g.createPattern(line, 'repeat'), vign });
}
function drawCrt(g, now) {
    const { glow, gctx, scan, vign } = crtParts(), W = cv.width, H = cv.height;
    gctx.clearRect(0, 0, glow.width, glow.height);
    gctx.drawImage(cv, 0, 0, glow.width, glow.height);
    g.save();
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.35 + 0.25 * A.kick;
    g.imageSmoothingEnabled = true;
    g.drawImage(glow, 0, 0, W, H);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    if (!reduced.matches) {
        const y = ((now / 7000) % 1) * (H * 1.3) - H * 0.15, bh = H * 0.15;
        const band = g.createLinearGradient(0, y, 0, y + bh);
        band.addColorStop(0, 'rgba(255,255,255,0)'); band.addColorStop(0.5, 'rgba(255,255,255,.05)'); band.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = band; g.fillRect(0, y, W, bh);
        g.fillStyle = `rgba(255,255,255,${(rnd() * 0.025).toFixed(3)})`;
        g.fillRect(0, 0, W, H);
    }
    g.fillStyle = scan; g.fillRect(0, 0, W, H);
    g.fillStyle = vign; g.fillRect(0, 0, W, H);
    g.restore();
}

// ---- the loop: full speed while there's sound, a slow tick while idle, asleep when out of sight ----
let raf = 0, last = 0, lastDraw = 0, onScreen = true;
function frame(now) {
    raf = 0;
    const dt = Math.min(64, now - (last || now));
    last = now;
    if (src || now - lastDraw > 90) {
        lastDraw = now;
        analyse(now, dt || 16);
        if (set.auto && src && !src.paused && (A.beats - autoBeats >= 32 || now - autoAt > 24000)) step(1);
        ch.fill(0); lv.fill(0);
        modes[set.mode].draw(now, dt || 16);
        if (!src) idleCard(now);
        else if (src.live && ac?.state === 'suspended') idleCard(now, ['listening to this computer', '', 'click anywhere to start drawing']);
        else if (quiet(now)) idleCard(now, [src.kind === 'all' ? 'listening to this computer' : `listening to ${src.kind === 'mic' ? 'the microphone' : 'the tab'}`, '', 'play anything and it shows up here']);
        render(now);
        status(now);
    }
    if (onScreen && !document.hidden) raf = requestAnimationFrame(frame);
}
function wake() { if (!raf && onScreen && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } }

// ---- wiring ----
btnMic.addEventListener('click', () => (src?.kind === 'mic' ? stopSource() : startMic()));
btnTab.addEventListener('click', () => (src?.kind === 'tab' ? stopSource() : startTab(pending?.label)));
btnTab.hidden = btnAll.hidden = !navigator.mediaDevices?.getDisplayMedia || matchMedia('(pointer: coarse)').matches;
btnAll.addEventListener('click', () => { if (src?.kind === 'all') { remember(false); stopSource(); } else startAll(); });
btnFile.addEventListener('click', () => fileIn.click());
fileIn.addEventListener('change', () => { startFile(fileIn.files[0]); fileIn.value = ''; });
btnPlay.addEventListener('click', toggle);
btnAuto.addEventListener('click', () => { set.auto = !set.auto; save(); btnAuto.classList.toggle('is-on', set.auto); autoAt = performance.now(); autoBeats = A.beats; lastSay = 0; });
btnCrt.addEventListener('click', () => { set.crt = !set.crt; save(); btnCrt.classList.toggle('is-on', set.crt); cv.classList.toggle('is-crt', set.crt); });
btnFull.addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : cv.requestFullscreen?.()));
modeSel.addEventListener('change', () => setMode(modeSel.value));
palSel.addEventListener('change', () => { set.palette = palSel.value; save(); });
sizeSel.addEventListener('change', () => { set.size = sizeSel.value; save(); resize(); });
btnAuto.classList.toggle('is-on', set.auto);
btnCrt.classList.toggle('is-on', set.crt); cv.classList.toggle('is-crt', set.crt);

document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k >= '1' && k <= String(MODE_KEYS.length)) setMode(MODE_KEYS[+k - 1]);
    else if (k === 'arrowright') step(1);
    else if (k === 'arrowleft') step(-1);
    else if (k === ' ') { if (e.target.tagName === 'BUTTON') return; toggle(); }
    else if (k === 'a') btnAuto.click();
    else if (k === 'c') btnCrt.click();
    else if (k === 'f') btnFull.click();
    else return;
    e.preventDefault();
});

// Drop a song anywhere on the page.
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; cv.classList.add('is-drop'); e.preventDefault(); } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; cv.classList.remove('is-drop'); } });
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => {
    dragDepth = 0; cv.classList.remove('is-drop');
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    startFile(f);
});

new ResizeObserver(resize).observe(cv);
addEventListener('resize', layout);
new IntersectionObserver(([en]) => { onScreen = en.isIntersecting; if (onScreen) wake(); }).observe(cv);
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
layout();
resize();
