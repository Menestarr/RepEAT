declare const __APP_VERSION__: string;

/** public/boot-guard.js, chargé avant l'app (SPEC v1.22.1). Absent si le script n'a pas pu être chargé. */
interface Window {
  repeatBoot?: {
    booted: boolean;
    show(e: unknown): void;
    repair(): Promise<void>;
    describe(e: unknown): string;
  };
}

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_PRIVACY_CONTROLLER?: string;
  readonly VITE_PRIVACY_CONTACT?: string;
  readonly VITE_VAPID_PUBLIC_KEY?: string;
  readonly VITE_REEL_IMPORT?: string;
}
