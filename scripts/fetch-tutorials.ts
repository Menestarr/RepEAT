/**
 * Tutoriels vidéo de l'écran Aide (SPEC v1.23) : télécharge les fichiers de la release listés dans tutos/release.json
 * vers public/tutos/<tag>/, vérifie leur empreinte SHA-256, et retire les autres versions. Lancé par la CI avant le
 * build ; en local, une fois pour voir les vidéos dans `npm run dev` (derrière un proxy : NODE_USE_ENV_PROXY=1).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TUTORIALS_TAG } from '../src/ui/tutorials';

type ReleaseFile = { name: string; bytes: number; sha256: string };
type Release = { tag: string; repo: string; files: ReleaseFile[] };

const root = join(import.meta.dirname, '..');
const release = JSON.parse(readFileSync(join(root, 'tutos', 'release.json'), 'utf8')) as Release;
if (release.tag !== TUTORIALS_TAG) throw new Error(`tutos/release.json (${release.tag}) ≠ TUTORIALS_TAG (${TUTORIALS_TAG})`);

const base = join(root, 'public', 'tutos');
const dir = join(base, release.tag);
mkdirSync(dir, { recursive: true });

// Anciennes versions : retirées du build.
for (const name of readdirSync(base)) if (name !== release.tag) rmSync(join(base, name), { recursive: true, force: true });

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function download(f: ReleaseFile): Promise<Uint8Array> {
  const url = `https://github.com/${release.repo}/releases/download/${release.tag}/${encodeURIComponent(f.name)}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      if (attempt === 4) throw new Error(`${url} : ${e instanceof Error ? e.message : String(e)}`, { cause: e });
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

let fetched = 0;
const queue = [...release.files];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const path = join(dir, f.name);
      if (existsSync(path) && sha256(readFileSync(path)) === f.sha256) continue;
      const data = await download(f);
      const got = sha256(data);
      if (got !== f.sha256) throw new Error(`${f.name} : empreinte ${got}, attendue ${f.sha256}`);
      writeFileSync(`${path}.part`, data);
      renameSync(`${path}.part`, path);
      fetched++;
    }
  }),
);

const expected = new Set(release.files.map((f) => f.name));
for (const name of readdirSync(dir)) if (!expected.has(name)) rmSync(join(dir, name));
console.log(`Tutoriels ${release.tag} : ${release.files.length} fichiers vérifiés (${fetched} téléchargés) dans public/tutos/${release.tag}/`);
