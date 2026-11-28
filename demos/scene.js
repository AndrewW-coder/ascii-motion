// Scenes as data (lib/scene.js): a gallery demo made from a JSON scene file instead of code.
// The code panel shows the scene itself, since that's all there is to it.
import { loadScene, formatScene, collectIncludes } from '../lib/scene.js';

export function sceneDemo(spec, { id = spec.name, title = spec.name, blurb = '', includes = {} } = {}) {
  return {
    id, title, blurb,
    code: formatScene(spec),
    build(size) {
      const scene = loadScene(spec, size, { includes });
      return { timeline: scene.timeline, ramp: scene.ramp, scene, draw: (s) => scene.draw(s) };
    },
  };
}

/** Load a scene file next to this module: fetch in a browser, the filesystem in Node (the CLI). */
export async function loadSceneFile(rel) {
  const url = new URL(rel, import.meta.url);
  if (typeof window !== 'undefined') return fetch(url).then((r) => r.json());
  const { readFile } = await import('node:fs/promises');
  return JSON.parse(await readFile(url, 'utf8'));
}

/** Every scene a scene file's clips include, from the same folder. */
export const loadIncludes = (spec) => collectIncludes(spec, (name) => loadSceneFile(`../scenes/${name}`));

const intro = await loadSceneFile('../scenes/intro.json');

export default sceneDemo(intro, {
  id: 'scene',
  title: 'Scene from JSON',
  blurb: 'This whole piece is one JSON file (scenes/intro.json): no code. It has eight nodes (a path, a comet that follows it, a morphing shape, big text, a scrambled subtitle, a particle burst and two rectangles) and a timeline written as a list of entries. Sizes like "50%" scale with the stage. Each node draws into its own layer. The title uses blend "difference" so it cuts out of the blob, and it is revealed through a hidden rectangle used as a mask. At the end an "erase" rectangle wipes everything away.',
});
