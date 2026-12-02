# ascii/motion

**Live:** https://andreww-coder.github.io/ascii-motion/

Recreating anime.js-style animation in plain text. It has three parts:

- **A small tween engine** that copies the anime.js v4 API: `animate`, `createTimeline`, `.add(targets, params, position)`, `.label`, `.set`, `stagger`, named eases, `spring`, `steps` and `cubicBezier`.
- **Engine features from anime.js**: `splitText`, `scrambleText`, `createDrawable`, `createMotionPath`, `morphTo` (as `createShape`), `createAnimatable` and `createDraggable`. They all work on plain objects, so their output goes straight into a timeline.
- **A character surface** that turns ink density into ASCII.
- **A gallery** where every demo can be scrubbed.

## Run

From this folder:

```powershell
python serve.py
```

`serve.py` is a static server that sends `Cache-Control: no-store`, so edited modules are always reloaded (`python -m http.server` lets the browser keep stale copies). Then open <http://localhost:8000/>. Each demo has its own link, for example `#grid-stagger`.

Keys:
- `space` plays and pauses.
- `←` `→` step 50 ms, or 500 ms with Shift.
- `r` restarts.
- `↑` `↓` switch demos.

Drag the scrubber to move through time. Labels from the timeline appear above it.

## Demos

| # | Demo | anime.js feature |
| --- | --- | --- |
| 01 | Grid stagger | `stagger(…, { grid, from })`, keyframes. The grid rests until clicked; every click starts its own overlapping ripple. |
| 02 | Easings | every built-in ease and `spring()`, with trails from `tl.sample()` |
| 03 | Timeline + split text | `createTimeline`, labels, `'<'` / `'<<+=n'` / `'-=n'` positions, bursting letters |
| 04 | Split text | `splitText`: chars, words and lines as groups, staggered by each |
| 05 | Scramble text | `scrambleText`, with reveal order from `stagger({ from })` |
| 06 | Line drawing + motion path | `createDrawable` (draw start and end), `createMotionPath`, stroke characters chosen by direction |
| 07 | Shape morph | `morphTo` via `createShape`: blended signed distance fields |
| 08 | Draggable + spring | `createDraggable` (throw velocity, snap, rubber-band container) and `createAnimatable` (a spring tail). Release springs start with the throw's velocity. |
| 09 | Scene from JSON | `loadScene`: the whole piece is `scenes/intro.json`. It uses layers, masks, the `difference` and `erase` blends, and % units. |
| 10 | Falling sand | interactive `sandModel`: click and hold to pour, six colours (grains keep theirs), letters as solid cells. Runs on real time. The scripted version is `scenes/sand.json`. |
| 11 | Cloth in the wind | interactive `clothModel`: grab any point and drag it (`state.hold`); it flings with the speed you let go at. The scripted version is `scenes/cloth.json`. |
| 12 | Flock and lure | a `flock` node: boids chasing a tweened point, scattering when `attract` goes negative (`scenes/flock.json`) |
| 13 | 3D solid | `lib/3d.js`: a lit point cloud with a z-buffer. Drag to spin and fling it (`createOrbit`), scroll to zoom, morph between torus, sphere, cube and knot, drag the light. Runs on real time. |

## Layout

