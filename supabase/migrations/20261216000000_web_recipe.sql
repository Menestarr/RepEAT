-- RepEAT v1.20 : import d'une recette depuis une page web (SPEC-v1.20.md §5).
--
-- `reel_sources` accepte la plateforme `web` : identifiant = empreinte SHA-256 (hexadécimal) du lien canonique de la
-- page, calculée par l'Edge Function. Contenu gardé : recette structurée ou texte de la page, nom du site, lien.
-- Contraintes élargies seulement : la fonction v1.18 continue de fonctionner entre la migration et son redéploiement.

alter table public.reel_sources drop constraint reel_sources_platform_check;
alter table public.reel_sources add constraint reel_sources_platform_check check (platform in ('instagram', 'tiktok', 'web'));

alter table public.reel_sources drop constraint reel_sources_code_check;
alter table public.reel_sources add constraint reel_sources_code_check check (
  (platform = 'instagram' and code ~ '^[A-Za-z0-9_-]{5,64}$')
  or (platform = 'tiktok' and code ~ '^[0-9]{10,25}$')
  or (platform = 'web' and code ~ '^[0-9a-f]{64}$')
);
