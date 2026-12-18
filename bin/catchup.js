#!/usr/bin/env node
import { main } from '../src/cli.js';

const [major] = process.versions.node.split('.').map(Number);
if (major < 18) {
  process.stderr.write(`catchup needs Node.js 18 or newer (you have ${process.versions.node}).\n`);
  process.exit(1);
}

main().then(
  (code) => process.exit(code ?? 0),
  (err) => {
    process.stderr.write(`catchup crashed: ${err && err.stack ? err.stack : err}\nPlease open an issue with this output.\n`);
    process.exit(1);
  },
);
