<script lang="ts">
  import { repos } from '../../data';
  import { filterByQuery } from '../../ciqual/search';
  import { fmtInt } from '../../domain/format';
  import type { Food } from '../../domain/types';
  import { isSignedIn } from '../../cloud/session.svelte';
  import FoodPicker from '../components/FoodPicker.svelte';
  import Icon from '../components/Icon.svelte';
  import ScanSheet from '../components/ScanSheet.svelte';
  import { go, href } from '../router.svelte';
  import { data } from '../store.svelte';

  let foods = $state<Food[]>([]);
  let query = $state('');
  let showArchived = $state(false);
  let scanning = $state(false);

  $effect(() => {
    void data.rev;
    void repos()
      .foods.list({ includeArchived: showArchived })
      .then((f) => (foods = f));
  });

  const visible = $derived(filterByQuery(foods, (f) => f.name, query));
</script>

<h1>Aliments</h1>

<ScanSheet
  open={scanning}
  onclose={() => (scanning = false)}
  onfood={(f) => {
    scanning = false;
    go(`/aliment/${f.id}`);
  }}
  oncreate={(code) => {
    scanning = false;
    go(`/aliment/new?codebarre=${code}`);
  }}
/>

<div class="card">
  <FoodPicker label="Ajouter un aliment" onpick={(f) => go(`/aliment/${f.id}`)} />
  <div class={['actions', { single: !isSignedIn() }]}>
    {#if isSignedIn()}
      <button type="button" onclick={() => (scanning = true)}><Icon name="scan" size={20} /> Scanner</button>
    {/if}
    <a class="btn" href={href('/aliment/new')}>+ Personnalisé</a>
  </div>
</div>

<h2>Mes aliments</h2>
<div class="field">
  <label for="fq">Filtrer</label>
  <input id="fq" type="search" bind:value={query} autocomplete="off" autocorrect="off" spellcheck="false" />
</div>
<label class="check"><input type="checkbox" bind:checked={showArchived} /> Afficher les aliments archivés</label>

{#if visible.length === 0}
  <div class="card empty-state">
    <div class="emoji" aria-hidden="true">🍎</div>
    <p>{query.trim() ? 'Aucun aliment ne correspond.' : 'Aucun aliment. Ils arrivent ici à leur première utilisation.'}</p>
  </div>
{:else}
  <ul class="list card">
    {#each visible as f (f.id)}
      <li>
        <a class="item" href={href(`/aliment/${f.id}`)}>
          <span>
            {f.name}
            {#if f.archived}<span class="badge">Archivé</span>{/if}
            {#if f.source === 'custom'}<span class="badge">Perso</span>{/if}
            {#if f.source === 'generic'}<span class="badge">Indicatif</span>{/if}
          </span>
          <span class="small muted num">
            {#if f.kcal_100g === null}
              <span class="badge danger">kcal manquant</span>
            {:else}
              {fmtInt(f.kcal_100g)} kcal / 100 g
            {/if}
            {#if f.missing_flags.length > 0 && f.kcal_100g !== null}
              <span class="badge warn">valeurs incomplètes</span>
            {/if}
          </span>
        </a>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    margin-top: 0.75rem;
  }
  .actions.single {
    grid-template-columns: 1fr;
  }
  .actions > * {
    justify-content: center;
  }
  ul.card {
    padding: 0 1rem;
  }
</style>
