// A simulation (lib/sim.js) as a scene node, from a JSON scene file. The sand and cloth demos are
// interactive (demos/sand.js, demos/cloth.js); their scripted scene versions, and the ripple one,
// are in scenes/ and open in the editor.
import { sceneDemo, loadSceneFile } from './scene.js';

const flock = await loadSceneFile('../scenes/flock.json');

export default sceneDemo(flock, {
  id: 'flock', title: 'Flock and lure',
  blurb: 'A flock of boids (scenes/flock.json) chases a star. One tween with "target": ["lure", "birds"] moves the star and the flock\'s point of attraction together. Halfway through, "attract" flips negative and the flock scatters. It is stepped at a fixed rate from a seeded start, with checkpoints, so it scrubs both ways and every frame comes out the same each time.',
});
