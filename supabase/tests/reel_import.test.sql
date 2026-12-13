-- migrations avant : 20261215000000
-- v1.17 (migration 10) : cache des publications et limite de l'import de reel, réservés à service_role. Schéma de la
-- migration 10 (la 11 renomme `shortcode` : reel_tiktok.test.sql).
begin;

-- Clients de l'API : aucun accès.
select tests.act_as('alice');
select tests.expect_error('select * from public.reel_sources', '42501');
select tests.expect_error('select * from public.reel_usage', '42501');
select tests.expect_error($$insert into public.reel_usage (user_id, kind) values (auth.uid(), 'source')$$, '42501');
reset role;
select tests.act_as(null);
select tests.expect_error('select * from public.reel_sources', '42501');
reset role;

-- service_role : lecture et écriture.
set local role service_role;
insert into public.reel_sources (shortcode, source) values ('DEq_0ZrItcA', '{"caption": "Pâtes au poulet"}');
insert into public.reel_usage (user_id, kind) select id, 'source' from tests.ids where name in ('alice', 'bob');
insert into public.reel_usage (user_id, kind) select id, k from tests.ids, unnest(array['video', 'analyze']) k where name = 'alice';
select tests.check((select count(*) from public.reel_usage) = 4, 'service_role écrit l''usage');
select tests.expect_error($$insert into public.reel_sources (shortcode, source) values ('a/b', '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (shortcode, source) values ('ABCDEF', '[]')$$, '23514');
select tests.expect_error(
  $$insert into public.reel_usage (user_id, kind) select id, 'autre' from tests.ids where name = 'alice'$$, '23514');
reset role;

-- Suppression du compte : son usage part en cascade, le cache (sans lien avec lui) reste.
select tests.act_as('alice');
select public.delete_account();
reset role;
select tests.check(
  (select count(*) from public.reel_usage) = 1
    and (select user_id from public.reel_usage) = (select id from tests.ids where name = 'bob'),
  'usage de l''import d''alice supprimé en cascade');
select tests.check((select count(*) from public.reel_sources) = 1, 'cache des publications conservé');

rollback;
