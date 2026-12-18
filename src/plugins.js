import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Load project detectors listed in the config:  { "plugins": ["./tools/catchup-storybook.js"] }
 * A plugin is an ES module whose default export is a detector ({ id, detect(ctx) }),
 * or an object with a `detectors` array.
 */
export async function loadPlugins(root, config = {}) {
  const list = Array.isArray(config.plugins) ? config.plugins : [];
  const detectors = [];
  const errors = [];
  for (const spec of list) {
    try {
      const target = spec.startsWith('.') || path.isAbsolute(spec) ? pathToFileURL(path.resolve(root, spec)).href : spec;
      const mod = await import(target);
      const exported = mod.default || mod;
      const found = Array.isArray(exported.detectors) ? exported.detectors : Array.isArray(exported) ? exported : [exported];
      for (const d of found) {
        if (!d || typeof d.detect !== 'function') throw new Error('does not export a detector (an object with a detect(ctx) function)');
        detectors.push({ id: d.id || path.basename(spec).replace(/\.\w+$/, ''), detect: d.detect });
      }
    } catch (err) {
      errors.push({ plugin: spec, message: err.message });
    }
  }
  return { detectors, errors };
}