```
lib/
  timeline.js  Timeline, animate, createTimeline: seekable tweens, positions, labels, loops, sample()
  ease.js      parseEase('outElastic(1, .3)'), spring, springState (closed-form, velocity-aware), steps, cubicBezier
  animatable.js createAnimatable: springs that retarget without losing velocity
  draggable.js createDraggable: grab / move / release in cells, velocity, snap, rubber-banding
  stagger.js   stagger(value | [a, b], { from, grid, axis, ease, reversed, start, modifier })
  surface.js   Surface: ink + glyph layers, splat (sub-cell), field (aspect-corrected), toString(ramp)
  text.js      splitText (chars / words / lines), scrambleText
  path.js      createPath, paths (circle, lissajous, polygon), createDrawable, createMotionPath, strokeChar
  shapes.js    sdf (circle, square, star, heart, ring, triangle), morph, shade, createShape
  scene.js     loadScene (scenes as JSON: nodes, % units, timeline entries), composite (blend modes, masks, colour),
               NODE_SCHEMA; a loaded scene also has entries (timing), bounds(id) and hitTest(x, y) for tools
  sim.js       createSimulation (fixed steps + checkpoints, so sims scrub), models: sand, ripple, cloth, flock
  scene-edit.js editing specs without a DOM: add / rename / delete / move nodes (keeping units), entries, History
  raster.js    rasterText, rasterWord (big split letters), drawLetter: canvas fonts in the browser, bitmap font elsewhere
  bitmap-font.js a 5x7 font (A-Z, 0-9, punctuation) so big text also works in Node and the terminal
  render.js    frameOf, toText, toANSI, toHTML, toSVG, toAnimatedSVG, record, parseColor
  gif.js       encodeGIF: GIF89a + LZW, no dependencies, works in Node too
  export.js    exportGIF, exportWebM, download (browser only: draws frames on a canvas)
  element.js   the <ascii-motion> web component (browser only)
  util.js      clamp, lerp, hash (deterministic noise), seededRandom
  3d.js        3D: SHAPES sampled on one (u, v) grid, blendShapes (morphing), renderPoints (perspective, z-buffer,
               lighting to ink), createOrbit (grab / drag / fling a rotation), rotation matrices
demos/         one file per demo, plus index.js (the registry); scene.js turns a scene file into a demo
scenes/        scene files (JSON)
app.js         the stage: clock, scrubber, labels, input, resizing, export
editor.html    the scene editor (editor.js, editor.css)
embed.html     <ascii-motion> examples
mirror.html    site to ascii: type a link, get the page redrawn in characters (mirror.js, mirror.css)
visualizer.html music to ascii: a requested song, a shared tab, a file or the mic drawn in five modes (visualizer.js, visualizer.css)
cli.mjs        play in a terminal, export to files
test/          node motion/test/engine.test.mjs
```

## Site to ascii

Open `mirror.html` (linked from the gallery header as *site → ascii*) and type a web address. The whole page is redrawn in characters on a canvas, and its own text is kept letter for letter.

- **Reading the page:** a static page can't read another site's HTML, so it fetches the rendered page through r.jina.ai.
- **Layout:** the page is laid out off-screen without its scripts, in the canvas's monospace font. The font size and line height are set so that each character of the page's text fills exactly one cell.
- **Drawing:**
  - The page's boxes, borders and pictures are painted without the text, then converted cell by cell into characters. Images, inline SVGs and CSS backgrounds are included.
  - Pictures are read from their own host, or through images.weserv.nl when the host refuses.
  - The page's own text, form fields and list bullets are then written into their cells.
  - Anything the site draws with scripts, such as canvases, gradients or icon fonts, is left out.
- **Moving around:** scroll with the wheel, the arrow keys or by dragging, which has a fling.
  - Rows are converted only as they come into view.
  - Clicking a link opens the next page, and in-page links scroll to their target.
- **Animation:** rows decode out of noise as they arrive, idle cells twinkle (never the text), and fast scrolling smears rows sideways. All of it is off under reduced motion.
- **Controls:**
  - *Size* sets the character size: fine, medium or coarse.
  - *Style* is true colour, mono, colour or fine.
    - True colour, the default, gives each cell its own background and ink colours. Its character is the printable one whose shape best matches the cell's 4 × 8 sub-pixels.
    - Fine uses a 70-step ramp.
  - *Life* (or L on the canvas) runs Conway's Game of Life on the characters on screen:
    - Every non-space cell is alive. A cell with 2 or 3 neighbours lives on. A space with exactly 3 comes alive as a copy of one of them, taking its character and colour.
    - A cell that dies leaves a `.` for a moment.
    - Space pauses or plays, the right arrow (or *step*) advances one generation, and Esc (or *x*) returns to the page.
    - Drag to draw `#` cells, or start on a living cell to erase.
    - Under reduced motion it starts paused.
  - *Effects* turns these on or off; the choice is remembered in the browser:
    - **Big headings** (on): `h1` and `h2` are spaced out so each letter gets 4 × 3 cells, and drawn in a 3 × 3 banner font built into `mirror.js`.
    - **Line-art borders** (on): borders become `-`, `|` and `+` (or `.` and `'` at rounded corners), thin rules become `-` or `=`, and short boxes with sides, such as buttons and fields, become `[ ]`. Inline borders, like underlines, stay painted.
    - **Ripple between pages** (on): the old page dissolves into noise from where you clicked, and the next one opens out of it. Presets ripple from the middle; in-page links just scroll.
    - **CRT screen** (off): a glow, scanlines, a vignette, and a slow rolling band with a little flicker. The glow is fainter on light pages.
    - Under reduced motion there's no ripple, and the CRT screen keeps only its still parts.
