<script lang="ts">
  /** Recettes supprimées récemment (v1.20.2) : consulter, restaurer. */
  import { repos } from '../../data';
  import { versionTotals } from '../../domain/calc';
  import { formatAgoFr } from '../../domain/dates';
  import { fmtInt } from '../../domain/format';
  import { recentlyDeleted, TRASH_DAYS } from '../../domain/trash';
  import type { Recipe, RecipeVersion } from '../../domain/types';
  import { CATEGORY_EMOJI } from '../categoryStyle';
  import { withReturn } from '../paths';
  import { href } from '../router.svelte';
  import { data } from '../store.svelte';
  import { attempt } from '../toast.svelte';

  let deleted = $state<(Recipe & { deleted_at: string })[]>([]);
  let currents = $state(new Map<string, RecipeVersion>());
  let loaded = $state(false);

  $effect(() => {
    void data.rev;
    const r = repos();
    void Promise.all([r.recipes.list({ includeDeleted: true }), r.recipes.currents()]).then(([rs, c]) => {
      deleted = recentlyDeleted(rs, new Date());
      currents = c;
      loaded = true;
    });
  });

  async function restore(r: Recipe) {
    await attempt(() => repos().recipes.restore(r.id), `« ${r.name} » restaurée.`);
  }
</script>

<a class="btn ghost" href={href('/catalogue')}>‹ Recettes</a>
<h1 style="margin-top: 0.5rem">Supprimées récemment</h1>
<p class="small muted">Recettes supprimées depuis moins de {TRASH_DAYS} jours. Les journées où elles figurent les gardent.</p>

{#if loaded && deleted.length === 0}
  <div class="card empty-state">
    <div class="emoji" aria-hidden="true">🗑️</div>
    <p>Aucune recette supprimée récemment.</p>
  </div>
{:else if deleted.length > 0}
  <ul class="list card">
    {#each deleted as r (r.id)}
      {@const v = currents.get(r.id)}
      <li>
        <a class="item" href={href(withReturn(`/recette/${r.id}`, '/recettes-supprimees'))}>
          <span><span aria-hidden="true">{CATEGORY_EMOJI[r.category]}</span> {r.name}</span>
          <span class="small muted">
            Supprimée {formatAgoFr(r.deleted_at)}{#if v}{' · '}<span class="num">{fmtInt(versionTotals(v).kcal)} kcal</span>{/if}
          </span>
        </a>
        <button onclick={() => restore(r)}>Restaurer</button>
      </li>
    {/each}
  </ul>
{/if}
