-- RepEAT v1.21 : lignes libres d'une entrée à quantités saisies (SPEC-v1.21.md §6).
--
-- Une app v1.16 à v1.20 ne connaît pas RecipeEntry.free : elle le retirerait d'une journée qu'elle réenregistre (copie
-- explicite des champs connus), et toutes les lignes deviendraient figées. Format minimal des données du client relevé
-- à 5 (refus RPE18, migration 7).

/* create or replace : propriétaire et droits de la migration 7 conservés. */
create or replace function public.min_client_format() returns integer
language sql
immutable
set search_path = ''
as $$
  select 5
$$;