- **Fallback:** if the page can't be read at all, it falls back to a full-length screenshot from thum.io, then WordPress mShots, drawn the same way.

## Music to ascii

Open `visualizer.html` (linked from the gallery header as *music → ascii*). Sound is turned into characters on a full-window canvas.

- **Sound:** ask for a song, or pick one of the other sources. There is no built-in song and no preview clip: songs always play whole.
  - *File:* an audio file you pick, or drop anywhere on the page. It stays on your computer.
  - *Song request:* type an artist, a title or both in the `song>` box at the top.
    - The search goes to Apple's iTunes Search API, which allows requests from any page.
    - Up to five matches are offered, and repeats of the same song by the same artist are skipped.
    - Picking a match (click, or ↑ ↓ and Enter, or 1–5) opens it in a new tab on YouTube, Spotify, SoundCloud or Apple Music; the service is chosen next to the box and remembered.
      - You start the song there and come back. *Share that tab ▸* is focused, so Enter opens the browser's picker.
      - Choose the song's tab and tick *share tab audio*; the *tab* source below then draws the whole song under its name.
    - On phones and in browsers that can't share a tab's sound, the song still opens, and the page says it can only be drawn in Chrome or Edge on a computer.
    - With nothing playing, space shares the picked song's tab, or goes to the `song>` box.
  - *Tab:* whole songs from another tab, such as Spotify's web player, YouTube or SoundCloud.
    - It uses the browser's screen-sharing prompt: pick the tab and tick *share tab audio*.
    - The picture Chrome insists on is dropped at once, and the sound is only analysed, never replayed, so it isn't doubled.
    - It works in Chrome and Edge on a computer.
    - The button is hidden on phones and in browsers without `getDisplayMedia`.
  - *All sound:* everything the computer plays, from any app or tab (YouTube, Spotify's desktop app, a game).
    - **Automatic, with Stereo Mix.** Windows can record its own speakers through a device called *Stereo Mix*. Turn it on once: Settings → System → Sound → More sound settings → *Recording* → right-click → *Show disabled devices* → right-click *Stereo Mix* → *Enable*. If it isn't listed, a virtual cable such as VB-Cable does the same; on a Mac, BlackHole.
      - Press *all sound* and allow the microphone: the page needs that to see device names, then picks Stereo Mix (or a cable), never the real mic.
      - The browser remembers the permission and the page remembers the choice, so every later visit starts listening by itself. Play a YouTube video anywhere and it's drawn.
      - Browsers may hold sound back until the page has been clicked once; the screen then says *click anywhere to start drawing*.
      - Pressing *all sound* again turns it off and stops the automatic start.
    - **Without Stereo Mix** it falls back to the share prompt, opened on *entire screen*: pick the screen and turn on *also share system audio* (Chrome and Edge on Windows and ChromeOS). That one asks every visit.
  - When a live source (all sound, tab or mic) is quiet for about two seconds, a card says it's listening and waits; the drawing picks up again as soon as something plays.
  - *Mic:* the microphone, listened to only. It isn't sent to the speakers, recorded or uploaded.
- **Reading the sound:** a Web Audio `AnalyserNode` gives the spectrum and waveform each frame. From them the page works out:
  - a log-spaced spectrum, sized to whatever a mode needs;
  - bass, mid and treble levels;
  - loudness;
  - beats, counted when the bass jumps well above its recent average.
- **Modes:** keys 1–5, or ← →.
  1. **Bars:** a spectrum drawn with block characters `▁▂▃▄▅▆▇█`. Each bar has a falling peak `_`.
  2. **Radial:** the spectrum mirrored around a ring that swells on each beat, drawn with the `.:-=+*#%@` ramp.
  3. **Waterfall:** a scrolling spectrogram, with the newest line on top.
  4. **Tunnel:** a corridor of round rings, evenly spaced in depth, flowing toward you faster as the music gets louder. Each ring is drawn in one character that grows from `.` to `*` as it comes closer (`#` if it was born on a beat), and it is lit by the spectrum of the moment it was born (bass at the bottom, treble at the top), so the walls carry the last second or two of music past you. Dotted guide lines run down the corridor and turn slowly with the treble, and the far end glows with the bass.
  5. **Ripples:** a pond. Every beat drops a stone somewhere (bigger with more bass), the mids and treble patter smaller drops, and the rings spread, cross, bounce off the banks and fade by the wave equation. It runs on square cells so the rings stay round; crests are drawn along the ring with `- / | \`, troughs as faint dots, and each drop splashes `*` then `o`.
- **Controls:**
  - *Auto* changes mode every 32 beats.
  - *Colours* chooses each mode's own palette, or amber, fire, ice, phosphor or mono.
  - *Size* is fine, medium or coarse.
  - *CRT* uses the same screen as site → ascii, and its glow pulses on the beat.
  - ⤢ goes full screen.
  - Space pauses, and A, C and F toggle auto, CRT and full screen.
  - Settings are remembered in the browser.
- **Reduced motion:** the radial mode stops turning, the tunnel slows down and its guide lines stop turning, the ripples get fewer drops, and the CRT keeps only its still parts.

## Scene editor

Open `editor.html` (also linked from the gallery header). It edits a scene file visually; everything it does is a change to the JSON.

- **Stage:**
  - Click something to select it, and drag it to move it.
  - Positions keep the units they were written in: `"50%"` stays a percentage, cells stay cells.
  - Arrows nudge the selection by a cell; Shift nudges by 5.
- **Nodes** (left):
  - The list runs top to bottom in draw order: the top one draws on top.
  - Each node can be hidden, moved up or down, or deleted. `+ node` adds one of each type from a template.
  - The inspector lists every property. A `~` marks properties the timeline animates; for those, the value you edit is where they start.
  - Renaming a node updates the timeline, masks and followers.
  - Deleting a node removes its timeline entries. A follower riding a deleted path keeps a copy of that path.
- **Timeline** (bottom):
  - One row per entry, with bars at the times each entry actually lands, including `"<"`, labels and staggers.
  - Rows for the selected node are highlighted.
  - Click a row to edit its `at`, `duration`, `ease` and `delay`, or its raw JSON. Click or drag the ruler to scrub.
- **JSON** (right): the whole scene. Edits apply as soon as they parse and load; otherwise the panel shows why.
- **Files:**
  - Undo and redo cover every edit; one drag or one field being typed in counts as one step.
  - Work autosaves to `localStorage`.
  - **save** downloads the `.json`, **open** loads one, **copy embed** copies an `<ascii-motion>` tag with the scene inline, and **export** writes a GIF, WebM, SVG or text file.
- **Errors:** a bad edit never loses work. The stage keeps the last version that loaded and shows the error until you fix it or undo.

## Renderers and export

A drawn surface becomes a **frame**: `frameOf(surface, ramp)` gives `{ cols, rows, lines }`, where each line is a list of `{ text, color }` runs. Every renderer takes a frame or a surface.

| Output | How |
|---|---|
| Plain text | `toText(frame)` |
| Terminal | `toANSI(frame, { color: 'truecolor' \| '256' \| false })` |
| HTML | `toHTML(frame)`: escaped text with `<span style="color">` runs. The gallery uses it when a demo has colour. |
| SVG | `toSVG(frame)` for one frame. `toAnimatedSVG(frames, { fps })` makes a self-playing SVG (CSS keyframes, identical frames merged). |
| GIF | `exportGIF(frames, { fps })` in the browser, or `encodeGIF({ width, height, palette, frames })` anywhere |
| WebM | `exportWebM(frames, { fps })`, recorded in real time through `MediaRecorder` |

`record(demo, surface, { fps, duration, start })` seeks the timeline and returns the frames. The gallery's **Export** button (GIF, WebM, SVG, text) uses it.

### Terminal and CLI

```powershell
node motion/cli.mjs list
node motion/cli.mjs play scene
node motion/cli.mjs play motion/scenes/intro.json --color 256 --speed 0.5
node motion/cli.mjs export morph morph.svg --cols 80 --rows 30 --fps 15
node motion/cli.mjs export scene intro.txt --at 6000
node motion/cli.mjs loader pour --run "npm test"
node motion/cli.mjs loader bar --progress --seconds 3
```

- `play` fills the terminal. Keys: `space` pauses, `r` restarts, `q` or `Esc` quits.
- `export` writes `.svg` (animated), `.txt` (frames separated by form feeds), `.ans` (ANSI) or `.html`, chosen by the file extension. `--at ms` writes a single frame instead.
- Big text uses the bitmap font in Node, since there is no canvas.
- `loader` draws a small scene in place while a command runs (`--run`), with the command's latest output line as its label. When the command fails, its output is printed and its exit code passed on. Without `--run` it plays a pretend task; `--progress` makes the scene fill instead of loop. Presets: `dots`, `bar`, `comet`, `pour` (sand), or any scene `.json`.
- From code: `createLoader(name | spec, { label })` in `lib/loader.js` returns `progress(p)`, `label(text)`, `done(text)` and `fail(text)`. Frames redraw in place and are cut to the terminal width, so they never wrap. The cursor is hidden while it runs and restored on exit and Ctrl-C. When output isn't a terminal, only the final line is written.

### Colour

A node's `color` is a CSS colour (`"#f2b84b"`, `"rgb(…)"`, `"hsl(…)"`), or `{ "hue": 195, "sat": 70, "light": 62 }`. With the object form, `hue`, `sat` and `light` are animatable like any other number:

```json
{"target": "blob", "hue": 350, "duration": 900, "at": "heart"}
```

Compositing tints the cells where a layer is the one you see. Erased cells lose their colour.

### `<ascii-motion>`

```html
<script type="module" src="motion/lib/element.js"></script>
<ascii-motion src="motion/scenes/intro.json" style="height: 400px"></ascii-motion>
```

Or put the scene inline in a `<script type="application/json">` child.

- It fills its box with as many cells as fit, pauses while off screen and toggles on click. When the reader prefers reduced motion it shows a still frame (set it with `poster="ms"`).
- Attributes: `src`, `cols`, `rows`, `paused`, `speed`, `poster`, `drive`, `scroll-target`.
- Methods: `play()`, `pause()`, `seek(ms)`, `load(spec)`, `set(inputs)`. The `inputs` property holds the scene's live inputs (see Inputs and bindings).
- `drive="scroll"` makes the page's scroll position the playhead. Progress runs from 0, when the top of the scroll target (`scroll-target="#id"`, default the parent) reaches the top of the viewport, to 1, when its bottom reaches the bottom. Put the element in a tall section with `position: sticky; top: 0`. Clicking doesn't toggle it and the clock doesn't run.
- See `embed.html`.

## Scenes (JSON)

A scene is data: a list of nodes and a timeline written as entries. `loadScene(spec, { cols, rows, aspect })` returns `{ timeline, nodes, byId, ramp, draw(surface) }`. In the gallery, `sceneDemo(spec, meta)` from `demos/scene.js` turns a scene file into a demo.

```json
{
  "name": "hello", "ramp": " .:-=+*#%@", "loop": true,
  "nodes": [
    {"id": "wipe", "type": "rect", "x": 0, "y": 0, "w": 0, "h": "100%", "visible": false},
    {"id": "blob", "type": "shape", "shapes": ["circle", "star"], "x": "50%", "y": "50%", "size": "25%"},
    {"id": "title", "type": "text", "text": "hello", "x": "50%", "y": "50%", "align": "center", "mask": "wipe", "blend": "difference"}
  ],
  "timeline": [
    {"target": "wipe", "w": "100%", "duration": 800, "ease": "inOutExpo"},
    {"label": "pop", "at": "+=200"},
    {"target": "title.chars", "y": [-3, 0], "delay": {"stagger": 40, "from": "center"}, "at": "pop"},
    {"target": "blob", "morph": 1, "ease": "spring(.5, 800)", "at": "pop"},
    {"wait": 600}
  ]
}
```

- **Nodes** (`type`): each node's animatable numbers can be set in the spec and tweened by the timeline. Parts are groups you can target as `id.part`.

  | Type | Animatable | Parts |
  |---|---|---|
  | `text` | x, y, opacity, reveal (with `scramble`) | chars, words, lines |
  | `bigtext` | x, y (centre), opacity, ink. Uses the bitmap font outside the browser. | letters |
  | `shape` | x, y, size, rotate, scale, morph | |
  | `path` | start, end (draw on and off) | |
  | `follower` | progress (rides a path node, with a trail) | |
  | `particles` | x, y, progress, speed, spread, angle, gravity | |
  | `rect` | x, y, w, h, ink (sub-cell edges) | |
- **Units:**
  - A number is cells.
  - `"50%"` is a share of the stage: columns for x, w, rx; rows for y, h; the short side for size, r, ry.
  - `"60%w"`, `"60%h"` and `"60%s"` pick the side explicitly.
  - `"+=10%"` stays relative.
- **Layers:**
  - Every node draws into its own layer. Layers are composited in order, with `opacity`, `blend` and `mask`.
  - `mask` is another node's id; that node's coverage limits this node. Masks are usually `"visible": false`. Add `maskInvert` to invert.
  - Blend modes:
    - `normal`
    - `add`
    - `subtract`
    - `erase`: cuts a hole through everything below.
    - `replace`
    - `difference`: overlapping ink cancels, so big letters cut out of a shape.
- **Timeline entries:**
  - `{label, at}`
  - `{wait: ms}`
  - `{target, at, set?, ...params}`
  - `target` can be `"id"`, `"id.part"` or a list of them.
  - Params work as in `timeline.add`, plus two data forms of functions: `{"stagger": 50, "from": "center"}` and `{"random": [-5, 5], "seed": 2}`.
  - Ease strings also accept `"spring(bounce, duration)"` and `"cubicBezier(a, b, c, d)"`.
- **Colour:** `color` on any node (see Colour below).
- **Simulations:** the `sand`, `ripple`, `cloth` and `flock` node types (see Simulations below).
- **Clips:** `{"type": "clip", "scene": "sand.json", "start": 4000, "speed": 1, "duration": 10500}` plays another scene inside this one.
  - At parent time `start + x` the clip shows its scene at `x * speed`.
  - Outside `[start, start + duration / speed]` it draws nothing, unless `hold` is set, which keeps the first or last frame.
  - `x`, `y` shift it, and `opacity` and `blend` work as for any layer, so crossfades are opacity tweens.
  - `scene` is an inline spec or a file name. Files are loaded up front with `collectIncludes(spec, fetchJSON)` and passed to `loadScene(spec, size, { includes })`. The editor, the gallery, `<ascii-motion>` and the CLI all do this, resolving names relative to the scene file.
  - A scene that includes itself, directly or not, is an error. So is a looping scene clipped without a `duration`.
  - Clips lengthen their parent's timeline.
- **Inputs and bindings:** `"inputs": {"bass": 0}` declares numbers from outside the timeline. A node's `"bind": {"scale": {"input": "bass", "range": [0.8, 2], "mode": "mul"}}` maps an input from 0..1 onto `range` (units allowed) at draw time.
  - `mode` is `set` (the default: replaces the value), `add` or `mul`, so a binding can ride on top of a tween.
  - Values go back to the tweened ones after each draw, so bindings never leak into the timeline.
  - Set inputs on `scene.inputs`, or `el.inputs` / `el.set({...})` on `<ascii-motion>`.
  - Sim nodes can only bind `opacity`, because their parameters are sampled per step from the timeline to stay scrubbable.
- **Errors:** they name the node or timeline entry, and list the valid choices.

## Simulations

Simulations carry state from frame to frame, which would normally break scrubbing. Here a simulation's state at time t is defined as its seeded start plus exactly `floor(t / dt)` fixed steps (`lib/sim.js`):

- **Forwards** it just keeps stepping. **Backwards** it restores the nearest checkpoint at or before t (taken every 30 steps, thinned when there are too many) and steps forward from there. Either way the frame is identical.
- **Randomness** comes from `hash(step, index, seed)`, never `Math.random`.
- **Parameters are tweenable.** A sim node's numbers (`x`, `y`, `rate`, `wind`, `attract`, …) can be tweened like any other node. Each step reads them with `timeline.sample(node, prop, stepTime)` at its own time, so a tween at 3 s changes nothing before 3 s however you scrub.
- **Sim time** is the timeline's time within the current loop, minus the node's `start`. A looping scene restarts its sims.

| Type | Model | Animatable | Config |
| --- | --- | --- | --- |
| `sand` | falling-sand automaton, 2 × 2 grains per cell | `x`, `y` (emitter), `spread`, `rate` (grains/s), `drain` (≥ 0.5 opens the floor) | |
| `ripple` | 2D wave equation; vertical neighbours weighted by 1 / aspect² so rings stay round | `x`, `y`, `amplitude`, `frequency` (oscillator), `rain`, `strength`, `damping`, `gain` | `drops: [{at, x, y, strength}]` (`at` counts from the node's `start`) |
| `cloth` | Verlet points with distance links, 6 passes per step | `x`, `y`, `w`, `h` (the pinned edge follows these), `gravity`, `wind`, `gust` | `grid: [nx, ny]`, `pin` (`top`, `corners`, `left`, `none`), `style` (`lines`, `ink`) |
| `flock` | boids: alignment, cohesion, separation, plus a pull to (`x`, `y`) | `x`, `y`, `attract` (negative scatters), `speed` | `count` |

Config for every sim node:
- `start`: the time it starts at.
- `duration`: how long it keeps the timeline running. The default is 8000, so a scene with only a sim still plays.
- `seed`.
- `collide`: a list of node ids that block it. They are drawn once at `collideAt` (default `start`) and turned into solid cells. Sand piles on them; ripples reflect off them. A sim can't collide with another sim.

Use `createSimulation({ init, step, dt })` directly for your own models.

The models also run on their own, outside a scene, which is how the interactive gallery demos use them:
- **Sand**: set `state.paint` (1..255) before stepping, and grains poured from then on keep that colour index. Pass `palette` (CSS colours) to `sandModel` and each cell draws in its grains' main colour.
- **Cloth**: set `state.hold` to a point index and `state.hx`, `state.hy` (y times aspect) to hold that point like a pin. Set `hold` back to -1 to let go, and the point keeps the velocity it was moved with.

## 3D

`lib/3d.js` draws 3D shapes as clouds of points with normals.
- **Shapes**: `SHAPES` has torus, sphere, cube and knot. `sampleShapes(names, nu, nv)` samples them on one grid: u runs along a closed centre curve and v around a tube on it. So point k of the torus matches point k of the cube, and `blendShapes(shapes, weights)` morphs by mixing positions and normals. The sphere is a torus whose centre circle has shrunk to nothing, which is why those two morph cleanly.
- **Rendering**: `renderPoints(surface, cloud, { rot, scale, distance, light })` rotates and projects the points with perspective, keeps the nearest one per cell (a z-buffer), and turns its lighting (ambient, diffuse, Blinn highlight) into ink. It returns the per-cell depth and lighting, so a demo can tint cells by them.
- **Interaction**: `createOrbit({ aspect })` is a rotation you can hold. `grab`, `move` and `release` take pointer positions in cells. While held, the front of the object follows the pointer. Let go and it keeps spinning, slowing back to an idle spin. `tick(dt)` returns the matrix.

The gallery passes the mouse wheel to a demo's `onWheel(deltaY, x, y)`.

## Projects

Things built on the engine, in `projects/`. Each one needed something the engine didn't have:

| Project | What it is | What it needed |
| --- | --- | --- |
| **pulse** (`projects/audio.html`) | A loop synthesised in the page with Web Audio, measured with an analyser; the scene's shape, ring and eight bars follow the bands. | **Inputs and bindings**: numbers that come from outside the timeline. Before this, the only way to drive a scene was time. |
| **scroll story** (`projects/scroll.html`, `scenes/story.json`) | A title card, then sand, water, cloth and birds crossfading into each other, scrubbed by scrolling, with chapter notes placed at its labels. | **Clips**: scenes inside scenes, with their own clock, included by file name. **`drive="scroll"`** on `<ascii-motion>`. The simulations scrub backwards exactly, which is what made this one cheap. |
| **terminal loaders** (`cli.mjs loader`) | Spinners and progress bars that are scenes, drawn in place under the cursor. | **`lib/loader.js`**: drawing in place, width clipping, cursor restore, and a non-terminal fallback. |

## Ideas the engine is built around

- **Everything is a function of time.** `seek(t)` recomputes every property from the stored tweens. That makes scrubbing, `alternate`, `reversed` and loops come for free. Randomness comes from `hash(index, timeBucket)` rather than `Math.random`, so noise replays identically when you scrub backwards.
- **Cells are about twice as tall as they are wide.** `surface.aspect` is measured from the font. `surface.field((u, v) => …)` hands you coordinates corrected for it, so circles come out round.
- **Movement between cells.** `surface.splat(x, y, ink)` spreads ink over the four nearest cells. A slow ease tail then fades from one character into the next instead of jumping a whole cell.

## Adding a demo

Create `demos/my-demo.js`:

```js
import { createTimeline, stagger } from '../lib/index.js';

export default {
  id: 'my-demo',
  title: 'My demo',
  blurb: 'What it shows.',
  code: `animate(...)  // the anime.js equivalent, shown in the side panel`,
  build({ cols, rows, aspect }) {
    const dots = Array.from({ length: 20 }, (_, i) => ({ x: 4 + i * 3, y: rows / 2 }));
    const timeline = createTimeline({ loop: true, alternate: true })
      .add(dots, { y: [rows / 2, 3], ease: 'outBounce', delay: stagger(60) });
    return {
      timeline,
      draw(surface) { for (const d of dots) surface.splat(d.x, d.y, 1); },
      // optional: ramp: ' .:-=+*#%@', onClick(cellX, cellY) { return true /* rebuild */ },
      // interactive: tick(dt), onPointerDown(x, y, t) { return true /* capture */ }, onPointerMove, onPointerUp,
      //              onKey(key) { return true /* handled */ }, onWheel(dy) { return true }, cursor
    };
  },
};
```

Then add it to `demos/index.js`. The stage takes care of playback, scrubbing, labels and resizing.

### Ideas for next demos

- `onScroll`-linked timelines.
- `layout` transitions (a list reordering itself).
- Text along a path.
- A typewriter with a blinking cursor.
- Particle text: letters made of dots that `stagger` in from random positions.
- Matrix rain driven by `stagger({ from: 'random' })`.
- A wave of `steps()` easing for a retro "frame-by-frame" feel.

## Differences from anime.js

- Targets are plain JavaScript objects, not DOM elements.
- `createDraggable` takes pointer positions in cells from the stage instead of listening to the DOM. Its release spring and `createAnimatable` run on real time, so pausing freezes them but the scrubber doesn't rewind them.
- Values are numbers only.
- `createDrawable` animates two numbers, `start` and `end`, rather than a `draw: '0 1'` string. `morphTo` is `createShape({ shapes })` with a numeric `morph` property that can run through several shapes in a row.
- Composition is "last tween to start wins": an overlapping tween on the same property takes over from where the previous one would end.
