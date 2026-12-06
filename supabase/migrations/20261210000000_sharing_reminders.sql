-- RepEAT v1.11 : journées partagées dans le foyer, rappel de validation (SPEC-v1.11.md §3, §5, §6).
--
-- Codes d'erreur propres à l'app (SQLSTATE), suite de la migration 4 (traduits par src/cloud/householdErrors.ts) :
--   RPE15 période invalide (31 jours au plus)
--   RPE16 abonnement aux notifications invalide
--   RPE17 trop d'appareils abonnés (10 au plus)

-- ---------- Journées partagées (§3) ----------

/*
 * Consentement d'un membre au partage de ses journées avec son foyer. La clé étrangère vers household_members retire
 * le partage quand le membre quitte le foyer, en est retiré, ou supprime son compte.
 */
create table public.day_shares (
  user_id uuid primary key references auth.users (id) on delete cascade,
  household_id uuid not null,
  -- Version de la politique de confidentialité acceptée au moment du partage (AAAA-MM-JJ).
  consent_version text not null check (consent_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  shared_at timestamptz not null default now(),
  foreign key (household_id, user_id) references public.household_members (household_id, user_id) on delete cascade
);

create index day_shares_household on public.day_shares (household_id);

alter table public.day_shares enable row level security;
-- Aucune politique : lecture et écriture par les fonctions ci-dessous seulement.

/* Active (consentement à la version donnée) ou retire le partage de mes journées. Membre d'un foyer requis. */
create function public.set_day_sharing(enabled boolean, consent_version text) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  hid uuid;
  v text := set_day_sharing.consent_version;
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if enabled is not true then
    delete from public.day_shares where user_id = uid;
    return;
  end if;
  if v is null or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Version invalide.' using errcode = '22023';
  end if;
  begin
    perform v::date;
  exception when others then
    raise exception 'Version invalide.' using errcode = '22023';
  end;
  hid := public.my_household_id();
  if hid is null then
    raise exception 'Vous ne faites partie d''aucun foyer.' using errcode = 'RPE03';
  end if;
  insert into public.day_shares as d (user_id, household_id, consent_version) values (uid, hid, v)
  on conflict (user_id) do update
    set household_id = excluded.household_id, consent_version = excluded.consent_version, shared_at = now();
end;
$$;

/* Membres de mon foyer qui partagent leurs journées (moi compris). Aucune donnée de santé. */
create function public.household_day_sharing() returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select s.user_id from public.day_shares s
  where s.household_id = public.my_household_id()
  order by s.user_id
$$;

/*
 * Journées non supprimées des autres membres de mon foyer qui partagent, sur 31 jours au plus, si je partage moi-même
 * (réciprocité) ; aucune ligne sinon. Projection sans la cible de kcal (un objectif n'est jamais partagé) ni rien
 * d'autre que le menu.
 */
create function public.household_shared_days(from_date date, to_date date)
returns table (user_id uuid, data jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  hid uuid := public.my_household_id();
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if from_date is null or to_date is null or to_date < from_date or to_date - from_date > 30 then
    raise exception 'Période invalide : 31 jours au plus.' using errcode = 'RPE15';
  end if;
  if hid is null or not exists (select from public.day_shares s where s.user_id = uid and s.household_id = hid) then
    return;
  end if;
  return query
    select e.owner_id,
      jsonb_build_object('id', e.data -> 'id', 'date', e.data -> 'date', 'status', e.data -> 'status',
        'entries', e.data -> 'entries', 'created_at', e.data -> 'created_at', 'updated_at', e.data -> 'updated_at')
    from public.entities e
    join public.day_shares s on s.user_id = e.owner_id and s.household_id = hid
    where e.kind = 'days'
      and not e.deleted
      and e.owner_id <> uid
      and e.data ->> 'date' between to_char(from_date, 'YYYY-MM-DD') and to_char(to_date, 'YYYY-MM-DD')
    order by e.owner_id, e.data ->> 'date', e.updated_at desc;
end;
$$;

-- ---------- Rappel de validation (§5) ----------

create table public.push_subscriptions (
  -- Adresse du service de push de l'appareil : URL à capacité, propre à l'appareil.
  endpoint text primary key check (endpoint ~ '^https://[^[:space:]]+$' and char_length(endpoint) <= 1000),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Clé publique P-256 non compressée (65 octets) et secret d'authentification (16 octets), en base64url sans remplissage.
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  remind_at time not null check (extract(second from remind_at) = 0 and extract(minute from remind_at)::int % 15 = 0),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  -- Jour local du dernier rappel envoyé : un par jour au plus.
  last_sent_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index push_subscriptions_user on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
-- Aucune politique : accès par les fonctions ci-dessous seulement.

/* Abonnement de cet appareil (créé ou mis à jour). Endpoint déjà connu d'un autre compte : réattribué à l'appelant. */
create function public.save_push_subscription(endpoint text, p256dh text, auth text, remind_at time, time_zone text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  ep text := save_push_subscription.endpoint;
  tz text := save_push_subscription.time_zone;
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if ep is null or ep !~ '^https://[^[:space:]]+$' or char_length(ep) > 1000
     or save_push_subscription.p256dh is null or save_push_subscription.p256dh !~ '^[A-Za-z0-9_-]{87}$'
     or save_push_subscription.auth is null or save_push_subscription.auth !~ '^[A-Za-z0-9_-]{22}$'
     or remind_at is null or extract(second from remind_at) <> 0 or extract(minute from remind_at)::int % 15 <> 0
     or tz is null or char_length(tz) > 64 or not exists (select from pg_catalog.pg_timezone_names n where n.name = tz) then
    raise exception 'Abonnement invalide.' using errcode = 'RPE16';
  end if;
  -- Deux appareils qui s'abonnent en même temps ne dépassent pas la limite ensemble.
  perform pg_advisory_xact_lock(hashtextextended('push:' || uid::text, 0));
  if (select count(*) from public.push_subscriptions s where s.user_id = uid and s.endpoint <> ep) >= 10 then
    raise exception 'Trop d''appareils abonnés (10 au plus).' using errcode = 'RPE17';
  end if;
  insert into public.push_subscriptions as s (endpoint, user_id, p256dh, auth, remind_at, time_zone)
  values (ep, uid, save_push_subscription.p256dh, save_push_subscription.auth, remind_at, tz)
  on conflict on constraint push_subscriptions_pkey do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, remind_at = excluded.remind_at,
      time_zone = excluded.time_zone, updated_at = now(),
      last_sent_on = case when s.user_id = excluded.user_id then s.last_sent_on end;
end;
$$;

create function public.delete_push_subscription(endpoint text) returns void
language sql
volatile
security definer
set search_path = ''
as $$
  delete from public.push_subscriptions s where s.endpoint = delete_push_subscription.endpoint and s.user_id = auth.uid()
$$;

/* Réglage de l'abonnement de cet appareil s'il est à moi : { remind_at: 'HH:MM', time_zone }, sinon null. */
create function public.my_push_subscription(endpoint text) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('remind_at', to_char(s.remind_at, 'HH24:MI'), 'time_zone', s.time_zone)
  from public.push_subscriptions s
  where s.endpoint = my_push_subscription.endpoint and s.user_id = auth.uid()
$$;

/*
 * Rappels dus à l'instant `now_at` (service_role, Edge Function send-reminders) : pour chaque abonnement, jour local
 * dont l'heure de rappel est passée depuis moins de 3 h (la veille si l'heure de rappel est tardive), pas encore
 * rappelé, et dont la journée n'est pas validée sur le compte (journée la plus récemment modifiée à cette date).
 * Marqués envoyés dans la même instruction : deux exécutions concurrentes ne doublent pas l'envoi (la condition sur
 * last_sent_on est réévaluée après le verrou de ligne).
 */
create function public.claim_due_reminders(now_at timestamptz default now())
returns table (endpoint text, p256dh text, auth text)
language sql
volatile
security definer
set search_path = ''
as $$
  with local as (
    select s.endpoint as ep, s.user_id as uid, s.remind_at as ra, (now_at at time zone s.time_zone) as lt
    from public.push_subscriptions s
  ), dated as (
    select l.ep, l.uid, l.lt, l.ra,
      case
        when l.lt >= l.lt::date + l.ra then l.lt::date
        else l.lt::date - 1
      end as due
    from local l
  ), due as (
    select d.ep, d.due from dated d
    where d.lt >= d.due + d.ra
      and d.lt < d.due + d.ra + interval '3 hours'
      and coalesce((
        select e.data ->> 'status' from public.entities e
        where e.owner_id = d.uid and e.kind = 'days' and not e.deleted and e.data ->> 'date' = to_char(d.due, 'YYYY-MM-DD')
        order by e.updated_at desc, e.id desc
        limit 1
      ), 'draft') <> 'validated'
  )
  update public.push_subscriptions s set last_sent_on = due.due
  from due
  where s.endpoint = due.ep and (s.last_sent_on is null or s.last_sent_on < due.due)
  returning s.endpoint, s.p256dh, s.auth
$$;

/* Abonnement rejeté par le service de push (404, 410) : supprimé (service_role). */
create function public.drop_push_subscription(endpoint text) returns void
language sql
volatile
security definer
set search_path = ''
as $$
  delete from public.push_subscriptions s where s.endpoint = drop_push_subscription.endpoint
$$;

/*
 * Exécutée par pg_cron toutes les 15 min : appelle l'Edge Function send-reminders avec le secret partagé.
 * URL et secret lus dans Supabase Vault (reminders_url, reminders_secret, SPEC-v1.11.md §8) ; absents : rien.
 */
create function public.send_reminders_tick() returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  url text;
  secret text;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'reminders_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'reminders_secret';
  if url is null or secret is null then
    return;
  end if;
  perform net.http_post(
    url := url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-reminders-secret', secret),
    timeout_milliseconds := 30000
  );
end;
$$;

-- pg_cron, pg_net et Vault : fournis par Supabase. Absents (tests locaux) : pas de tâche planifiée.
-- Un échec de mise en place (droits, schéma imposé par l'extension) n'annule pas la migration : avertissement, puis
-- planification à la main (supabase/README.md, migration 6). cron.schedule remplace une tâche du même nom.
do $$
begin
  if exists (select from pg_available_extensions where name = 'pg_cron')
     and exists (select from pg_available_extensions where name = 'pg_net')
     and exists (select from pg_namespace where nspname = 'vault') then
    begin
      create extension if not exists pg_cron;
      begin
        create extension if not exists pg_net with schema extensions;
      exception when others then
        create extension if not exists pg_net;
      end;
      perform cron.schedule('repeat-send-reminders', '*/15 * * * *', 'select public.send_reminders_tick()');
    exception when others then
      raise warning 'Rappel de validation non planifié (%): %', sqlstate, sqlerrm;
    end;
  else
    raise warning 'pg_cron, pg_net ou Vault indisponible : rappel de validation non planifié.';
  end if;
end
$$;

-- ---------- Privilèges ----------

revoke all on table public.day_shares, public.push_subscriptions from public, anon, authenticated;
revoke all on function
  public.set_day_sharing(boolean, text), public.household_day_sharing(), public.household_shared_days(date, date),
  public.save_push_subscription(text, text, text, time, text), public.delete_push_subscription(text),
  public.my_push_subscription(text), public.claim_due_reminders(timestamptz), public.drop_push_subscription(text),
  public.send_reminders_tick()
  from public, anon, authenticated;

grant execute on function
  public.set_day_sharing(boolean, text), public.household_day_sharing(), public.household_shared_days(date, date),
  public.save_push_subscription(text, text, text, time, text), public.delete_push_subscription(text),
  public.my_push_subscription(text)
  to authenticated;
grant execute on function public.claim_due_reminders(timestamptz), public.drop_push_subscription(text) to service_role;
