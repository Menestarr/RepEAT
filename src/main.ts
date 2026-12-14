import { mount } from 'svelte';
import './fonts.css';
import './app.css';
import App from './ui/App.svelte';
import { applyAppearance, readAppearance } from './ui/appearance';
import { errorText, notify } from './ui/toast.svelte';

window.addEventListener('unhandledrejection', (e) => notify(errorText(e.reason), 'error'));
window.addEventListener('error', (e) => notify(errorText(e.error ?? e.message), 'error'));

// Thème et accent avant le premier rendu de l'app (SPEC v1.13 §1).
applyAppearance(readAppearance());

const target = document.getElementById('app');
if (!target) throw new Error('#app introuvable');

// Échec du démarrage : écran d'erreur de public/boot-guard.js plutôt qu'une page blanche (SPEC v1.22.1).
try {
  mount(App, { target });
  if (window.repeatBoot) window.repeatBoot.booted = true;
} catch (e) {
  console.error(e);
  window.repeatBoot?.show(e);
}
