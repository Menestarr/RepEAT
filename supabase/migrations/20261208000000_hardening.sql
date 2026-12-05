-- RepEAT v1.8 : durcissement (quotas par compte, texte sans caractères trompeurs, droits par défaut,
-- consentement aux données de santé).
--
-- Codes d'erreur propres à l'app (SQLSTATE), traduits par le client (src/cloud/householdErrors.ts, supabaseRemote.ts) :
--   RPE01 horloge de l'appareil en avance (migration 1)
--   RPE02 déjà membre d'un foyer          RPE03 pas membre de ce foyer
--   RPE04 réservé au propriétaire du foyer RPE06 foyer complet (8 membres)
--   RPE07 trop de tentatives de code       RPE08 trop d'invitations en cours (5)
--   RPE09 type personnel dans un foyer     RPE10 membre impossible à retirer
--   RPE11 nom invalide (migration 2 ; refuse aussi les caractères trompeurs, migration 4)
--   RPE12 trop de propositions de produits (30 par heure, migration 3)
--   RPE13 produit invalide (migration 3 ; refuse aussi les caractères trompeurs, migration 4)
--   RPE14 espace du compte plein (20 000 lignes ou 20 Mio d'entités par propriétaire, migration 4)
-- (RPE05 n'est pas attribué.)

-- ---------- Droits par défaut (défense en profondeur) ----------
-- Un objet créé plus tard dans public n'ouvre rien à anon ni à authenticated tant qu'une migration ne l'accorde pas
-- explicitement (Supabase accorde tout par défaut aux rôles de l'API, selon l'âge du projet). Ne s'applique qu'aux
-- objets créés par le rôle qui exécute les migrations ; le PUBLIC par défaut des fonctions relève du niveau global
-- (pas touché : il concernerait aussi les extensions), d'où les revoke explicites de chaque migration.

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Compteur d'identité de api_usage : réservé à service_role (déjà le cas sauf droits par défaut du projet).
revoke all on sequence public.api_usage_id_seq from public, anon, authenticated;

-- ---------- Texte sans caractères trompeurs ----------

/*
 * Vrai si le texte contient un caractère de contrôle (C0, DEL, C1) ou un caractère invisible ou de direction
 * Unicode : U+200B, U+200E, U+200F, U+202A à U+202E, U+2060 à U+2064, U+2066 à U+2069, U+FEFF. Écritures « \u » explicites :
 * [[:cntrl:]] ne couvre pas le C1 sous la locale C.
 * U+200C et U+200D (ZWNJ, ZWJ) restent permis : émojis composés, écritures persane et indiennes. Employée par les contraintes, donc exécutable par les rôles
 * qui écrivent directement dans une table (authenticated pour profiles, service_role pour products).
 */
create function public.has_unsafe_chars(t text) returns boolean
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select t ~ '[\u0001-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]'
$$;

/* Texte nettoyé : espaces de contrôle (tabulation, saut de ligne…) ramenés à une espace, autres caractères retirés. */
create function public.strip_unsafe_chars(t text) returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select btrim(regexp_replace(
    regexp_replace(t, '[\t\n\r\f\v]+', ' ', 'g'),
    '[\u0001-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]', '', 'g'))
$$;

-- Lignes existantes d'abord (une contrainte refuserait la migration), puis les contraintes.
update public.products set
  name = coalesce(nullif(public.strip_unsafe_chars(name), ''), 'Sans nom'),
  brand = nullif(public.strip_unsafe_chars(brand), ''),
  quantity = nullif(public.strip_unsafe_chars(quantity), '')
where public.has_unsafe_chars(name) or public.has_unsafe_chars(brand) or public.has_unsafe_chars(quantity);

update public.product_proposals set
  name = coalesce(nullif(public.strip_unsafe_chars(name), ''), 'Sans nom'),
  brand = nullif(public.strip_unsafe_chars(brand), '')
where public.has_unsafe_chars(name) or public.has_unsafe_chars(brand);

update public.households set name = coalesce(nullif(public.strip_unsafe_chars(name), ''), 'Sans nom')
where public.has_unsafe_chars(name);

update public.profiles set display_name = coalesce(nullif(public.strip_unsafe_chars(display_name), ''), 'Sans nom')
where public.has_unsafe_chars(display_name);

alter table public.products add constraint products_text_safe
  check (not public.has_unsafe_chars(name) and not public.has_unsafe_chars(brand) and not public.has_unsafe_chars(quantity));
alter table public.product_proposals add constraint product_proposals_text_safe
  check (not public.has_unsafe_chars(name) and not public.has_unsafe_chars(brand));
alter table public.households add constraint households_name_safe check (not public.has_unsafe_chars(name));
alter table public.profiles add constraint profiles_display_name_safe check (not public.has_unsafe_chars(display_name));

create or replace function public.check_name(name text) returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  name := btrim(name);
  if name is null or char_length(name) not between 1 and 40 or name ~ '[[:cntrl:]]' or public.has_unsafe_chars(name) then
    raise exception 'Nom invalide : de 1 à 40 caractères.' using errcode = 'RPE11';
  end if;
  return name;
end;
$$;

-- Identique à la migration 3, plus le refus des caractères trompeurs dans le nom et la marque (RPE13).
create or replace function public.propose_product(
  barcode text, name text, brand text, kcal numeric, prot numeric, carb numeric, fat numeric, per text
) returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  b text := propose_product.barcode;
  n text := nullif(btrim(regexp_replace(coalesce(propose_product.name, ''), '\s+', ' ', 'g')), '');
  br text := nullif(btrim(regexp_replace(coalesce(propose_product.brand, ''), '\s+', ' ', 'g')), '');
  st text;
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if b is null or b !~ '^[0-9]{8,14}$' or n is null or char_length(n) > 120 or char_length(coalesce(br, '')) > 80
     or public.has_unsafe_chars(n) or public.has_unsafe_chars(br)
     or kcal is null or kcal not between 0 and 900
     or coalesce(prot, 0) not between 0 and 100 or coalesce(carb, 0) not between 0 and 100
     or coalesce(fat, 0) not between 0 and 100 or per is null or per not in ('100g', '100ml') then
    raise exception 'Produit invalide.' using errcode = 'RPE13';
  end if;
  perform public.lock_product(b);
  if exists (select 1 from public.products p where p.barcode = b and p.source = 'off') then
    return 'verified';
  end if;
  if (select count(*) from public.product_proposals p where p.user_id = uid and p.updated_at > now() - interval '1 hour') >= 30 then
    raise exception 'Trop de propositions : réessayez dans une heure.' using errcode = 'RPE12';
  end if;
  insert into public.product_proposals as p (barcode, user_id, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per)
  values (b, uid, n, br, round(kcal, 1), round(prot, 1), round(carb, 1), round(fat, 1), per)
  on conflict on constraint product_proposals_pkey do update
    set name = excluded.name, brand = excluded.brand, kcal_100g = excluded.kcal_100g, prot_100g = excluded.prot_100g,
        carb_100g = excluded.carb_100g, fat_100g = excluded.fat_100g, per = excluded.per, updated_at = now();
  st := public.recompute_product(b);
  insert into public.product_scans (barcode, user_id) values (b, uid) on conflict do nothing;
  return st;
end;
$$;

-- Identique à la migration 3, plus le nettoyage (retrait, sans refus) des caractères trompeurs venus d'Open Food Facts.
create or replace function public.save_off_product(p jsonb, uid uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  b text := p ->> 'barcode';
  br text := nullif(public.strip_unsafe_chars(p ->> 'brand'), '');
  n text := left(coalesce(nullif(public.strip_unsafe_chars(p ->> 'name'), ''), br), 120);
begin
  if b is null or b !~ '^[0-9]{8,14}$' then
    raise exception 'Code-barres invalide.' using errcode = 'RPE13';
  end if;
  -- Produit OFF sans nom ni marque : inutilisable dans une recherche par nom.
  if n is null then
    return;
  end if;
  perform public.lock_product(b);
  insert into public.products as t (barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per, quantity, source, status)
  values (
    b, n, left(br, 80),
    least((p ->> 'kcal_100g')::numeric, 900), least((p ->> 'prot_100g')::numeric, 100),
    least((p ->> 'carb_100g')::numeric, 100), least((p ->> 'fat_100g')::numeric, 100),
    coalesce(p ->> 'per', '100g'), left(nullif(public.strip_unsafe_chars(p ->> 'quantity'), ''), 60), 'off', 'verified')
  on conflict (barcode) do update
    set name = excluded.name, brand = excluded.brand, kcal_100g = excluded.kcal_100g, prot_100g = excluded.prot_100g,
        carb_100g = excluded.carb_100g, fat_100g = excluded.fat_100g, per = excluded.per, quantity = excluded.quantity,
        source = 'off', status = 'verified', updated_at = now()
    where (t.name, t.brand, t.kcal_100g, t.prot_100g, t.carb_100g, t.fat_100g, t.per, t.quantity, t.source)
      is distinct from (excluded.name, excluded.brand, excluded.kcal_100g, excluded.prot_100g, excluded.carb_100g,
                        excluded.fat_100g, excluded.per, excluded.quantity, excluded.source);
  if uid is not null then
    insert into public.product_scans (barcode, user_id) values (b, uid) on conflict do nothing;
  end if;
end;
$$;

-- ---------- Quotas de stockage par propriétaire ----------
-- Anti-abus (offre gratuite : base de 500 Mo, inscription ouverte). Propriétaire = un compte ou un foyer.

create table public.owner_usage (
  owner_id uuid primary key,
  row_count integer not null default 0,
  byte_count bigint not null default 0
);

alter table public.owner_usage enable row level security;

insert into public.owner_usage (owner_id, row_count, byte_count)
select owner_id, count(*), sum(octet_length(data::text)) from public.entities group by owner_id;

/*
 * Tient owner_usage à jour et applique la limite (RPE14). Déclencheur APRÈS écriture, pas AVANT : avec
 * « insert … on conflict do update », le déclencheur AVANT INSERT s'exécute même quand la ligne existe déjà
 * (et que le déclencheur AVANT UPDATE prend le relais), ce qui compterait deux fois ; l'APRÈS ne voit que les
 * lignes réellement écrites (une mise à jour ignorée par entities_before_write, qui renvoie null, ne compte pas).
 * Le verrou consultatif du propriétaire, pris par entities_before_write avant, sérialise les écritures concurrentes.
 *
 * security definer (propriétaire : celui des migrations) : authenticated n'a aucun droit sur owner_usage, et ne peut
 * pas non plus appeler cette fonction (déclencheur seulement, execute révoqué), donc ne peut pas fausser le compteur.
 * Choix préféré à un security definer sur entities_before_write (qui garde ses invariants et RLS en security invoker)
 * ou à une fonction d'aide exécutable par authenticated (falsifiable par appel RPC).
 */
create function public.entities_usage() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  max_rows constant integer := 20000;
  max_bytes constant bigint := 20 * 1024 * 1024;
  owner uuid;
  d_rows integer;
  d_bytes bigint;
  cur record;
begin
  if tg_op = 'DELETE' then
    owner := old.owner_id;
    d_rows := -1;
    d_bytes := -octet_length(old.data::text);
  elsif tg_op = 'INSERT' then
    owner := new.owner_id;
    d_rows := 1;
    d_bytes := octet_length(new.data::text);
  else
    owner := new.owner_id;
    d_rows := 0;
    d_bytes := octet_length(new.data::text) - octet_length(old.data::text);
  end if;
  if d_rows = 0 and d_bytes = 0 then
    return null;
  end if;

  insert into public.owner_usage as u (owner_id, row_count, byte_count)
  values (owner, greatest(d_rows, 0), greatest(d_bytes, 0))
  on conflict (owner_id) do update
    set row_count = greatest(u.row_count + d_rows, 0), byte_count = greatest(u.byte_count + d_bytes, 0)
  returning u.row_count, u.byte_count into cur;

  if tg_op = 'DELETE' then
    if cur.row_count = 0 and cur.byte_count = 0 then
      delete from public.owner_usage where owner_id = owner;
    end if;
  elsif (d_rows > 0 or d_bytes > 0) and (cur.row_count > max_rows or cur.byte_count > max_bytes) then
    raise exception 'Espace du compte plein : supprimez des données ou contactez l''administrateur.'
      using errcode = 'RPE14';
  end if;
  return null;
end;
$$;

create trigger entities_usage_write
  after insert or update of data on public.entities
  for each row execute function public.entities_usage();

create trigger entities_usage_delete
  after delete on public.entities
  for each row execute function public.entities_usage();

-- ---------- Consentement au traitement des données de santé (RGPD art. 9, 2, a) ----------

create table public.privacy_consents (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Date de la version du texte acceptée (AAAA-MM-JJ).
  version text not null check (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  accepted_at timestamptz not null default now()
);

alter table public.privacy_consents enable row level security;

/* Enregistre (ou remplace) le consentement de l'appelant. security definer : aucune écriture directe de la table. */
create function public.accept_privacy(version text) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v text := accept_privacy.version;
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if v is null or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Version invalide.' using errcode = '22023';
  end if;
  begin
    perform v::date; -- refuse 2026-13-45
  exception when others then
    raise exception 'Version invalide.' using errcode = '22023';
  end;
  insert into public.privacy_consents as c (user_id, version, accepted_at) values (uid, v, now())
  on conflict (user_id) do update set version = excluded.version, accepted_at = excluded.accepted_at;
end;
$$;

/* Version acceptée par l'appelant, ou null. */
create function public.my_privacy_consent() returns text
language sql
stable
security definer
set search_path = ''
as $$
  select version from public.privacy_consents where user_id = auth.uid()
$$;

-- ---------- Privilèges ----------

revoke all on table public.owner_usage, public.privacy_consents from public, anon, authenticated;
revoke all on function
  public.has_unsafe_chars(text), public.strip_unsafe_chars(text), public.entities_usage(),
  public.accept_privacy(text), public.my_privacy_consent()
  from public, anon, authenticated;

grant select on table public.owner_usage to service_role;
grant select, insert, update, delete on table public.privacy_consents to service_role;
-- Contraintes de profiles (écrit directement par authenticated) et de products (service_role) : exécutées avec
-- les droits de l'appelant.
grant execute on function public.has_unsafe_chars(text) to authenticated, service_role;
grant execute on function public.accept_privacy(text), public.my_privacy_consent() to authenticated;
