<script lang="ts">
  /**
   * Suivi du cycle menstruel (SPEC v1.9 §3) : activation avec consentement explicite, durée moyenne,
   * débuts de règles recopiés depuis l'app de suivi (Flo n'a pas d'API publique), retrait du consentement.
   */
  import { cloudEnabled } from '../../cloud/config';
  import { PRIVACY_VERSION } from '../../cloud/privacy';
  import { repos, type PeriodStart } from '../../data';
  import { CYCLE_LENGTH_DEFAULT, CYCLE_LENGTH_MAX, CYCLE_LENGTH_MIN, cycleDayAt, daysBetween, phaseRanges, validateCycleLength, validatePeriodStart } from '../../domain/cycle';
  import { PHASE_ADVICE } from '../../domain/cycleAdvice';
  import { formatDateFr, formatDayFr, todayLocal } from '../../domain/dates';
  import { parseNumber } from '../../domain/format';
  import type { CycleSettings } from '../../domain/types';
  import { confirmAction } from '../confirm.svelte';
  import { href } from '../router.svelte';
  import { data } from '../store.svelte';
  import { attempt } from '../toast.svelte';

  let loaded = $state(false);
  let settings = $state<CycleSettings | undefined>(undefined);
  let periods = $state<PeriodStart[]>([]);

  // Activation.
  let agreed = $state(false);
  let lengthInput = $state(String(CYCLE_LENGTH_DEFAULT));
  let firstStart = $state(todayLocal());
  let tried = $state(false);

  // Suivi actif.
  let newStart = $state(todayLocal());
  let editLength = $state('');

  $effect(() => {
    void data.rev;
    void load();
  });

  async function load() {
    const r = repos();
    const [s, p] = await Promise.all([r.cycle.settings(), r.cycle.periods()]);
    settings = s;
    periods = p;
    if (s?.cycle_length !== undefined) editLength = String(s.cycle_length);
    loaded = true;
  }

  const today = $derived(todayLocal());
  const length = $derived(parseNumber(lengthInput));
  const enableErrors = $derived(
    [
      length === null ? 'La durée du cycle est requise.' : validateCycleLength(length),
      validatePeriodStart(firstStart, today),
      agreed ? null : 'Le consentement est requis.',
    ].filter((e): e is string => !!e),
  );

  const current = $derived(
    settings?.cycle_length !== undefined ? cycleDayAt(periods.map((p) => p.start_date), settings.cycle_length, today) : null,
  );
  const ranges = $derived(phaseRanges(settings?.cycle_length ?? CYCLE_LENGTH_DEFAULT));

  async function enable(e: SubmitEvent) {
    e.preventDefault();
    tried = true;
    if (enableErrors.length || length === null) return;
    const input = { cycle_length: length, consent_version: PRIVACY_VERSION, first_start: firstStart, today };
    const ok = await attempt(() => repos().cycle.enable(input), 'Suivi du cycle activé.');
    if (ok) {
      tried = false;
      agreed = false;
    }
  }

  async function addPeriod(e: SubmitEvent) {
    e.preventDefault();
    const date = newStart;
    if (await attempt(() => repos().cycle.addPeriod(date, today), 'Début des règles enregistré.')) newStart = todayLocal();
  }

  async function saveLength(e: SubmitEvent) {
    e.preventDefault();
    const n = parseNumber(editLength);
    if (n === null) return;
    await attempt(() => repos().cycle.setLength(n), 'Durée du cycle enregistrée.');
  }

  async function removePeriod(p: PeriodStart) {
    const ok = await confirmAction({
      title: 'Supprimer ce début de règles ?',
      message: `Le début du ${formatDateFr(p.start_date)} sera supprimé.`,
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    const id = p.id;
    await attempt(() => repos().cycle.removePeriod(id), 'Début de règles supprimé.');
  }

  async function disable() {
    const ok = await confirmAction({
      title: 'Désactiver le suivi du cycle ?',
      message: `Les dates de vos règles et la durée de votre cycle seront effacées${cloudEnabled ? ' de cet appareil et de votre compte' : ''}. Seules restent la date de votre consentement et celle de son retrait.`,
      confirmLabel: 'Désactiver et effacer',
    });
    if (!ok) return;
    await attempt(() => repos().cycle.disable(), 'Suivi du cycle désactivé, données effacées.');
  }
</script>

<a class="btn ghost" href={href('/reglages')}>‹ Réglages</a>
<h1 style="margin-top: 0.5rem">Cycle menstruel</h1>

{#if !loaded}
  <p class="muted">Chargement…</p>
{:else if !settings}
  <form class="card" onsubmit={enable} novalidate>
    <h2>Suggestions selon le cycle</h2>
    <p class="small">
      L'écran Jour affiche la phase du cycle et les aliments conseillés pour cette phase. Recopiez la date de début de
      vos dernières règles et la durée moyenne de votre cycle depuis votre app de suivi (Flo : écran Cycle). Flo ne
      propose pas de connexion directe à une autre app.
    </p>
    <div class="grid2">
      <div class="field">
        <label for="cstart">Début des dernières règles</label>
        <input id="cstart" type="date" max={today} bind:value={firstStart} />
      </div>
      <div class="field">
        <label for="clength">Durée du cycle (jours)</label>
        <input id="clength" inputmode="numeric" bind:value={lengthInput} placeholder={String(CYCLE_LENGTH_DEFAULT)} />
      </div>
    </div>
    <label class="check">
      <input type="checkbox" bind:checked={agreed} />
      <span class="small">
        J'accepte que les dates de mes règles et la durée de mon cycle, qui sont des données de santé, soient
        enregistrées{cloudEnabled ? ' sur mon compte' : ''} pour adapter les suggestions alimentaires. Je peux retirer ce
        consentement à tout moment ici : les données sont alors effacées.
      </span>
    </label>
    <p class="small"><a href={href('/confidentialite')}>Politique de confidentialité</a></p>
    {#if tried && enableErrors.length}
      <ul class="errors">
        {#each enableErrors as e (e)}<li>{e}</li>{/each}
      </ul>
    {/if}
    <button class="primary" type="submit">Activer</button>
  </form>
{:else}
  {#if current && current.phase}
    {const a = $derived(PHASE_ADVICE[current.phase])}
    <section class="card">
      <h2>Aujourd'hui</h2>
      <p>
        <span aria-hidden="true">{a.emoji}</span> J{current.day} · {a.title}
        {#if current.status === 'late'}<span class="badge warn">règles attendues</span>{/if}
      </p>
      <p class="small muted">
        {current.status === 'late' ? 'Prévues' : 'Prochaines règles prévues'} le {formatDateFr(current.next_start)}.
      </p>
    </section>
  {:else if current?.status === 'stale' || periods.length === 0}
    <section class="card">
      <p class="small">Ajoutez la date de début de vos dernières règles pour retrouver la phase du jour.</p>
    </section>
  {/if}

  <form class="card" onsubmit={addPeriod}>
    <h2>Nouvelles règles</h2>
    <div class="row">
      <label class="sr-only" for="nstart">Date de début</label>
      <input id="nstart" type="date" max={today} bind:value={newStart} />
      <button class="primary" type="submit">Ajouter</button>
    </div>
  </form>

  {#if periods.length > 0}
    <section class="card">
      <h2>Débuts de règles</h2>
      <ul class="list">
        {#each periods as p, i (p.id)}
          {const prev = $derived(periods[i + 1])}
          <li>
            <span class="grow">
              {formatDateFr(p.start_date)}
              {#if prev}
                <span class="small muted num">
                  · cycle de {daysBetween(prev.start_date, p.start_date)} j
                </span>
              {/if}
            </span>
            <button class="ghost" aria-label="Supprimer le début du {formatDateFr(p.start_date)}" onclick={() => removePeriod(p)}>✕</button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <form class="card" onsubmit={saveLength} novalidate>
    <h2>Durée moyenne du cycle</h2>
    <div class="row">
      <label class="sr-only" for="elength">Durée du cycle (jours)</label>
      <input id="elength" inputmode="numeric" bind:value={editLength} />
      <button type="submit">Enregistrer</button>
    </div>
    <p class="small muted">
      Entre {CYCLE_LENGTH_MIN} et {CYCLE_LENGTH_MAX} jours. Sert à prévoir le cycle en cours ; un cycle terminé utilise
      sa durée réelle.
    </p>
    <ul class="small muted ranges">
      {#each ranges as r (r.phase)}
        <li>{PHASE_ADVICE[r.phase].emoji} {PHASE_ADVICE[r.phase].title} : J{r.from}{r.to > r.from ? ` à J${r.to}` : ''}</li>
      {/each}
    </ul>
  </form>

  <section class="card">
    <h2>Consentement</h2>
    <p class="small muted">Donné le {formatDayFr(settings.consented_at)}.</p>
    <button class="ghost danger-text" onclick={disable}>Désactiver et effacer mes données de cycle</button>
  </section>
{/if}

<style>
  .ranges {
    margin: 0.5rem 0 0;
    padding-left: 1.2rem;
  }
  .danger-text {
    color: var(--danger);
  }
  form .row input {
    flex: 1;
  }
</style>
