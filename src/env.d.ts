declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_PRIVACY_CONTROLLER?: string;
  readonly VITE_PRIVACY_CONTACT?: string;
  readonly VITE_VAPID_PUBLIC_KEY?: string;
  readonly VITE_REEL_IMPORT?: string;
}
