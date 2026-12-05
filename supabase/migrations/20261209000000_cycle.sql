-- RepEAT v1.9 : suivi du cycle menstruel (SPEC-v1.9.md §3).
-- Deux types d'entités personnelles : cycleSettings (durée du cycle, consentement) et periods (débuts de règles).
-- Jamais partagées dans un foyer : le déclencheur entities_before_write refuse déjà tout type hors catalogue
-- sous un propriétaire foyer (RPE09, migration 2). Aucune nouvelle fonction ni nouveau droit.

alter table public.entities drop constraint entities_kind;
alter table public.entities add constraint entities_kind check (
  kind in ('foods', 'recipes', 'recipeVersions', 'phases', 'days', 'templates', 'cycleSettings', 'periods')
);
