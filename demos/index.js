// The demo registry. To add a demo, write demos/<name>.js exporting
//   { id, title, blurb, code, build({ cols, rows, aspect }) -> { timeline, draw(surface, timeline), ramp?, onClick? } }
// and add it to this list. The stage handles playback, scrubbing, labels and resizing.
import gridStagger from './grid-stagger.js';
import easings from './easings.js';
import timelineLetters from './timeline-letters.js';
import scramble from './scramble.js';
import splitTextDemo from './split-text.js';
import drawPath from './draw-path.js';
import morph from './morph.js';
import draggable from './draggable.js';
import scene from './scene.js'; // made from scenes/intro.json
import sand from './sand.js'; // pour it yourself
import cloth from './cloth.js'; // grab it
import flock from './sims.js'; // scenes/flock.json
import solid from './solid.js'; // 3D: spin it, morph it

export default [gridStagger, easings, timelineLetters, splitTextDemo, scramble, drawPath, morph, draggable, scene, sand, cloth, flock, solid];
