import { safeJson } from './util.js';

/** Load team rules from .catchuprc.json / .catchuprc / package.json#catchup in the working tree. */
export function loadConfig(repo) {
  for (const file of ['.catchuprc.json', '.catchuprc']) {
    const text = repo.readLocal(file);
    if (text != null) {
      const json = safeJson(text);
      if (!json) throw new Error(`${file} is not valid JSON.`);
      return json;
    }
  }
  const pkg = safeJson(repo.readLocal('package.json'));
  return (pkg && pkg.catchup) || {};
}
