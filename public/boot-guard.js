/*
 * RepEAT : écran d'erreur à la place d'une page blanche (SPEC v1.22.1).
 * Script classique en ES5, chargé avant le module de l'app : il tourne même quand le navigateur refuse ce module
 * (syntaxe trop récente, fichier introuvable après une mise à jour) ou que l'app plante au démarrage.
 * Montre le message d'erreur, la version, et propose de recharger ou de réparer (service worker et caches retirés ;
 * données locales et session gardées).
 */
(function () {
  'use strict';
  var last = null;

  function describe(e) {
    if (e && typeof e === 'object' && 'message' in e) return (e.name ? e.name + ': ' : '') + e.message;
    if (e === null || e === undefined || e === '') return 'Erreur inconnue.';
    return String(e);
  }

  function booted() {
    return window.repeatBoot.booted === true;
  }

  function appEmpty() {
    var app = document.getElementById('app');
    return !app || !app.firstElementChild;
  }

  /** Retire service worker et caches puis recharge depuis le réseau. IndexedDB et localStorage ne sont pas touchés. */
  function repair() {
    var sw = navigator.serviceWorker && navigator.serviceWorker.getRegistrations
      ? navigator.serviceWorker.getRegistrations().then(function (regs) {
          return Promise.all(regs.map(function (r) { return r.unregister(); }));
        })
      : Promise.resolve();
    var cache = window.caches
      ? window.caches.keys().then(function (keys) {
          return Promise.all(keys.map(function (k) { return window.caches.delete(k); }));
        })
      : Promise.resolve();
    return Promise.all([sw.catch(function () {}), cache.catch(function () {})]).then(function () {
      location.reload();
    });
  }

  function button(label, primary, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.className = primary ? 'primary' : 'ghost';
    b.style.marginRight = '0.5rem';
    b.style.marginTop = '0.5rem';
    b.addEventListener('click', onClick);
    return b;
  }

  /** Affiche l'écran d'erreur, une seule fois, à la place de l'app. */
  function show(e) {
    if (document.getElementById('boot-crash')) return;
    var box = document.createElement('div');
    box.id = 'boot-crash';
    box.setAttribute('role', 'alert');
    box.style.cssText =
      'max-width:640px;margin:0 auto;padding:calc(env(safe-area-inset-top,0px) + 1.5rem) 1rem 2rem;' +
      'font-family:system-ui,-apple-system,sans-serif;line-height:1.45;';

    var h = document.createElement('h1');
    h.textContent = 'RepEAT ne peut pas s’afficher';
    h.style.fontSize = '1.3rem';
    var p = document.createElement('p');
    p.textContent =
      'Tes données restent enregistrées sur cet appareil et sur ton compte. Recharge d’abord ; si l’erreur revient, ' +
      'répare l’app (connexion requise) : elle se télécharge de nouveau, sans rien effacer.';
    var pre = document.createElement('pre');
    var meta = document.querySelector('meta[name="repeat-version"]');
    var version = meta ? 'RepEAT ' + meta.getAttribute('content') : 'RepEAT';
    pre.textContent = describe(e) + '\n' + version + ' · ' + navigator.userAgent;
    pre.style.cssText = 'white-space:pre-wrap;word-break:break-word;font-size:0.8rem;padding:0.75rem;' +
      'border-radius:8px;background:rgba(127,127,127,0.15);user-select:text;-webkit-user-select:text;';

    var reload = button('Recharger', true, function () { location.reload(); });
    var fix = button('Réparer l’app', false, function () {
      fix.disabled = true;
      fix.textContent = 'Réparation…';
      repair();
    });

    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(pre);
    box.appendChild(reload);
    box.appendChild(fix);
    var app = document.getElementById('app');
    if (app) app.style.display = 'none';
    document.body.appendChild(box);
  }

  function onError(e) {
    last = e;
    // Après le démarrage : seulement si l'app a disparu (sinon l'app affiche elle-même l'erreur).
    setTimeout(function () {
      if (booted() && appEmpty()) show(last);
    }, 0);
  }

  window.repeatBoot = { booted: false, show: show, repair: repair, describe: describe };

  window.addEventListener('error', function (ev) {
    // Script introuvable (après une mise à jour, hors ligne) : pas d'objet erreur. Autres ressources : sans effet.
    var target = ev.target;
    if (target && target !== window) {
      if (target.tagName === 'SCRIPT') onError(new Error('Fichier introuvable : ' + target.src));
      return;
    }
    onError(ev.error || ev.message);
  }, true);
  window.addEventListener('unhandledrejection', function (ev) { onError(ev.reason); });

  // Les modules s'exécutent en principe avant `load`. Erreur déjà vue : écran tout de suite ; sinon, délai de grâce
  // (module encore en attente) avant de conclure.
  window.addEventListener('load', function () {
    setTimeout(function () {
      if (booted()) return;
      if (last !== null) return show(last);
      setTimeout(function () {
        if (!booted()) show(last || new Error('L’app n’a pas démarré.'));
      }, 8000);
    }, 0);
  });
})();
