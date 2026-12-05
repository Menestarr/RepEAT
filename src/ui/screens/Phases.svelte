<script lang="ts">
  import { repos } from '../../data';
  import { formatDateFr, todayLocal } from '../../domain/dates';
  import { DEFAULT_TOLERANCE_KCAL } from '../../domain/progress';
  import { fmtBlocks, fmtInt, parseNumber } from '../../domain/format';
  import type { Phase } from '../../domain/types';
  import { validateMacroSplit } from '../../domain/macroTarget';
  import { TOLERANCE_CHOICES, validateFatTarget, validateKcalTarget, validateProtTarget } from '../../domain/validation';
  import { activePhase } from '../../domain/versions';
  import { href, replace, route } from '../router.svelte';
  import { data } from '../store.svelte';
  import { attempt } from '../toast.svelte';
  import { confirmAction } from '../confirm.svelte';

  let phases = $state<Phase[]>([]);
  let editingId = $state<string | null>(null);
  let form = $state({ name: '', target: '', prot: '', fat: '', tol: String(DEFAULT_TOLERANCE_KCAL), start: todayLocal() });
  let tried = $state(false);

  $effect(() => {
    void data.rev;
    void repos()
      .phases.list()
      .then((p) => (phases = p));
  });

  // ?modifier=<id> : ouvre le formulaire pré-rempli, puis retire le paramètre (le retour ne reboucle pas).
  $effect(() => {
    const id = route.query.get('modifier');
    if (!id) return;
    const p = phases.find((x) => x.id === id);
    if (!p) return;
    edit(p);
    replace('/phases');
  });

  const active = $derived(activePhase(phases, todayLocal()));
  const target = $derived(parseNumber(form.target));
  /** Champ vide : pas de cible de protéines. */
  const prot = $derived(parseNumber(form.prot));
  const fat = $derived(parseNumber(form.fat));
  const errors = $derived(
    [
      !form.name.trim() ? 'Le nom est requis.' : null,
      target === null ? 'La cible est requise.' : validateKcalTarget(target),
      prot !== null ? validateProtTarget(prot) : form.prot.trim() ? 'La cible de protéines doit être un nombre.' : null,
      fat !== null ? validateFatTarget(fat) : form.fat.trim() ? 'La cible de lipides doit être un nombre.' : null,
      target !== null && validateKcalTarget(target) === null && (prot ?? 0) >= 0 && (fat ?? 0) >= 0 ? validateMacroSplit(target, prot ?? undefined, fat ?? undefined) : null,
      !form.start ? 'La date de début est requise.' : null,
    ].filter((e): e is string => !!e),
  );

  function edit(p: Phase) {
    editingId = p.id;
    form = { name: p.name, target: String(p.kcal_target), prot: p.prot_target_g === undefined ? '' : String(p.prot_target_g), fat: p.fat_target_g === undefined ? '' : String(p.fat_target_g), tol: String(p.tolerance_kcal ?? DEFAULT_TOLERANCE_KCAL), start: p.start_date };
    tried = false;
  }

  function reset() {
    editingId = null;
    form = { name: '', target: '', prot: '', fat: '', tol: String(DEFAULT_TOLERANCE_KCAL), start: todayLocal() };
    tried = false;
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    tried = true;
    if (errors.length || target === null) return;
    // prot_target_g / fat_target_g à undefined : retire la cible à la modification.
    const payload = { name: form.name, kcal_target: target, start_date: form.start, prot_target_g: prot ?? undefined, fat_target_g: fat ?? undefined, tolerance_kcal: Number(form.tol) };
    const id = editingId;
    const ok = id
      ? await attempt(() => repos().phases.update(id, payload), 'Phase modifiée.')
      : await attempt(() => repos().phases.create(payload), 'Phase créée.');
    if (ok) reset();
  }

  async function remove(p: Phase) {
    const ok = await confirmAction({
      title: 'Supprimer la phase ?',
      message: `La phase « ${p.name} » sera supprimée. Les journées validées gardent leur cible de kcal ; les journées en brouillon prendront celle de la phase précédente.`,
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    const id = p.id;
    await attempt(() => repos().phases.remove(id), 'Phase supprimée.');
    if (editingId === id) reset();
  }
</script>

<a class="btn ghost" href={href('/progres')}>‹ Progrès</a>
<h1 style="margin-top: 0.5rem">Phases</h1>
<p class="small muted">
  La phase active à une date est la plus récente commencée à cette date. Les journées en brouillon suivent la phase ; les
  journées validées gardent leur cible.
</p>

<form class="card" onsubmit={submit} novalidate>
  <h2>{editingId ? 'Modifier la phase' : 'Nouvelle phase'}</h2>
  <div class="field">
    <label for="pname">Nom</label>
    <input id="pname" bind:value={form.name} placeholder="Sèche, maintien…" autocomplete="off" />
  </div>
  <div class="grid2">
    <div class="field">
      <label for="ptarget">Cible (kcal, multiple de 50)</label>
      <input id="ptarget" inputmode="numeric" bind:value={form.target} placeholder="1900" />
    </div>
    <div class="field">
      <label for="pstart">Début</label>
      <input id="pstart" type="date" bind:value={form.start} />
    </div>
  </div>
  {#if target !== null && !validateKcalTarget(target)}
    <p class="small muted">Soit {fmtBlocks(target / 100)} blocs par jour.</p>
  {/if}
  <div class="field">
    <label for="pprot">Protéines (g/jour)</label>
    <input id="pprot" inputmode="numeric" bind:value={form.prot} placeholder="Facultatif" aria-describedby="pprot-hint" />
    <p id="pprot-hint" class="small muted hint">Multiple de 5 g. Vide : pas de cible de protéines.</p>
  </div>
  <div class="field">
    <label for="pfat">Lipides (g/jour)</label>
    <input id="pfat" inputmode="numeric" bind:value={form.fat} placeholder="Facultatif" aria-describedby="pfat-hint" />
    <p id="pfat-hint" class="small muted hint">Multiple de 5 g. Vide : pas de cible de lipides.</p>
  </div>
  <div class="field">
    <label for="ptol">Marge de réussite</label>
    <select id="ptol" bind:value={form.tol} aria-describedby="ptol-hint">
      {#each TOLERANCE_CHOICES as t (t)}<option value={String(t)}>± {t} kcal</option>{/each}
    </select>
    <p id="ptol-hint" class="small muted hint">Une journée validée est réussie si elle tombe à ± cette marge de la cible.</p>
  </div>
  {#if tried && errors.length}
    <ul class="errors">
      {#each errors as e (e)}<li>{e}</li>{/each}
    </ul>
  {/if}
  <div class="row">
    <button class="primary" type="submit">{editingId ? 'Enregistrer' : 'Créer'}</button>
    {#if editingId}<button type="button" onclick={reset}>Annuler</button>{/if}
  </div>
</form>

{#if phases.length > 0}
  <ul class="list card">
    {#each phases as p (p.id)}
      <li>
        <div class="grow">
          <div>
            {p.name}
            {#if active?.id === p.id}<span class="badge ok">Active</span>{/if}
          </div>
          <div class="small muted num">
            {fmtInt(p.kcal_target)} kcal
            {#if p.prot_target_g !== undefined}· {fmtInt(p.prot_target_g)} g de protéines{/if}
            {#if p.fat_target_g !== undefined}· {fmtInt(p.fat_target_g)} g de lipides{/if}
            · ± {fmtInt(p.tolerance_kcal ?? DEFAULT_TOLERANCE_KCAL)} kcal
            · depuis le {formatDateFr(p.start_date)}
          </div>
        </div>
        <button class="ghost" onclick={() => edit(p)}>Modifier</button>
        <button class="ghost" aria-label="Supprimer {p.name}" onclick={() => remove(p)}>✕</button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .hint {
    margin: 0.3rem 0 0;
  }
  ul.card {
    padding: 0 1rem;
  }
</style>
