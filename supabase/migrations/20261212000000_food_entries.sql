-- RepEAT v1.15 : aliments seuls dans la journée (SPEC-v1.15.md §5).
--
-- Une journée ou un modèle peut contenir une entrée « aliment seul » ({ food, meal? }), sans recette. Une app v1.14
-- rejette ces entités à la lecture et garderait sa copie antérieure de la journée : en la réenregistrant, elle
-- effacerait l'aliment (dernière écriture gagnante). Elle ne peut donc plus envoyer (RPE18, migration 7).
--
-- Rien d'autre ne change : le contenu des entités reste du jsonb validé par le client.

create or replace function public.min_client_format() returns integer
language sql
immutable
set search_path = ''
as $$
  select 3
$$;
