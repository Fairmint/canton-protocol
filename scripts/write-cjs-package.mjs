// Marks dist/cjs as CommonJS (the package root is "type": "module"), so Node and TypeScript read its .js and .d.ts as CJS.
import { writeFileSync } from 'node:fs';

writeFileSync(new URL('../dist/cjs/package.json', import.meta.url), `${JSON.stringify({ type: 'commonjs' })}\n`);
