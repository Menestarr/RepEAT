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

<div class="spread">
  <h1>Aliments</h1>
  <span class="row">
    {#if isSignedIn()}
      <button type="button" onclick={() => (scanning = true)}><Icon name="scan" size={20} /> Scanner</button>
    {/if}
    <a class="btn primary" href={href('/aliment/new')}>Personnalisé</a>
  </span>
</div>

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
  <FoodPicker label="Rechercher un aliment à ajouter" onpick={(f) => go(`/aliment/${f.id}`)} />
</div>

<h2>Mes aliments</h2>
<div class="field">
  <label for="fq">Filtrer</label>
  <input id="fq" type="search" bind:value={query} autocomplete="off" autocorrect="off" spellcheck="false" />
</div>
<label class="check"><input type="checkbox" bind:checked={showArchived} /> Afficher les aliments archivés</label>

{#if visible.length === 0}
  <p class="muted">Aucun aliment. Les aliments Ciqual sont ajoutés ici à leur première utilisation.</p>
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
  ul.card {
    padding: 0 1rem;
  }
</style>
