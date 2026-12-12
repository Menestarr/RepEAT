-- RepEAT v1.16 : quantités saisies d'une entrée de recette du jour (SPEC-v1.16.md §6).
--
-- Une app v1.15 ne connaît pas RecipeEntry.quantities : elle le retirerait d'une journée qu'elle réenregistre (copie
-- explicite des champs connus). Format minimal des données du client relevé à 4 (refus RPE18, migration 7).

/* create or replace : propriétaire et droits de la migration 7 conservés. */
create or replace function public.min_client_format() returns integer
language sql
immutable
set search_path = ''
as $$
  select 4
$$;
