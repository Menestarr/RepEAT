-- RepEAT v1.18 : import d'une recette depuis une vidéo TikTok (SPEC-v1.18.md §4).
--
-- `reel_sources` : la clé devient (plateforme, identifiant) ; les lignes existantes sont des publications Instagram.
-- `reel_aliases` : lien court TikTok (vm.tiktok.com/<code>, tiktok.com/t/<code>) → vidéo, pour consulter le cache sans
-- appel au service de récupération quand le même lien court revient. Mêmes règles d'accès que la migration 10 :
-- service_role seul.
--
-- Déploiement : la fonction reel-recipe v1.17 lit la colonne `shortcode` ; entre cette migration et le déploiement de
-- la fonction v1.18 (étapes suivantes du même workflow), ses appels échouent (500, à réessayer).

-- ---------- Cache des publications ----------

alter table public.reel_sources rename column shortcode to code;
alter table public.reel_sources drop constraint reel_sources_shortcode_check;
alter table public.reel_sources add column platform text not null default 'instagram';
alter table public.reel_sources alter column platform drop default;
alter table public.reel_sources drop constraint reel_sources_pkey;
alter table public.reel_sources add constraint reel_sources_pkey primary key (platform, code);
alter table public.reel_sources add constraint reel_sources_platform_check check (platform in ('instagram', 'tiktok'));
-- Code Instagram (forme de parseReelLink) ; identifiant TikTok numérique, gardé en texte (19 chiffres > 2^53).
alter table public.reel_sources add constraint reel_sources_code_check check (
  (platform = 'instagram' and code ~ '^[A-Za-z0-9_-]{5,64}$')
  or (platform = 'tiktok' and code ~ '^[0-9]{10,25}$')
);

-- ---------- Liens courts ----------
-- Clé `vm:<code>`, `vt:<code>` (sous-domaines) ou `t:<code>` (tiktok.com/t/). Supprimée avec la publication du cache
-- (purge à 30 jours) : un lien court revenu ensuite repasse par le service.

create table public.reel_aliases (
  alias text primary key check (alias ~ '^(vm|vt|t):[A-Za-z0-9_-]{5,32}$'),
  platform text not null check (platform = 'tiktok'),
  code text not null,
  resolved_at timestamptz not null default now(),
  foreign key (platform, code) references public.reel_sources (platform, code) on delete cascade
);

-- Suppressions en cascade depuis reel_sources.
create index reel_aliases_target on public.reel_aliases (platform, code);

alter table public.reel_aliases enable row level security;

-- ---------- Privilèges ----------

revoke all on table public.reel_aliases from public, anon, authenticated;
grant select, insert, update, delete on table public.reel_aliases to service_role;
