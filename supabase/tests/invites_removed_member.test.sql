-- Membre retiré : les invitations en attente du foyer (dont celles qu'il a créées ou vues) ne permettent plus de revenir.
begin;

select tests.act_as('alice');
select public.create_household('Maison');
create temp table codes (who text, code text) on commit drop;
reset role;
grant all on codes to authenticated;

select tests.act_as('alice');
insert into codes select 'arrivee', public.create_invite() ->> 'code';
reset role;
select tests.act_as('bob');
select tests.check(public.join_household((select code from codes where who = 'arrivee')), 'bob rejoint');
insert into codes select 'bob', public.create_invite() ->> 'code';
reset role;

select tests.act_as('alice');
insert into codes select 'alice', public.create_invite() ->> 'code';
select public.remove_member((select id from tests.ids where name = 'bob'));
reset role;

select tests.act_as('bob');
select tests.check(not public.join_household((select code from codes where who = 'bob')), 'bob ne revient pas avec son invitation');
select tests.check(not public.join_household((select code from codes where who = 'alice')), 'bob ne revient pas avec une invitation d''alice');
reset role;
select tests.check((select count(*) from public.household_invites where used_at is not null) = 1, 'invitation utilisée conservée');

-- Une nouvelle invitation fonctionne.
select tests.act_as('alice');
insert into codes select 'neuve', public.create_invite() ->> 'code';
reset role;
select tests.act_as('bob');
select tests.check(public.join_household((select code from codes where who = 'neuve')), 'nouvelle invitation acceptée');
reset role;

rollback;
