-- RepEAT v1.17 : import d'une recette depuis un reel Instagram (SPEC-v1.17.md §4).
--
-- Deux tables réservées à l'Edge Function `reel-recipe` (service_role, qui contourne RLS) ; RLS sans politique :
-- aucun accès pour anon ni authenticated. Rien ne change pour la synchronisation (format du client inchangé).

-- ---------- Cache des publications ----------
-- Contenu public d'une publication, tel que renvoyé par le service de récupération : légende, compte, adresses
-- signées des médias (valables quelques heures). Partagé par tous les comptes : seul le serveur l'écrit, à partir du
-- service, jamais à partir de ce qu'envoie un client. Aucun lien avec l'utilisateur qui l'a demandé.

create table public.reel_sources (
  shortcode text primary key check (shortcode ~ '^[A-Za-z0-9_-]{5,64}$'),
  source jsonb not null check (jsonb_typeof(source) = 'object'),
  fetched_at timestamptz not null default now()
);

-- Purge des lignes anciennes (fetched_at < now() - 30 jours), faite par la fonction à chaque écriture.
create index reel_sources_fetched_at on public.reel_sources (fetched_at);

-- ---------- Limite par utilisateur ----------
-- Une ligne par appel payant : `source` (service de récupération), `analyze` (modèle). Fenêtre glissante de 24 h.

create table public.reel_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('source', 'video', 'analyze')),
  at timestamptz not null default now()
);

create index reel_usage_user_kind_at on public.reel_usage (user_id, kind, at);
-- Purge des compteurs de plus de 24 h à chaque appel.
create index reel_usage_at on public.reel_usage (at);

alter table public.reel_sources enable row level security;
alter table public.reel_usage enable row level security;

-- ---------- Privilèges ----------

revoke all on table public.reel_sources, public.reel_usage from public, anon, authenticated;
revoke all on sequence public.reel_usage_id_seq from public, anon, authenticated;

grant select, insert, update, delete on table public.reel_sources, public.reel_usage to service_role;
grant usage on sequence public.reel_usage_id_seq to service_role;
