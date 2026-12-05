<script lang="ts">
  /**
   * Connexion par code reçu par e-mail, 6 à 10 chiffres selon la configuration du projet (SPEC v1.5 §3.2, v1.5.2).
   * Avec une clé Turnstile (v1.8), l'envoi du code demande un jeton anti-robots ; la saisie du code n'en demande pas.
   */
  import { sendCode, verifyCode } from '../../cloud/account';
  import { turnstileSiteKey } from '../../cloud/turnstile';
  import { errorText } from '../toast.svelte';
  import TurnstileWidget from './TurnstileWidget.svelte';

  let { initialEmail = '' }: { initialEmail?: string } = $props();

  // svelte-ignore state_referenced_locally
  let email = $state(initialEmail);
  let code = $state('');
  let codeSent = $state(false);
  let busy = $state(false);
  let error = $state('');
  /** Jeton Turnstile à usage unique ; null tant que la vérification n'est pas faite. */
  let token = $state<string | null>(null);
  let captcha = $state<{ reset(): void }>();
  const captchaMissing = $derived(turnstileSiteKey !== null && token === null);

  /** Envoie le code avec le jeton courant, puis en demande un nouveau (usage unique, succès ou échec). */
  async function send() {
    const t = token ?? undefined;
    try {
      await sendCode(email, t);
    } finally {
      captcha?.reset();
    }
  }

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
        await send();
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
    {#if turnstileSiteKey}
      <TurnstileWidget siteKey={turnstileSiteKey} onToken={(t) => (token = t)} bind:this={captcha} />
    {/if}
    <div class="row wrap">
      <button class="primary" type="submit" disabled={busy || !email.trim() || captchaMissing}>Recevoir un code</button>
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
      <label for="account-code">Code reçu par e-mail</label>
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
    {#if turnstileSiteKey}
      <TurnstileWidget siteKey={turnstileSiteKey} onToken={(t) => (token = t)} bind:this={captcha} />
    {/if}
    <div class="row wrap">
      <button class="primary" type="submit" disabled={busy || code.trim().length < 6}>Se connecter</button>
      <button type="button" class="ghost" disabled={busy} onclick={() => (codeSent = false)}>Changer d'adresse</button>
      <button type="button" class="ghost" disabled={busy || captchaMissing} onclick={() => run(send)}>Renvoyer</button>
    </div>
  </form>
{/if}
{#if error}<p class="errors" role="alert">{error}</p>{/if}

<style>
  form {
    margin-bottom: 0.5rem;
  }
</style>
