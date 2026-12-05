<script lang="ts">
  /** Connexion par code à 6 chiffres reçu par e-mail (SPEC v1.5 §3.2, v1.5.2). */
  import { sendCode, verifyCode } from '../../cloud/account';
  import { errorText } from '../toast.svelte';

  let { initialEmail = '' }: { initialEmail?: string } = $props();

  // svelte-ignore state_referenced_locally
  let email = $state(initialEmail);
  let code = $state('');
  let codeSent = $state(false);
  let busy = $state(false);
  let error = $state('');

  async function run(fn: () => Promise<void>) {
    busy = true;
    error = '';
    try {
      await fn();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  /**
   * Passe à la saisie du code même si la demande échoue : le serveur peut avoir envoyé
   * l'e-mail tout en répondant par une erreur (SMTP lent, délai entre deux demandes).
   */
  function askCode(e: SubmitEvent) {
    e.preventDefault();
    void run(async () => {
      try {
        await sendCode(email);
      } finally {
        codeSent = true;
        code = '';
      }
    });
  }

  function login(e: SubmitEvent) {
    e.preventDefault();
    // La session ouverte remplace cet écran (App.svelte) : rien d'autre à faire ici.
    void run(() => verifyCode(email, code));
  }
</script>

{#if !codeSent}
  <form onsubmit={askCode}>
    <div class="field">
      <label for="account-email">Adresse e-mail</label>
      <input id="account-email" type="email" autocomplete="email" required bind:value={email} />
    </div>
    <div class="row wrap">
      <button class="primary" type="submit" disabled={busy || !email.trim()}>Recevoir un code</button>
      <button type="button" class="ghost" disabled={busy || !email.trim()} onclick={() => ((codeSent = true), (error = ''))}>
        J'ai déjà un code
      </button>
    </div>
  </form>
{:else}
  <form onsubmit={login}>
    <p class="small">
      {#if error}
        Si un e-mail est arrivé à <strong>{email}</strong> malgré l'erreur, saisissez son code.
      {:else}
        Code envoyé à <strong>{email}</strong>. Il expire au bout de quelques minutes.
      {/if}
    </p>
    <div class="field">
      <label for="account-code">Code à 6 chiffres</label>
      <input
        id="account-code"
        inputmode="numeric"
        autocomplete="one-time-code"
        pattern={'[0-9]{6,10}'}
        maxlength="10"
        required
        bind:value={code}
      />
    </div>
    <div class="row wrap">
      <button class="primary" type="submit" disabled={busy || code.trim().length < 6}>Se connecter</button>
      <button type="button" class="ghost" disabled={busy} onclick={() => (codeSent = false)}>Changer d'adresse</button>
      <button type="button" class="ghost" disabled={busy} onclick={() => run(() => sendCode(email))}>Renvoyer</button>
    </div>
  </form>
{/if}
{#if error}<p class="errors" role="alert">{error}</p>{/if}

<style>
  form {
    margin-bottom: 0.5rem;
  }
</style>
