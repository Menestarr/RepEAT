/**
 * Déclenchement des synchronisations (SPEC v1.5 §3.7) : une seule à la fois, demandes groupées,
 * anti-rebond après écriture, nouvel essai avec attente exponentielle sur erreur réseau.
 */
export type SchedulerOptions = {
  run: () => Promise<void>;
  /** Erreur réseau ou serveur indisponible : nouvel essai automatique. */
  retryable: (e: unknown) => boolean;
  /** Chaque échec, avec le nombre d'échecs consécutifs. */
  onError: (e: unknown, failures: number) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
};

export const DEBOUNCE_MS = 2000;
export const RETRY_MIN_MS = 2000;
export const RETRY_MAX_MS = 5 * 60 * 1000;

export function retryDelay(failures: number): number {
  return Math.min(RETRY_MIN_MS * 2 ** Math.max(0, failures - 1), RETRY_MAX_MS);
}

export type Scheduler = {
  /** Synchronise maintenant (ou juste après celle en cours). Résout à la fin. */
  now(): Promise<void>;
  /** Synchronise dans 2 s, délai relancé à chaque appel (anti-rebond). */
  soon(): void;
  /** Plus aucun déclenchement ; résout quand la synchronisation en cours est finie. */
  stop(): Promise<void>;
};

export function createScheduler(o: SchedulerOptions): Scheduler {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let running: Promise<void> | null = null;
  let again = false;
  let failures = 0;
  let timer: unknown = null;
  let stopped = false;

  function schedule(ms: number) {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void now();
    }, ms);
  }

  async function loop() {
    do {
      again = false;
      try {
        await o.run();
        failures = 0;
      } catch (e) {
        failures++;
        o.onError(e, failures);
        if (o.retryable(e) && !stopped) schedule(retryDelay(failures));
        return;
      }
    } while (again && !stopped);
  }

  function now(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    running = loop().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    now,
    soon() {
      if (!stopped) schedule(DEBOUNCE_MS);
    },
    stop() {
      stopped = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
      return running ?? Promise.resolve();
    },
  };
}
