-- v1.21 (migration 14) : administration de la liste des comptes autorisés, réservée à service_role.
begin;

-- Clients de l'API : aucune des fonctions.
select tests.act_as('alice');
select tests.expect_error('select * from public.reel_admin_list()', '42501');
select tests.expect_error($$select public.reel_admin_grant('alice@example.test', '')$$, '42501');
select tests.expect_error($$select public.reel_admin_revoke('alice@example.test')$$, '42501');
reset role;
select tests.act_as(null);
select tests.expect_error('select * from public.reel_admin_list()', '42501');
reset role;

set local role service_role;
select tests.check((select count(*) from public.reel_admin_list()) = 0, 'liste vide au départ');
select tests.check(
  public.reel_admin_grant('ALICE@Example.test', 'Alice')
    = 'added',
  'ajout par adresse, casse ignorée');
select tests.check(
  public.reel_admin_grant('alice@example.test', 'autre')
    = 'exists',
  'deuxième ajout : déjà dans la liste, note inchangée');
select tests.check(public.reel_admin_grant('personne@inconnu.test', '') = 'unknown', 'adresse inconnue');
select tests.check(
  (select count(*) = 1 and bool_and(note = 'Alice') from public.reel_admin_list()), 'liste : un compte, avec sa note');
select tests.expect_error(
  $$select public.reel_admin_grant('bob@example.test', repeat('x', 201))$$,
  '23514');
select tests.check(not public.reel_admin_revoke('personne@inconnu.test'), 'retrait d''une adresse inconnue : rien');
select tests.check(
  public.reel_admin_revoke('alice@example.test'),
  'retrait');
select tests.check((select count(*) from public.reel_allowlist) = 0, 'liste vide après retrait');
reset role;

rollback;
