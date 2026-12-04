import type { AuthError, Session } from '@supabase/supabase-js';
import { AccountMismatchError, repos } from '../data';
import { nowIso } from '../domain/dates';
import { supabase } from './client';
import { syncOnce } from './engine';
import { SyncError } from './remote';
import { createScheduler, type Scheduler } from './scheduler';
import { account, syncView } from './session.svelte';
import { createSupabaseRemote } from './supabaseRemote';

/** Échecs réseau consécutifs avant d'afficher une erreur (§3.7 : pas de message pour une coupure passagère). */
const SILENT_NETWORK_FAILURES = 3;

let scheduler: Scheduler | null = null;
let started = false;

function client() {
  const c = supabase();
  if (!c) throw new Error('Compte en ligne non configuré.');
  return c;
}

export async function refreshSyncView(): Promise<void> {
  const s = await repos().sync.status();
  syncView.pending = s.pending;
  syncView.lastSuccessAt = s.lastSuccessAt;
  syncView.rejected = s.rejected;
  if (!syncView.running) syncView.error = s.lastError;
}

function errorMessage(e: unknown): string {
  if (e instanceof SyncError) return e.kind === 'network' ? 'Serveur injoignable, nouvel essai automatique.' : e.message;
  return `Synchronisation impossible : ${e instanceof Error ? e.message : String(e)}`;
}

function startScheduler(userId: string): void {
  const s: Scheduler = createScheduler({
    run: async () => {
      syncView.running = true;
      try {
        const report = await syncOnce(repos().sync, createSupabaseRemote(client()), userId, nowIso);
        syncView.mismatch = false;
        syncView.error = null;
        syncView.invalid = report.invalid.length;
        if (report.invalid.length > 0) console.warn('Lignes du compte ignorées :', report.invalid);
      } finally {
        syncView.running = false;
        await refreshSyncView();
      }
    },
    retryable: (e) => e instanceof SyncError && e.kind === 'network',
    onError: (e, failures) => {
      if (scheduler !== s) return;
      if (e instanceof AccountMismatchError) {
        syncView.mismatch = true;
        return;
      }
      if (e instanceof SyncError && e.kind === 'network' && failures < SILENT_NETWORK_FAILURES) return;
      const error = errorMessage(e);
      syncView.error = error;
      void repos().sync.recordResult({ ok: false, error });
    },
  });
  scheduler = s;
  void s.now();
}

async function stopScheduler(): Promise<void> {
  const s = scheduler;
  scheduler = null;
  await s?.stop();
}

async function onSession(session: Session | null): Promise<void> {
  const userId = session?.user.id ?? null;
  account.email = session?.user.email ?? null;
  if (userId === account.userId) return; // renouvellement du jeton
  account.userId = userId;
  syncView.mismatch = false;
  await stopScheduler();
  if (userId) startScheduler(userId);
}

/** Démarrage de l'app : session existante, déclencheurs (§3.7). Sans configuration : rien. */
export function startCloud(): void {
  const c = supabase();
  if (!c || started) return;
  started = true;
  // Rappel synchrone, travail différé : pas d'appel à l'API d'authentification pendant sa notification.
  c.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => void onSession(session), 0);
  });
  repos().onChange(() => {
    scheduler?.soon();
    void refreshSyncView();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void scheduler?.now();
  });
  window.addEventListener('online', () => {
    syncView.online = true;
    void scheduler?.now();
  });
  window.addEventListener('offline', () => (syncView.online = false));
  void refreshSyncView();
}

function authMessage(e: AuthError): string {
  switch (e.code) {
    case 'otp_expired':
      return 'Code incorrect ou expiré. Demandez un nouveau code.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Trop de demandes. Réessayez dans quelques minutes.';
    case 'email_address_invalid':
    case 'validation_failed':
      return 'Adresse e-mail invalide.';
    case 'signup_disabled':
    case 'email_address_not_authorized':
      return "Cette adresse n'est pas autorisée à créer un compte.";
  }
  if (e.name === 'AuthRetryableFetchError' || e.status === 0) return 'Serveur injoignable. Vérifiez la connexion.';
  return `Échec de la connexion : ${e.message}`;
}

export async function sendCode(email: string): Promise<void> {
  const { error } = await client().auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
  if (error) throw new Error(authMessage(error));
}

export async function verifyCode(email: string, code: string): Promise<void> {
  const { error } = await client().auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
  if (error) throw new Error(authMessage(error));
}

export async function syncNow(): Promise<void> {
  await scheduler?.now();
}

/** Déconnexion de cet appareil seulement ; `erase` : effacer ses données (appareil partagé). */
export async function signOut(erase: boolean): Promise<void> {
  await stopScheduler();
  const { error } = await client().auth.signOut({ scope: 'local' });
  if (error) console.warn('Déconnexion :', error.message);
  account.userId = null;
  account.email = null;
  syncView.mismatch = false;
  if (erase) await repos().sync.eraseAll();
  await refreshSyncView();
}

/** Compte d'un autre utilisateur sur l'appareil : effacer les données locales puis synchroniser. */
export async function eraseDeviceAndSync(): Promise<void> {
  const userId = account.userId;
  await stopScheduler();
  await repos().sync.eraseAll();
  syncView.mismatch = false;
  if (userId) startScheduler(userId);
}

/** Suppression du compte et de ses données en ligne ; les données de l'appareil restent, détachées. */
export async function deleteAccount(): Promise<void> {
  await stopScheduler();
  const { error } = await client().rpc('delete_account');
  if (error) {
    if (account.userId) startScheduler(account.userId);
    throw new Error(`Suppression impossible : ${error.message}`);
  }
  await repos().sync.forget();
  // Session déjà invalide côté serveur : seule la copie locale est effacée.
  await client().auth.signOut({ scope: 'local' });
  account.userId = null;
  account.email = null;
  await refreshSyncView();
}
