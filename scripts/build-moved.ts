/** Écrit dist-moved/ (page « RepEAT a déménagé » + service worker de fin de vie). Usage : APP_URL=https://… tsx scripts/build-moved.ts */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { movedFiles, parseAppUrl } from './moved';

const out = process.env.OUT_DIR ?? 'dist-moved';
const url = parseAppUrl(process.env.APP_URL);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, content] of Object.entries(movedFiles(url))) writeFileSync(join(out, name), content);
console.log(`${out}/ écrit, redirection vers ${url}`);
