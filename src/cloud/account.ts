import type { Session } from '@supabase/supabase-js';
import { AccountMismatchError, repos } from '../data';
import { nowIso } from '../domain/dates';
import { authMessage } from './authMessage';
import { requireSupabase as client, supabase } from './client';
import { cloudConfig } from './config';
import { syncOnce } from './engine';
import { SyncError } from './remote';
import { createScheduler, type Scheduler } from './scheduler';
import { account, syncView } from './session.svelte';
import { readStoredUser, type StoredUser } from './storedSession';
import { createSupabaseRemote } from './supabaseRemote';

/** Échecs réseau consécutifs avant d'afficher une erreur (§3.7 : pas de message pour une coupure passagère). */
const SILENT_NETWORK_FAILURES = 3;

let scheduler: Scheduler | null = null;
let started = false;

export async function refreshSyncView(): Promise<void> {
  const s = await repos().sync.status();
  syncView.pending = s.pending;
  syncView.lastSuccessAt = s.lastSuccessAt;
  syncView.rejected = s.rejected;
  if (!syncView.running) syncView.error = s.lastError;
}

function errorMessage(e: unknown): string {
  if (e instanceof SyncError) return e.kind === 'network' ? 'Serveur injoignable ou indisponible, nouvel essai automatique.' : e.message;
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
        account.household = report.household;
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

function storedUser(): StoredUser | null {
  return cloudConfig ? readStoredUser(cloudConfig.url) : null;
}

async function setUser(user: StoredUser | null): Promise<void> {
  account.email = user?.email ?? null;
  account.createdAt = user?.createdAt ?? null;
  if ((user?.id ?? null) === account.userId) return; // renouvellement du jeton
  account.userId = user?.id ?? null;
  account.household = undefined;
  syncView.mismatch = false;
  await stopScheduler();
  if (user) startScheduler(user.id);
}

async function onSession(session: Session | null): Promise<void> {
  if (session) {
    await setUser({ id: session.user.id, email: session.user.email ?? null, createdAt: session.user.created_at ?? null });
    return;
  }
  // Session annoncée absente mais encore enregistrée : renouvellement impossible pour l'instant (hors ligne,
  // serveur indisponible). supabase-js réessaie seul ; l'app reste ouverte (SPEC v1.7 §1.2).
  if (storedUser()) return;
  await setUser(null);
}

/**
 * Démarrage de l'app : session enregistrée lue sans réseau, déclencheurs (§3.7). Sans configuration : rien.
 * Synchrone jusqu'à `account.ready` : l'écran affiché (app ou connexion) est connu dès le premier rendu.
 */
export function startCloud(): void {
  const c = supabase();
  if (!c || started) return;
  started = true;
  void setUser(storedUser());
  account.ready = true;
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
  clearAccount();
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

/** Suppression du compte, de ses données en ligne et de celles de l'appareil (SPEC v1.7 §2 : plus d'export pour les garder). */
export async function deleteAccount(): Promise<void> {
  await stopScheduler();
  const { error } = await client().rpc('delete_account');
  if (error) {
    if (account.userId) startScheduler(account.userId);
    throw new Error(`Suppression impossible : ${error.message}`);
  }
  await repos().sync.eraseAll();
  // Session déjà invalide côté serveur : seule la copie locale est effacée.
  await client().auth.signOut({ scope: 'local' });
  clearAccount();
  await refreshSyncView();
}

/** Ferme les sessions des autres appareils ; celle-ci reste ouverte (SPEC v1.6 §3.3). */
export async function signOutOthers(): Promise<void> {
  const { error } = await client().auth.signOut({ scope: 'others' });
  if (error) throw new Error(authMessage(error));
}

function clearAccount(): void {
  account.userId = null;
  account.email = null;
  account.createdAt = null;
  account.household = undefined;
}
