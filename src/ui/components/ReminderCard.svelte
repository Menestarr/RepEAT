<script lang="ts">
  /** Réglages, carte « Rappel » (SPEC v1.11 §5.2) : rappel de validation par notification, propre à cet appareil. */
  import { onMount } from 'svelte';
  import {
    DEFAULT_REMIND_AT,
    deviceTimeZone,
    disableReminder,
    enableReminder,
    reminderState,
    REMIND_TIMES,
    updateReminder,
    type ReminderState,
  } from '../../cloud/reminder';
  import { attempt, errorText } from '../toast.svelte';

  let reminder = $state<ReminderState | null>(null);
  let loadError = $state('');
  let time = $state(DEFAULT_REMIND_AT);
  let busy = $state(false);

  onMount(() => void load(true));

  async function load(syncZone = false) {
    try {
      reminder = await reminderState();
      loadError = '';
      if (reminder.kind === 'stale') {
        time = reminder.remindAt;
        // Clé VAPID changée : réabonnement sans rien demander (permission déjà accordée).
        if (syncZone) {
          try {
            await enableReminder(reminder.remindAt);
            reminder = await reminderState();
          } catch {
            loadError = 'Le rappel doit être réactivé sur cet appareil.';
          }
        }
      }
      if (reminder.kind === 'on') {
        time = reminder.remindAt;
        // Fuseau de l'appareil changé depuis l'activation (voyage) : réenregistré sans rien demander.
        if (syncZone && reminder.timeZone !== deviceTimeZone()) {
          await updateReminder(reminder.remindAt);
          reminder = { ...reminder, timeZone: deviceTimeZone() };
        }
      }
    } catch (e) {
      loadError = errorText(e);
    }
  }

  async function run(fn: () => Promise<void>, success: string) {
    busy = true;
    try {
      await attempt(fn, success);
      await load();
    } finally {
      busy = false;
    }
  }

  const enable = () => run(() => enableReminder(time), `Rappel activé à ${time}.`);
  const changeTime = () => run(() => updateReminder(time), `Rappel à ${time}.`);
  const disable = () => run(disableReminder, 'Rappel désactivé sur cet appareil.');
</script>

{#if reminder?.kind !== 'unsupported'}
  <section class="card">
    <h2><span aria-hidden="true">🔔</span> Rappel</h2>
    <p class="small muted">
      Une notification à l'heure choisie si la journée n'est pas encore validée. Propre à cet appareil, aucune donnée de
      santé dans la notification.
    </p>
    {#if reminder === null}
      <p class="small muted">{loadError || 'Chargement…'}</p>
    {:else if reminder.kind === 'denied'}
      <p class="small">
        Notifications bloquées pour RepEAT. Autorisez-les dans les réglages de l'appareil (iPhone : Réglages, Notifications,
        RepEAT), puis revenez ici.
      </p>
    {:else}
      <div class="row wrap">
        <label class="sr-only" for="remind-at">Heure du rappel</label>
        <select id="remind-at" bind:value={time} disabled={busy} onchange={reminder.kind === 'on' ? changeTime : undefined}>
          {#each REMIND_TIMES as t (t)}<option value={t}>{t}</option>{/each}
        </select>
        {#if reminder.kind === 'on'}
          <button disabled={busy} onclick={disable}>Désactiver</button>
        {:else}
          <button class="primary" disabled={busy} onclick={enable}>Activer</button>
        {/if}
      </div>
      {#if reminder.kind === 'on'}
        <p class="small muted">Actif, heure de {reminder.timeZone}.</p>
      {/if}
      {#if loadError}<p class="small error" role="alert">{loadError}</p>{/if}
    {/if}
  </section>
{/if}

<style>
  select {
    width: auto;
    min-width: 7rem;
  }
  .error {
    color: var(--danger);
  }
</style>
