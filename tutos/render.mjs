// Rendu des tutoriels. Usage :
//   node tutos/render.mjs 02                 aperçus JPEG toutes les 0,5 s : tutos/build/out/<slug>.preview/
//   node tutos/render.mjs 02 --at 1,4.5      aperçus aux instants donnés
//   node tutos/render.mjs 02 --render        vidéo 240 i/s → 60 i/s avec flou de mouvement (sans son)
//   node tutos/render.mjs all --render --jobs 3
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Film, TUTOS } from './lib/engine.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const which = args[0];
const files = readdirSync(join(TUTOS, 'scenarios')).filter((f) => /^\d.*\.mjs$/.test(f)).sort();
const picked = which === 'all' ? files : files.filter((f) => which.split(',').some((w) => f.startsWith(w)));
if (!picked.length) throw new Error(`aucun scénario pour ${which}`);
const at = val('--at');
const out = join(TUTOS, 'build', 'out');
const jobs = Number(val('--jobs') ?? 1);

async function one(f) {
  const sc = (await import(pathToFileURL(join(TUTOS, 'scenarios', f)).href)).default;
  const film = new Film(sc, {
    mode: flag('--render') ? 'render' : 'preview',
    fps: val('--fps') ? Number(val('--fps')) : undefined,
    at: at ? (at.includes(',') ? at.split(',').map(Number) : Number(at)) : undefined,
    out,
  });
  const t = Date.now();
  const r = await film.run();
  console.log(`[${sc.id}] ${sc.slug} : ${r.duration.toFixed(1)} s de film en ${((Date.now() - t) / 1000).toFixed(0)} s → ${r.videoPath ?? r.previewDir}`);
}

const queue = [...picked];
let failed = 0;
await Promise.all(
  Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) {
      const f = queue.shift();
      try {
        await one(f);
      } catch (e) {
        failed++;
        console.error(`ÉCHEC ${f} :`, e);
      }
    }
  }),
);
process.exit(failed ? 1 : 0);
