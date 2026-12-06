/**
 * Edge Function `send-reminders` (SPEC-v1.11.md §5.3) : appelée toutes les 15 min par pg_cron (pg_net), avec le secret
 * partagé `x-reminders-secret`. Réclame les rappels dus (claim_due_reminders, marqués envoyés dans la même instruction),
 * envoie chaque notification chiffrée, supprime les abonnements expirés (404, 410). Runtime Deno, déployée avec
 * --no-verify-jwt (pas de JWT dans l'appel de pg_net ; le secret partagé en tient lieu).
 *
 * Variables : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (fournies par Supabase), REMINDERS_SECRET, VAPID_PUBLIC_KEY,
 * VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: ou https:).
 * Journaux : nombres seulement, jamais d'endpoint ni d'identifiant.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { safeEqual, sendPush, type PushMessage, type PushResult } from './webpush.ts';

const env = (k: string) => Deno.env.get(k)?.trim() ?? '';
const secret = env('REMINDERS_SECRET');
const vapid = { publicKey: env('VAPID_PUBLIC_KEY'), privateKey: env('VAPID_PRIVATE_KEY'), subject: env('VAPID_SUBJECT') };
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const MESSAGE: PushMessage = { title: 'RepEAT', body: 'Pense à valider ta journée.', url: '#/jour' };
/** Envois simultanés au plus. */
const CONCURRENCY = 10;

type Due = { endpoint: string; p256dh: string; auth: string };

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function deliver(sub: Due): Promise<PushResult> {
  try {
    const res = await sendPush(sub, MESSAGE, vapid);
    if (res === 'gone') {
      const { error } = await admin.rpc('drop_push_subscription', { endpoint: sub.endpoint });
      if (error) console.error(JSON.stringify({ step: 'drop', code: error.code }));
    }
    return res;
  } catch {
    return 'failed';
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (!secret || !safeEqual(req.headers.get('x-reminders-secret') ?? '', secret)) return json({ error: 'unauthorized' }, 401);
  if (!vapid.publicKey || !vapid.privateKey || !/^(mailto:|https:)/.test(vapid.subject)) {
    console.error(JSON.stringify({ step: 'config', error: 'VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY ou VAPID_SUBJECT manquant' }));
    return json({ error: 'config' }, 500);
  }

  const { data, error } = await admin.rpc('claim_due_reminders');
  if (error) {
    console.error(JSON.stringify({ step: 'claim', code: error.code }));
    return json({ error: 'claim' }, 500);
  }
  const due = (data ?? []) as Due[];
  const counts: Record<PushResult, number> = { sent: 0, gone: 0, failed: 0 };
  for (let i = 0; i < due.length; i += CONCURRENCY) {
    for (const r of await Promise.all(due.slice(i, i + CONCURRENCY).map(deliver))) counts[r]++;
  }
  console.log(JSON.stringify({ due: due.length, ...counts }));
  return json(counts, 200);
});
