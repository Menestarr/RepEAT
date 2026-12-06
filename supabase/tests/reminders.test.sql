-- Rappel de validation (migration 6) : abonnements (validation, réattribution, limite, droits), rappels dus
-- (fenêtre de 3 h, fuseau, veille après minuit, journée validée ou non, une fois par jour), suppression.
begin;

create function pg_temp.key(n int) returns text language sql as $$ select repeat(chr(65 + n), 86) || 'A' $$;
create function pg_temp.sec(n int) returns text language sql as $$ select repeat(chr(97 + n), 21) || 'a' $$;
grant execute on function pg_temp.key(int), pg_temp.sec(int) to authenticated;
create function pg_temp.uid(name text) returns uuid language sql as $$ select id from tests.ids where tests.ids.name = uid.name $$;
grant execute on function pg_temp.uid(text) to authenticated;

-- ---------- Abonnements ----------

select tests.act_as('alice');
select public.save_push_subscription('https://push.example/a1', pg_temp.key(0), pg_temp.sec(0), '21:00', 'Europe/Paris');
select tests.check(public.my_push_subscription('https://push.example/a1') = '{"remind_at": "21:00", "time_zone": "Europe/Paris"}',
  'abonnement relu');
-- Mise à jour de l'heure et du fuseau.
select public.save_push_subscription('https://push.example/a1', pg_temp.key(0), pg_temp.sec(0), '20:45', 'America/New_York');
select tests.check(public.my_push_subscription('https://push.example/a1') ->> 'remind_at' = '20:45', 'heure modifiée');
-- Validation.
select tests.expect_error($$select public.save_push_subscription('http://push.example/x', pg_temp.key(0), pg_temp.sec(0), '21:00', 'Europe/Paris')$$, 'RPE16');
select tests.expect_error($$select public.save_push_subscription('https://push.example/x y', pg_temp.key(0), pg_temp.sec(0), '21:00', 'Europe/Paris')$$, 'RPE16');
select tests.expect_error(format('select public.save_push_subscription(%L, pg_temp.key(0), pg_temp.sec(0), %L, %L)',
  'https://push.example/' || repeat('x', 1000), '21:00', 'Europe/Paris'), 'RPE16');
select tests.expect_error($$select public.save_push_subscription('https://push.example/x', 'court', pg_temp.sec(0), '21:00', 'Europe/Paris')$$, 'RPE16');
select tests.expect_error($$select public.save_push_subscription('https://push.example/x', pg_temp.key(0), 'a+b/', '21:00', 'Europe/Paris')$$, 'RPE16');
select tests.expect_error($$select public.save_push_subscription('https://push.example/x', pg_temp.key(0), pg_temp.sec(0), '21:10', 'Europe/Paris')$$, 'RPE16');
select tests.expect_error($$select public.save_push_subscription('https://push.example/x', pg_temp.key(0), pg_temp.sec(0), '21:00:30', 'Europe/Paris')$$, 'RPE16');
select tests.expect_error($$select public.save_push_subscription('https://push.example/x', pg_temp.key(0), pg_temp.sec(0), '21:00', 'Mars/Olympus')$$, 'RPE16');
select tests.expect_error($$select public.save_push_subscription('https://push.example/x', pg_temp.key(0), pg_temp.sec(0), null, 'Europe/Paris')$$, 'RPE16');
-- Accès direct refusé.
select tests.expect_error('select * from public.push_subscriptions', '42501');
select tests.expect_error($$delete from public.push_subscriptions$$, '42501');
select tests.expect_error($$select * from public.claim_due_reminders()$$, '42501');
select tests.expect_error($$select public.drop_push_subscription('https://push.example/a1')$$, '42501');
select tests.expect_error($$select public.send_reminders_tick()$$, '42501');
-- Limite : 10 appareils.
select public.save_push_subscription('https://push.example/a' || i, pg_temp.key(0), pg_temp.sec(0), '21:00', 'Europe/Paris')
from generate_series(2, 10) i;
select tests.expect_error($$select public.save_push_subscription('https://push.example/a11', pg_temp.key(0), pg_temp.sec(0), '21:00', 'Europe/Paris')$$, 'RPE17');
-- Un appareil déjà abonné se met à jour malgré la limite.
select public.save_push_subscription('https://push.example/a10', pg_temp.key(1), pg_temp.sec(1), '21:15', 'Europe/Paris');
select public.delete_push_subscription('https://push.example/a' || i) from generate_series(2, 10) i;
reset role;

-- Bob ne voit ni ne supprime l'abonnement d'alice ; le même appareil passé à bob lui est réattribué.
select tests.act_as('bob');
select tests.check(public.my_push_subscription('https://push.example/a1') is null, 'bob ne lit pas l''abonnement d''alice');
select public.delete_push_subscription('https://push.example/a1');
reset role;
select tests.check(exists (select from public.push_subscriptions where endpoint = 'https://push.example/a1'), 'toujours là');
update public.push_subscriptions set last_sent_on = '2026-03-01' where endpoint = 'https://push.example/a1';
select tests.act_as('bob');
select public.save_push_subscription('https://push.example/a1', pg_temp.key(2), pg_temp.sec(2), '21:00', 'Europe/Paris');
reset role;
select tests.check((select user_id = pg_temp.uid('bob') and last_sent_on is null and p256dh = pg_temp.key(2)
  from public.push_subscriptions where endpoint = 'https://push.example/a1'), 'réattribué à bob, dernier envoi oublié');

