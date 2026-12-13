-- RepEAT v1.20.1 : import depuis un lien (vidéo ou page web) réservé à une liste de comptes (SPEC-v1.17.md §11).
--
-- Les appels au service de récupération et au modèle sont payés par l'exploitant : seuls les comptes de la liste
-- peuvent importer. Gestion à la main dans le SQL Editor (supabase/README.md § 4 bis). L'Edge Function `reel-recipe`
-- la lit avec service_role ; l'app demande seulement si le compte connecté en fait partie.

create table public.reel_allowlist (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Repère libre pour l'exploitant (« moi », « Léa »), jamais montré dans l'app.
  note text not null default '' check (length(note) <= 200),
  added_at timestamptz not null default now()
);

alter table public.reel_allowlist enable row level security;

revoke all on table public.reel_allowlist from public, anon, authenticated;
grant select, insert, update, delete on table public.reel_allowlist to service_role;

/* Le compte connecté peut-il importer un reel ? Ne révèle rien d'autre de la liste. */
create function public.reel_import_allowed() returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select from public.reel_allowlist where user_id = auth.uid())
$$;

revoke all on function public.reel_import_allowed() from public, anon, authenticated;
grant execute on function public.reel_import_allowed() to authenticated;
