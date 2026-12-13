-- Invariants de sécurité sur tout le schéma public, après toutes les migrations. Un échec nomme l'objet fautif :
-- un nouvel objet doit être ajouté ici (liste blanche) en connaissance de cause.
begin;

/* Lève une erreur qui liste les objets fautifs ; rien à dire si la liste est vide. */
create function pg_temp.lint(what text, offenders text) returns void language plpgsql as $$
begin
  if coalesce(offenders, '') <> '' then
    raise exception 'sécurité : % : %', what, offenders;
  end if;
end $$;

-- Objets de public hors extensions.
create temp table rels as
  select c.oid, c.relname::text as name, c.relkind from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
    and not exists (select from pg_depend d where d.objid = c.oid and d.deptype = 'e');
create temp table seqs as select * from rels where relkind = 'S';
create temp table tabs as select * from rels where relkind <> 'S';
create temp table funcs as
  select p.oid, p.oid::regprocedure::text as sig, p.prosecdef, p.proconfig from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and not exists (select from pg_depend d where d.objid = p.oid and d.deptype = 'e');

select pg_temp.lint('table sans RLS', (select string_agg(name, ', ') from rels where relkind in ('r', 'p')
  and not (select relrowsecurity from pg_class where oid = rels.oid)));

-- anon : rien du tout.
select pg_temp.lint('anon a un droit sur une table', (select string_agg(name, ', ') from tabs
  where (has_table_privilege('anon', oid, 'select,insert,update,delete,truncate,references,trigger')
         or has_any_column_privilege('anon', oid, 'select,insert,update,references'))));
select pg_temp.lint('anon a un droit sur une séquence', (select string_agg(name, ', ') from seqs
  where has_sequence_privilege('anon', oid, 'usage,select,update')));
select pg_temp.lint('anon peut exécuter une fonction', (select string_agg(sig, ', ') from funcs
  where has_function_privilege('anon', oid, 'execute')));

-- Fonctions security definer : search_path fixé.
select pg_temp.lint('security definer sans search_path', (select string_agg(sig, ', ') from funcs
  where prosecdef and not exists (select from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')));

-- Fonctions exécutables par authenticated : liste blanche.
create temp table allowed_funcs (sig text primary key);
insert into allowed_funcs values
  ('accept_privacy(text)'), ('create_household(text)'), ('create_invite()'), ('delete_account()'), ('fold_text(text)'),
  ('has_unsafe_chars(text)'), ('household_members()'), ('join_household(text)'), ('leave_household()'),
  ('my_household()'), ('my_household_id()'), ('my_privacy_consent()'), ('note_product(text)'),
  ('propose_product(text,text,text,numeric,numeric,numeric,numeric,text)'), ('push_entities(jsonb)'), ('push_entities(jsonb,integer)'), ('min_client_format()'),
  ('remove_member(uuid)'), ('rename_household(text)'), ('search_products(text)'),
  -- Migration 6 (v1.11).
  ('set_day_sharing(boolean,text)'), ('household_day_sharing()'), ('household_shared_days(date,date)'),
  ('save_push_subscription(text,text,text,time without time zone,text)'), ('delete_push_subscription(text)'),
  ('my_push_subscription(text)'),
  -- Migration 11 (v1.17.2).
  ('reel_import_allowed()');

select pg_temp.lint('fonction exécutable par authenticated hors liste', (select string_agg(sig, ', ') from funcs
  where has_function_privilege('authenticated', oid, 'execute')
    and replace(sig, 'public.', '') not in (select sig from allowed_funcs)));
select pg_temp.lint('fonction de la liste non exécutable par authenticated (ou disparue)', (select string_agg(a.sig, ', ')
  from allowed_funcs a
  where not exists (select from funcs f where replace(f.sig, 'public.', '') = a.sig and has_function_privilege('authenticated', f.oid, 'execute'))));

-- Droits sur les tables pour authenticated : liste blanche (table, privilège).
create temp table allowed_privs (rel text, priv text, primary key (rel, priv));
insert into allowed_privs values
  ('entities', 'SELECT'), ('entities', 'INSERT'), ('entities', 'UPDATE'),
  ('households', 'SELECT'), ('household_members', 'SELECT'), ('products', 'SELECT'),
  ('profiles', 'SELECT'), ('profiles', 'INSERT'), ('profiles', 'UPDATE'), ('profiles', 'DELETE');

create temp view granted_privs as
  select r.name as rel, p.priv from tabs r
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as p (priv)
  where (has_table_privilege('authenticated', r.oid, p.priv) or
         (p.priv in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') and has_any_column_privilege('authenticated', r.oid, p.priv)));

select pg_temp.lint('droit de authenticated hors liste', (select string_agg(rel || ' ' || priv, ', ') from
  (select * from granted_privs except select * from allowed_privs) x));
select pg_temp.lint('droit de la liste absent', (select string_agg(rel || ' ' || priv, ', ') from
  (select * from allowed_privs except select * from granted_privs) x));

-- Séquences : seule entities_seq (nextval dans le déclencheur, droits de l'appelant) est utilisable par authenticated.
select pg_temp.lint('séquence utilisable par authenticated hors liste', (select string_agg(name, ', ') from seqs
  where name <> 'entities_seq' and has_sequence_privilege('authenticated', oid, 'usage,select,update')));

-- Droits par défaut : aucun octroi futur à anon ou authenticated dans public.
select pg_temp.lint('droit par défaut pour anon ou authenticated', (select string_agg(d.defaclobjtype::text, ', ')
  from pg_default_acl d, aclexplode(d.defaclacl) a
  where d.defaclnamespace = 'public'::regnamespace and a.grantee in ('anon'::regrole, 'authenticated'::regrole)));

rollback;
