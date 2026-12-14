import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { VitePWA } from "vite-plugin-pwa";
import {
  contentSecurityPolicy,
  type CloudConfig,
  readCloudConfig,
} from "./src/cloud/configParse";
import { formatHeadersFile, securityHeaders } from "./src/cloud/headers";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

// GitHub Pages sert le dépôt sous /RepEAT/.
const base = process.env.BASE_PATH ?? "/RepEAT/";

/** CSP en <meta> à la construction seulement (le serveur de dev a besoin de ws: et de scripts injectés). */
function csp(policy: string): Plugin {
  return {
    name: "repeat-csp",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: policy },
        injectTo: "head-prepend",
      },
    ],
  };
}

/** Version lue par public/boot-guard.js, qui n'est pas traité par Vite (SPEC v1.22.1). */
function versionMeta(version: string): Plugin {
  return {
    name: "repeat-version",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { name: "repeat-version", content: version }, injectTo: "head" },
    ],
  };
}

/** `_headers` (Cloudflare Pages) : en-têtes HTTP de sécurité, générés depuis configParse.ts/headers.ts. Ignoré par GitHub Pages. */
function headersFile(cloud: CloudConfig | null): Plugin {
  let outDir = "dist";
  return {
    name: "repeat-headers",
    apply: "build",
    configResolved: (c) => {
      outDir = join(c.root, c.build.outDir);
    },
    closeBundle: () => {
      writeFileSync(
        join(outDir, "_headers"),
        formatHeadersFile(securityHeaders(cloud, base)),
      );
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const cloud = readCloudConfig(loadEnv(mode, process.cwd(), "VITE_"));
  // Compte obligatoire (SPEC v1.7 §1) : une app construite sans serveur serait inutilisable en production.
  // Le serveur de dev et les tests restent possibles sans configuration (app locale).
  if (command === "build" && !cloud) {
    throw new Error(
      "VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY sont requis pour construire l'app.",
    );
  }
  return {
    base,
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
    plugins: [
      csp(contentSecurityPolicy(cloud)),
      versionMeta(pkg.version),
      headersFile(cloud),
      svelte(),
      VitePWA({
        registerType: "prompt",
        injectRegister: false,
        includeAssets: ["icon.svg", "apple-touch-icon.png"],
        manifest: {
          name: "RepEAT",
          short_name: "RepEAT",
          description: "Repas par blocs de 100 kcal",
          lang: "fr",
          start_url: base,
          scope: base,
          display: "standalone",
          background_color: "#fbf6f0",
          theme_color: "#fbf6f0",
          icons: [
            { src: "icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "icon-512.png", sizes: "512x512", type: "image/png" },
            {
              src: "icon-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          globPatterns: ["**/*.{js,css,html,svg,png,json,webmanifest,woff2}"],
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          navigateFallback: `${base}index.html`,
          // Rappel de validation (SPEC v1.11 §5.2) : réception des notifications, relatif à sw.js.
          importScripts: ["push-sw.js"],
          // Moteur du scanner (~950 Ko) : mis en cache à la première ouverture du scanner seulement,
          // pas imposé à tous (le scan sert surtout en ligne). Nom haché : CacheFirst sans risque.
          runtimeCaching: [
            {
              urlPattern: /\/assets\/[^/]+\.wasm$/,
              handler: "CacheFirst",
              options: {
                cacheName: "repeat-wasm",
                expiration: { maxEntries: 2 },
              },
            },
          ],
        },
      }),
    ],
  };
});
