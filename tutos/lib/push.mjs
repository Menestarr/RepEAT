// Notifications simulées pour le tuto du rappel : le navigateur de capture bloque les service workers et n'a pas de
// service de push. Le script remplace navigator.serviceWorker (registration avec pushManager), Notification
// (permission « default » puis demande affichée dans la page) et dessine la bannière de notification à l'heure du rappel.

/**
 * Script injecté dans l'app (addInitScript). `o.title`, `o.body` : texte de la notification ; `o.url` : route ouverte au
 * toucher. La bannière part à l'heure enregistrée par save_push_subscription (`window.__remindAt`, « HH:MM »).
 */
export const pushScript = (o) => {
  if (!location.pathname.startsWith('/RepEAT/')) return;
  const bytes = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + seed) & 255).buffer;
  let sub = null;
  let permission = 'default';

  const css = `
    .__ask{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;background:rgba(0,0,0,.28);font-family:system-ui,-apple-system,sans-serif}
    .__ask>div{width:270px;border-radius:14px;overflow:hidden;background:rgba(242,242,247,.97);color:#111;text-align:center;box-shadow:0 12px 40px rgba(0,0,0,.25)}
    .__ask p{margin:0;padding:18px 16px 4px;font-weight:600;font-size:17px;line-height:1.3}
    .__ask small{display:block;padding:0 16px 16px;font-size:13px;line-height:1.35;color:#333}
    .__ask .b{display:grid;grid-template-columns:1fr 1fr;border-top:.5px solid rgba(60,60,67,.3)}
    .__ask button{all:unset;padding:11px 0;font-size:17px;color:#0a7aff;cursor:pointer}
    .__ask button+button{border-left:.5px solid rgba(60,60,67,.3);font-weight:600}
    .__note{position:fixed;left:8px;right:8px;top:8px;z-index:2147483647;display:flex;gap:10px;align-items:center;padding:12px 14px;border-radius:20px;background:rgba(250,250,250,.86);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);box-shadow:0 10px 30px rgba(0,0,0,.18);font-family:system-ui,-apple-system,sans-serif;color:#111;cursor:pointer}
    .__note img{width:38px;height:38px;border-radius:9px;flex:none}
    .__note div{flex:1;min-width:0}
    .__note b{display:flex;justify-content:space-between;font-size:15px}
    .__note b span{font-weight:400;font-size:13px;color:#666}
    .__note p{margin:2px 0 0;font-size:15px;line-height:1.3}`;
  addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style');
    s.textContent = css;
    document.head.append(s);
  });

  function ask() {
    return new Promise((done) => {
      const el = document.createElement('div');
      el.className = '__ask';
      el.innerHTML = `<div role="alertdialog" aria-label="Autoriser les notifications"><p>« RepEAT » souhaite vous envoyer des notifications</p><small>Elles peuvent inclure des alertes, des sons et des pastilles d’icônes.</small><div class="b"><button>Refuser</button><button>Autoriser</button></div></div>`;
      document.body.append(el);
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
      el.firstElementChild.animate([{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1.15)' });
      el.querySelectorAll('button').forEach((b, i) =>
        b.addEventListener('click', () => {
          el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' }).onfinish = () => el.remove();
          done(i === 1 ? 'granted' : 'denied');
        }),
      );
    });
  }

  function banner() {
    const el = document.createElement('div');
    el.className = '__note';
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `Notification ${o.title}`);
    const icon = document.querySelector('link[rel="apple-touch-icon"]')?.href ?? document.querySelector('link[rel~="icon"]')?.href ?? '';
    el.innerHTML = `<img alt="" src="${icon}"><div><b>${o.title}<span>maintenant</span></b><p>${o.body}</p></div>`;
    el.addEventListener('click', () => {
      el.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-130%)', opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' }).onfinish = () => el.remove();
      location.hash = o.url;
    });
    document.body.append(el);
    el.animate([{ transform: 'translateY(-130%)' }, { transform: 'translateY(0)' }], { duration: 520, easing: 'cubic-bezier(.2,.9,.25,1.1)' });
  }

  function arm() {
    const [h, m] = String(window.__remindAt ?? '').split(':').map(Number);
    if (!Number.isFinite(h)) return;
    const at = new Date();
    at.setHours(h, m, 0, 0);
    const wait = at.getTime() - Date.now();
    if (wait >= 0) setTimeout(() => sub && banner(), wait);
  }
  window.__armReminder = arm;

  const registration = {
    scope: location.origin + '/RepEAT/',
    update: async () => {},
    pushManager: {
      getSubscription: async () => sub,
      subscribe: async (opts) => {
        sub = {
          endpoint: 'https://push.example.invalid/send/demo-device',
          options: { userVisibleOnly: true, applicationServerKey: opts.applicationServerKey.buffer ?? opts.applicationServerKey },
          getKey: (k) => (k === 'p256dh' ? bytes(65, 4) : bytes(16, 9)),
          unsubscribe: async () => ((sub = null), true),
        };
        return sub;
      },
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      ready: Promise.resolve(registration),
      controller: null,
      register: async () => registration,
      getRegistration: async () => registration,
      getRegistrations: async () => [registration],
    }),
  });
  if (!('PushManager' in window)) window.PushManager = function PushManager() {};
  const N = function Notification() {};
  Object.defineProperty(N, 'permission', { get: () => permission });
  N.requestPermission = async () => (permission = permission === 'default' ? await ask() : permission);
  window.Notification = N;
};