-- Anonyme.
select tests.act_as(null);
select tests.expect_error($$select public.save_push_subscription('https://push.example/z', pg_temp.key(0), pg_temp.sec(0), '21:00', 'Europe/Paris')$$, '42501');
reset role;

-- ---------- Rappels dus ----------

delete from public.push_subscriptions;
insert into public.push_subscriptions (endpoint, user_id, p256dh, auth, remind_at, time_zone) values
  ('https://push.example/paris', pg_temp.uid('alice'), pg_temp.key(0), pg_temp.sec(0), '21:00', 'Europe/Paris'),
  ('https://push.example/ny', pg_temp.uid('bob'), pg_temp.key(1), pg_temp.sec(1), '21:00', 'America/New_York'),
  ('https://push.example/late', pg_temp.uid('carol'), pg_temp.key(2), pg_temp.sec(2), '23:30', 'Europe/Paris');

-- service_role exécute les fonctions de l'Edge Function, sans accès direct à la table.
set local role service_role;
select tests.check((select count(*) from public.claim_due_reminders('2026-03-10T19:00:00Z')) = 0, 'service_role : claim');
select tests.expect_error('select * from public.push_subscriptions', '42501');
reset role;
-- 2026-03-10 19:59 UTC = 20:59 à Paris : rien.
select tests.check((select count(*) from public.claim_due_reminders('2026-03-10T19:59:00Z')) = 0, 'avant l''heure : rien');
-- 20:00 UTC = 21:00 à Paris : alice ; New York (15:00) : rien.
select tests.check((select array_agg(endpoint) from public.claim_due_reminders('2026-03-10T20:00:00Z')) = array['https://push.example/paris'],
  'à l''heure à Paris');
select tests.check((select count(*) from public.claim_due_reminders('2026-03-10T20:15:00Z')) = 0, 'une fois par jour');
select tests.check((select last_sent_on from public.push_subscriptions where endpoint = 'https://push.example/paris') = '2026-03-10',
  'jour local noté');
-- Carol, 23:30 à Paris : due jusqu'à 02:30 le lendemain ; rappel envoyé après minuit pour la veille.
select tests.check((select array_agg(endpoint) from public.claim_due_reminders('2026-03-10T23:15:00Z')) = array['https://push.example/late'],
  'rappel tardif après minuit, pour la veille');
select tests.check((select last_sent_on from public.push_subscriptions where endpoint = 'https://push.example/late') = '2026-03-10',
  'veille notée');
-- Fenêtre dépassée (plus de 3 h) : rien ce jour-là. New York, 2026-03-11 02:00 UTC = 22:00 la veille : dû (fenêtre).
select tests.check((select array_agg(endpoint) from public.claim_due_reminders('2026-03-11T02:00:00Z')) = array['https://push.example/ny'],
  'New York dans sa fenêtre');
update public.push_subscriptions set last_sent_on = null where endpoint = 'https://push.example/ny';
select tests.check((select count(*) from public.claim_due_reminders('2026-03-11T04:00:00Z')) = 0, 'au-delà de 3 h : rien');

-- Journée validée : pas de rappel ; brouillon : rappel ; doublon de date : la plus récente compte.
select tests.act_as('alice');
select public.push_entities(jsonb_build_array(
  tests.entity('days', '80000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z',
    '{"date": "2026-03-11", "status": "validated", "kcal_target_snapshot": 1900, "entries": []}'),
  tests.entity('days', '80000000-0000-4000-8000-000000000002', '2026-01-02T00:00:00.000Z',
    '{"date": "2026-03-12", "status": "validated", "kcal_target_snapshot": 1900, "entries": []}'),
  tests.entity('days', '80000000-0000-4000-8000-000000000003', '2026-01-03T00:00:00.000Z',
    '{"date": "2026-03-12", "status": "draft", "kcal_target_snapshot": 1900, "entries": []}'),
  tests.entity('days', '80000000-0000-4000-8000-000000000004', '2026-01-02T00:00:00.000Z',
    '{"date": "2026-03-13", "status": "validated", "kcal_target_snapshot": 1900, "entries": [], "deleted_at": "2026-01-02T00:00:00.000Z"}')));
reset role;
select tests.check((select count(*) from public.claim_due_reminders('2026-03-11T20:00:00Z')) = 0, 'journée validée : pas de rappel');
select tests.check((select count(*) from public.claim_due_reminders('2026-03-12T20:00:00Z')) = 1, 'doublon : le brouillon plus récent compte');
select tests.check((select count(*) from public.claim_due_reminders('2026-03-13T20:00:00Z')) = 1, 'journée validée supprimée : rappel');
-- Rejet par le service de push : abonnement supprimé.
select public.drop_push_subscription('https://push.example/paris');
select tests.check(not exists (select from public.push_subscriptions where endpoint = 'https://push.example/paris'), 'abonnement supprimé');

-- Compte supprimé : abonnements supprimés.
select tests.act_as('bob');
select public.delete_account();
reset role;
select tests.check(not exists (select from public.push_subscriptions where user_id = pg_temp.uid('bob')), 'suppression du compte');

commit;
