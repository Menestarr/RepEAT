-- v1.20 (migration 12) : pages web dans le cache des publications ; accès réservé à service_role.

begin;

-- Clients de l'API : aucun accès au cache, page web comprise.
select tests.act_as('alice');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('web', repeat('a', 64), '{}')$$, '42501');
reset role;

set local role service_role;
insert into public.reel_sources (platform, code, source) values
  ('web', '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', '{"caption": "Recette structurée", "owner": "Marmiton"}'),
  ('instagram', 'DEq_0ZrItcA', '{}'),
  ('tiktok', '7301234567890123456', '{}');
-- Empreinte : 64 caractères hexadécimaux en minuscules.
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('web', repeat('A', 64), '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('web', repeat('a', 63), '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('web', 'https://www.marmiton.org/recettes/x.aspx', '{}')$$, '23514');
-- Identifiants des autres plateformes inchangés.
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('instagram', repeat('a', 65), '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('tiktok', repeat('a', 64), '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('youtube', 'DEq_0ZrItcA', '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('web', '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', '{}')$$, '23505');
-- Une page web n'a pas de lien court.
select tests.expect_error($$insert into public.reel_aliases (alias, platform, code) values ('vm:ZMabc123', 'web', '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08')$$, '23514');
select tests.check((select count(*) from public.reel_sources) = 3, 'trois plateformes dans le cache');
reset role;

rollback;
