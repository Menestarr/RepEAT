-- RepEAT : retrait d'un membre du foyer, invitations en attente annulées.
--
-- Tout membre peut créer une invitation (24 h, usage unique). Sans cette annulation, un membre retiré revenait seul avec
-- un code créé ou vu avant son retrait, sans que le propriétaire puisse l'en empêcher avant l'expiration.

/*
 * Identique à la migration 2, plus l'annulation de toutes les invitations non utilisées du foyer (le membre retiré peut
 * connaître celles des autres). skip locked : join_household verrouille l'invitation puis le foyer, l'ordre inverse
 * d'ici ; une invitation verrouillée est en train d'être utilisée par un autre compte (l'appelant retiré, encore
 * membre jusqu'à la fin de cette transaction, est refusé avant ce verrou : RPE02).
 */
create or replace function public.remove_member(member uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  h record;
begin
  select * into h from public.lock_my_household();
  if h.role <> 'owner' then
    raise exception 'Réservé au propriétaire du foyer.' using errcode = 'RPE04';
  end if;
  if member is not distinct from auth.uid() then
    raise exception 'Pour partir vous-même, quittez le foyer.' using errcode = 'RPE10';
  end if;
  delete from public.household_members where household_id = h.hid and user_id = member;
  if not found then
    raise exception 'Ce compte ne fait pas partie du foyer.' using errcode = 'RPE10';
  end if;
  delete from public.household_invites where code_hash in (
    select i.code_hash from public.household_invites i
    where i.household_id = h.hid and i.used_at is null
    for update skip locked);
end;
$$;

-- Droits inchangés par « create or replace » ; répétés pour que la migration se lise seule.
revoke all on function public.remove_member(uuid) from public, anon, authenticated;
grant execute on function public.remove_member(uuid) to authenticated;
