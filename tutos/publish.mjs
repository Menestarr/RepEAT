// Publication des tutoriels pour l'écran Aide (SPEC v1.23). Usage :
//   node tutos/publish.mjs <tag>            affiches (videos/<slug>.jpg), empreintes, tutos/release.json
//   node tutos/publish.mjs <tag> --upload   puis release GitHub <tag> et envoi des fichiers (gh authentifié)
//
// Une release publiée est immuable : un fichier déjà présent avec une autre empreinte arrête l'envoi.
// Nouveau rendu : nouveau tag (tutos-v2…), puis TUTORIALS_TAG dans src/ui/tutorials.ts.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TUTOS = dirname(fileURLToPath(import.meta.url));

const [tag, ...rest] = process.argv.slice(2);
if (!tag || !/^tutos-v\d+$/.test(tag)) throw new Error('usage : node tutos/publish.mjs tutos-vN [--upload]');
const upload = rest.includes('--upload');
const repo = process.env.GITHUB_REPOSITORY ?? 'Menestarr/RepEAT';
const videos = join(TUTOS, 'videos');
/** Instant de l'affiche : carte de titre de l'intro, animation terminée. */
const POSTER_AT = 1.5;

const slugs = readdirSync(join(TUTOS, 'scenarios'))
  .filter((f) => /^\d.*\.mjs$/.test(f))
  .map((f) => f.replace(/\.mjs$/, ''))
  .sort();

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const files = [];
for (const slug of slugs) {
  const mp4 = join(videos, `${slug}.mp4`);
  if (!existsSync(mp4)) throw new Error(`vidéo absente : ${mp4} (render.mjs puis mux.sh)`);
  const jpg = join(videos, `${slug}.jpg`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(POSTER_AT), '-i', mp4, '-frames:v', '1', '-vf', 'scale=540:960:flags=lanczos', '-q:v', '3', jpg]);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4], { encoding: 'utf8' }));
  files.push({ name: `${slug}.mp4`, bytes: statSync(mp4).size, sha256: sha256(mp4), seconds: Math.round(seconds * 100) / 100 });
  files.push({ name: `${slug}.jpg`, bytes: statSync(jpg).size, sha256: sha256(jpg) });
}
writeFileSync(join(TUTOS, 'release.json'), JSON.stringify({ tag, repo, files }, null, 2) + '\n');
const total = files.reduce((s, f) => s + f.bytes, 0);
console.log(`tutos/release.json : ${files.length} fichiers, ${(total / 1e6).toFixed(1)} Mo`);

if (upload) {
  const gh = (args, input) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', input, maxBuffer: 1 << 26 });
  let release;
  try {
    release = JSON.parse(gh([`repos/${repo}/releases/tags/${tag}`]));
  } catch {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    release = JSON.parse(
      gh([
        '-X', 'POST', `repos/${repo}/releases`,
        '-f', `tag_name=${tag}`,
        '-f', `target_commitish=${head}`,
        '-f', `name=Tutoriels vidéo (${tag})`,
        '-f', `body=Vidéos de l'écran Aide (SPEC v1.23), produites par tutos/. Copiées dans le build par scripts/fetch-tutorials.ts, empreintes dans tutos/release.json.`,
        '-f', 'make_latest=false',
      ]),
    );
    console.log(`release ${tag} créée`);
  }
  const existing = new Map(release.assets.map((a) => [a.name, a]));
  for (const f of files) {
    const a = existing.get(f.name);
    if (a) {
      // Empreinte publiée par GitHub (« sha256:… ») ; absente sur les anciens fichiers : taille seule.
      const same = a.digest ? a.digest === `sha256:${f.sha256}` : a.size === f.bytes;
      if (!same) throw new Error(`${tag}/${f.name} existe déjà avec un autre contenu : publier un nouveau tag`);
      continue;
    }
    const type = f.name.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
    execFileSync('gh', [
      'api', '-X', 'POST', `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(f.name)}`,
      '-H', `Content-Type: ${type}`, '--input', join(videos, f.name),
    ], { stdio: ['ignore', 'ignore', 'inherit'] });
    console.log(`envoyé : ${f.name}`);
  }
  console.log(`release ${tag} : ${release.html_url}`);
}
