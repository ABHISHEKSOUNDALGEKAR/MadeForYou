import fs from 'node:fs';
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
      const local = spec.startsWith('.') || path.isAbsolute(spec);
      const file = local ? path.resolve(root, spec) : null;
      const mod = await importPlugin(local ? pathToFileURL(file).href : spec, file);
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

/**
 * Import a plugin. A `.js` file with `export` syntax in a project without "type": "module"
 * is read as CommonJS by Node.js before 22, so retry it as an ES module from its source.
 * (Plugins loaded that way can't use relative imports: name the file .mjs for those.)
 */
async function importPlugin(url, file) {
  try {
    return await import(url);
  } catch (err) {
    if (!file || !(err instanceof SyntaxError) || !/\.js$/.test(file)) throw err;
    const source = fs.readFileSync(file, 'utf8');
    try {
      return await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
    } catch {
      throw new Error(`${err.message} (name the file .mjs, or add "type": "module" to package.json)`);
    }
  }
}
