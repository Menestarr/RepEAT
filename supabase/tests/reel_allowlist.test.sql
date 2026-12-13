-- v1.20.1 (migration 13) : liste des comptes autorisés à importer depuis un lien.
begin;

-- Clients de l'API : la table est fermée ; la fonction ne répond que pour soi.
select tests.act_as('alice');
select tests.expect_error('select * from public.reel_allowlist', '42501');
select tests.expect_error($$insert into public.reel_allowlist (user_id) values (auth.uid())$$, '42501');
select tests.check(not public.reel_import_allowed(), 'alice hors liste : refus');
reset role;
select tests.act_as(null);
select tests.expect_error('select public.reel_import_allowed()', '42501');
reset role;

-- Ajout par l'exploitant (service_role, ou SQL Editor).
set local role service_role;
insert into public.reel_allowlist (user_id, note) select id, 'alice' from tests.ids where name = 'alice';
select tests.expect_error($$insert into public.reel_allowlist (user_id, note) select id, repeat('x', 201) from tests.ids where name = 'bob'$$, '23514');
reset role;

select tests.act_as('alice');
select tests.check(public.reel_import_allowed(), 'alice dans la liste : autorisée');
reset role;
select tests.act_as('bob');
select tests.check(not public.reel_import_allowed(), 'bob hors liste : refus');
reset role;

-- Suppression du compte : sa ligne part en cascade.
select tests.act_as('alice');
select public.delete_account();
reset role;
select tests.check((select count(*) from public.reel_allowlist) = 0, 'liste vidée à la suppression du compte');

rollback;
