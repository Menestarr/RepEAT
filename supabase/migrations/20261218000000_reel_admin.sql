-- RepEAT v1.21 : administration de la liste des comptes autorisés à importer depuis un lien (SPEC-v1.21.md §3).
--
-- Trois fonctions appelées par l'Edge Function `reel-admin` (service_role) après vérification de l'administrateur
-- (secret ADMIN_EMAILS). Elles lisent auth.users (adresse ↔ compte), que l'API n'expose pas : security definer,
-- search_path vide, exécutables par service_role seulement.

/* Comptes de la liste, avec leur adresse, du plus ancien au plus récent. */
create function public.reel_admin_list()
returns table (email text, note text, added_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select u.email::text, a.note, a.added_at
  from public.reel_allowlist a
  join auth.users u on u.id = a.user_id
  order by a.added_at, u.email
$$;

/* Ajout par adresse (casse ignorée) : 'added', 'exists' (déjà dans la liste) ou 'unknown' (aucun compte). */
create function public.reel_admin_grant(p_email text, p_note text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid;
begin
  select id into uid from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if uid is null then
    return 'unknown';
  end if;
  insert into public.reel_allowlist (user_id, note) values (uid, coalesce(p_note, ''))
  on conflict (user_id) do nothing;
  return case when found then 'added' else 'exists' end;
end
$$;

/* Retrait par adresse : vrai si une ligne a été supprimée. */
create function public.reel_admin_revoke(p_email text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.reel_allowlist a
  using auth.users u
  where u.id = a.user_id and lower(u.email) = lower(trim(p_email));
  return found;
end
$$;

revoke all on function public.reel_admin_list(), public.reel_admin_grant(text, text), public.reel_admin_revoke(text)
  from public, anon, authenticated;
grant execute on function public.reel_admin_list(), public.reel_admin_grant(text, text), public.reel_admin_revoke(text)
  to service_role;
