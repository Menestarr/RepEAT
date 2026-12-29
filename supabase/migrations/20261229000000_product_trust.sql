-- RepEAT v1.26 : confiance dans la base commune des produits (SPEC-v1.26.md).
--
-- Trois sources gardées séparément, une seule ligne affichée (products), toujours recalculable (recompute_product) :
--   off_values        : dernières valeurs d'Open Food Facts (scan ou import hebdomadaire) ;
--   product_proposals : valeurs lues sur l'emballage par chaque compte (migration 3), désormais aussi pour un produit OFF ;
--   product_reviews   : décision d'un administrateur, prioritaire sur tout.
-- products.status :
--   'verified'  : fixé par un administrateur ;
--   'confirmed' : deux sources indépendantes concordent (deux comptes, ou OFF et un compte) ;
--   'imported'  : OFF seul, valeurs cohérentes ;
--   'suspect'   : OFF seul, valeurs absentes ou incohérentes ;
--   'proposed'  : un seul compte.
-- products.disputed : une proposition plus récente contredit les valeurs affichées.

-- ---------- Contrôle des valeurs ----------

/*
 * Anomalie des valeurs pour 100 g ou 100 ml, ou null. Même règle que src/domain/macroCheck.ts :
 *   'incomplete' : une valeur absente ;
 *   'impossible' : plus de 105 g de macros dans 100 g ;
 *   'energy'     : kcal éloignées de 4P + 4G + 9L de plus de 25 kcal et de 20 %. Un signal, pas une preuve : fibres,
 *                  polyols et alcool ne sont pas comptés.
 */
create function public.macro_issue(kcal numeric, prot numeric, carb numeric, fat numeric, per text) returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when kcal is null or prot is null or carb is null or fat is null then 'incomplete'
    when per = '100g' and prot + carb + fat > 105 then 'impossible'
    when abs(kcal - (4 * prot + 4 * carb + 9 * fat)) > greatest(25, 0.2 * greatest(kcal, 4 * prot + 4 * carb + 9 * fat)) then 'energy'
  end
$$;

-- ---------- Tables ----------

create table public.off_values (
  barcode text primary key check (barcode ~ '^[0-9]{8,14}$'),
  name text not null check (char_length(name) between 1 and 120),
  brand text check (brand is null or char_length(brand) between 1 and 80),
  kcal_100g numeric(5, 1) check (kcal_100g between 0 and 900),
  prot_100g numeric(4, 1) check (prot_100g between 0 and 100),
  carb_100g numeric(4, 1) check (carb_100g between 0 and 100),
  fat_100g numeric(4, 1) check (fat_100g between 0 and 100),
  per text not null check (per in ('100g', '100ml')),
  quantity text check (quantity is null or char_length(quantity) between 1 and 60),
  -- Scans dans OFF (classement de la recherche) ; date de modification dans OFF, en secondes (0 : inconnue).
  popularity integer not null default 0 check (popularity >= 0),
  off_modified bigint not null default 0 check (off_modified >= 0)
);

create table public.product_reviews (
  barcode text primary key check (barcode ~ '^[0-9]{8,14}$'),
  name text not null check (char_length(name) between 1 and 120 and not public.has_unsafe_chars(name)),
  brand text check (brand is null or (char_length(brand) between 1 and 80 and not public.has_unsafe_chars(brand))),
  kcal_100g numeric(5, 1) not null check (kcal_100g between 0 and 900),
  prot_100g numeric(4, 1) not null check (prot_100g between 0 and 100),
  carb_100g numeric(4, 1) not null check (carb_100g between 0 and 100),
  fat_100g numeric(4, 1) not null check (fat_100g between 0 and 100),
  per text not null check (per in ('100g', '100ml')),
  decided_at timestamptz not null default now()
);

alter table public.off_values enable row level security;
alter table public.product_reviews enable row level security;

alter table public.products
  add column popularity integer not null default 0 check (popularity >= 0),
  add column disputed boolean not null default false,
  -- (source = 'off') = (status = 'verified') : un produit OFF n'est plus vérifié d'office.
  drop constraint products_check,
  drop constraint products_status_check;
alter table public.products
  add constraint products_status_check check (status in ('verified', 'confirmed', 'imported', 'suspect', 'proposed')),
  add constraint products_source_status check (
    case source when 'off' then status in ('confirmed', 'imported', 'suspect') else status in ('verified', 'confirmed', 'proposed') end
  ) not valid;

-- File d'attente de l'administration.
create index products_to_review on public.products (scan_count desc) where disputed or status in ('proposed', 'suspect');

-- ---------- Calcul du produit affiché ----------

/*
 * Produit affiché, recalculé depuis ses sources : décision d'un administrateur ; sinon valeurs qui recueillent au moins
 * deux voix (un compte = une voix, OFF = une voix si ses valeurs sont complètes et possibles) ; sinon OFF si cohérent ;
 * sinon la proposition ; sinon OFF tel quel. À voix égales : le groupe le plus récemment appuyé (recette modifiée).
 * Nom, marque et contenance viennent d'OFF s'il connaît le produit : les noms personnels n'y entrent pas.
 * Sans aucune source (comptes supprimés) : les valeurs restent. Renvoie le statut, ou null si le produit n'existe pas.
 */
create or replace function public.recompute_product(b text) returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  o public.off_values;
  r public.product_reviews;
  -- Valeurs d'OFF, puis valeurs affichées, au format d'une proposition (comparaison par same_values).
  off_row public.product_proposals;
  shown public.product_proposals;
  best public.product_proposals;
  votes integer := 0;
  has_off boolean;
  off_issue text;
  off_votes boolean;
  src text;
  st text;
  since timestamptz := '-infinity';
begin
  select * into o from public.off_values v where v.barcode = b;
  has_off := found;
  if has_off then
    off_row.name := o.name; off_row.brand := o.brand; off_row.per := o.per;
    off_row.kcal_100g := o.kcal_100g; off_row.prot_100g := o.prot_100g;
    off_row.carb_100g := o.carb_100g; off_row.fat_100g := o.fat_100g;
    off_issue := public.macro_issue(o.kcal_100g, o.prot_100g, o.carb_100g, o.fat_100g, o.per);
  end if;
  off_votes := has_off and coalesce(off_issue, 'energy') = 'energy';

  select p.* into best
    from public.product_proposals p
    cross join lateral (
      select count(*) as n, max(q.updated_at) as latest
        from public.product_proposals q where q.barcode = b and public.same_values(p, q)
    ) g
   where p.barcode = b
   order by g.n + case when off_votes and public.same_values(p, off_row) then 1 else 0 end desc,
            g.latest desc, p.created_at, p.user_id
   limit 1;
  if found then
    select count(*), max(q.updated_at) into votes, since
      from public.product_proposals q where q.barcode = b and public.same_values(best, q);
    if off_votes and public.same_values(best, off_row) then
      votes := votes + 1;
    end if;
  end if;

  select * into r from public.product_reviews v where v.barcode = b;
  if found then
    shown.name := r.name; shown.brand := r.brand; shown.per := r.per;
    shown.kcal_100g := r.kcal_100g; shown.prot_100g := r.prot_100g;
    shown.carb_100g := r.carb_100g; shown.fat_100g := r.fat_100g;
    src := 'user'; st := 'verified'; since := r.decided_at;
  elsif votes >= 2 and off_votes and public.same_values(best, off_row) then
    shown := off_row; src := 'off'; st := 'confirmed';
  elsif votes >= 2 then
    shown := best; src := 'user'; st := 'confirmed';
  elsif has_off and (off_issue is null or votes = 0
        or public.macro_issue(best.kcal_100g, best.prot_100g, best.carb_100g, best.fat_100g, best.per) is not null) then
    shown := off_row; src := 'off'; st := case when off_issue is null then 'imported' else 'suspect' end; since := '-infinity';
  elsif votes = 1 then
    shown := best; src := 'user'; st := 'proposed'; since := '-infinity';
  else
    -- Plus de source : un produit déverrouillé n'est plus vérifié.
    update public.products p set status = 'proposed', disputed = false, updated_at = now()
     where p.barcode = b and p.status = 'verified';
    return (select p.status from public.products p where p.barcode = b);
  end if;
  if has_off and st <> 'verified' then
    shown.name := o.name; shown.brand := o.brand;
  end if;

  insert into public.products as t
    (barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per, quantity, source, status, popularity, disputed)
  values (
    b, shown.name, shown.brand, shown.kcal_100g, shown.prot_100g, shown.carb_100g, shown.fat_100g, shown.per,
    o.quantity, src, st, coalesce(o.popularity, 0),
    exists (select 1 from public.product_proposals p
             where p.barcode = b and p.updated_at > since and not coalesce(public.same_values(p, shown), false)))
  on conflict (barcode) do update
    set name = excluded.name, brand = excluded.brand, kcal_100g = excluded.kcal_100g, prot_100g = excluded.prot_100g,
        carb_100g = excluded.carb_100g, fat_100g = excluded.fat_100g, per = excluded.per, quantity = excluded.quantity,
        source = excluded.source, status = excluded.status, popularity = excluded.popularity, disputed = excluded.disputed,
        updated_at = now()
    where (t.name, t.brand, t.kcal_100g, t.prot_100g, t.carb_100g, t.fat_100g, t.per, t.quantity, t.source, t.status,
           t.popularity, t.disputed)
      is distinct from (excluded.name, excluded.brand, excluded.kcal_100g, excluded.prot_100g, excluded.carb_100g,
                        excluded.fat_100g, excluded.per, excluded.quantity, excluded.source, excluded.status,
                        excluded.popularity, excluded.disputed);
  return st;
end;
$$;

-- ---------- Propositions ----------

/*
 * Identique à la migration 4, sauf : un produit OFF accepte les propositions, et des macros impossibles sont refusées
 * (RPE13). Renvoie 'verified' ou 'confirmed' si les valeurs proposées sont celles affichées, sinon 'proposed'.
 */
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
  mine public.product_proposals;
  shown public.product_proposals;
  st text;
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if b is null or b !~ '^[0-9]{8,14}$' or n is null or char_length(n) > 120 or char_length(coalesce(br, '')) > 80
     or public.has_unsafe_chars(n) or public.has_unsafe_chars(br)
     or kcal is null or kcal not between 0 and 900
     or coalesce(prot, 0) not between 0 and 100 or coalesce(carb, 0) not between 0 and 100
     or coalesce(fat, 0) not between 0 and 100 or per is null or per not in ('100g', '100ml')
     or public.macro_issue(kcal, coalesce(prot, 0), coalesce(carb, 0), coalesce(fat, 0), per) = 'impossible' then
    raise exception 'Produit invalide.' using errcode = 'RPE13';
  end if;
  perform public.lock_product(b);
  if (select count(*) from public.product_proposals p where p.user_id = uid and p.updated_at > now() - interval '1 hour') >= 30 then
    raise exception 'Trop de propositions : réessayez dans une heure.' using errcode = 'RPE12';
  end if;
  insert into public.product_proposals as p (barcode, user_id, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per)
  values (b, uid, n, br, round(kcal, 1), round(prot, 1), round(carb, 1), round(fat, 1), per)
  on conflict on constraint product_proposals_pkey do update
    set name = excluded.name, brand = excluded.brand, kcal_100g = excluded.kcal_100g, prot_100g = excluded.prot_100g,
        carb_100g = excluded.carb_100g, fat_100g = excluded.fat_100g, per = excluded.per, updated_at = now()
  returning p.* into mine;
  st := public.recompute_product(b);
  insert into public.product_scans (barcode, user_id) values (b, uid) on conflict do nothing;
  select p.per, p.kcal_100g, p.prot_100g, p.carb_100g, p.fat_100g
    into shown.per, shown.kcal_100g, shown.prot_100g, shown.carb_100g, shown.fat_100g
    from public.products p where p.barcode = b;
  return case when st in ('verified', 'confirmed') and public.same_values(mine, shown) then st else 'proposed' end;
end;
$$;

-- ---------- Open Food Facts ----------

/*
 * Valeurs d'OFF (Edge Function off-product, import) : gardées dans off_values, puis produit recalculé. Elles n'écrasent
 * plus les valeurs des utilisateurs. Une valeur hors bornes devient absente (elle était ramenée à la borne). Une réponse
 * plus ancienne que celle déjà connue (cache de 30 jours) est ignorée. p : OffProduct, plus popularity et modified.
 */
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
  kcal numeric := (p ->> 'kcal_100g')::numeric;
  prot numeric := (p ->> 'prot_100g')::numeric;
  carb numeric := (p ->> 'carb_100g')::numeric;
  fat numeric := (p ->> 'fat_100g')::numeric;
begin
  if b is null or b !~ '^[0-9]{8,14}$' then
    raise exception 'Code-barres invalide.' using errcode = 'RPE13';
  end if;
  -- Produit OFF sans nom ni marque : inutilisable dans une recherche par nom.
  if n is null then
    return;
  end if;
  perform public.lock_product(b);
  insert into public.off_values as t
    (barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per, quantity, popularity, off_modified)
  values (
    b, n, left(br, 80),
    case when kcal between 0 and 900 then kcal end, case when prot between 0 and 100 then prot end,
    case when carb between 0 and 100 then carb end, case when fat between 0 and 100 then fat end,
    coalesce(p ->> 'per', '100g'), left(nullif(public.strip_unsafe_chars(p ->> 'quantity'), ''), 60),
    coalesce((p ->> 'popularity')::integer, 0), coalesce((p ->> 'modified')::bigint, 0))
  on conflict (barcode) do update
    set name = excluded.name, brand = excluded.brand, kcal_100g = excluded.kcal_100g, prot_100g = excluded.prot_100g,
        carb_100g = excluded.carb_100g, fat_100g = excluded.fat_100g, per = excluded.per, quantity = excluded.quantity,
        -- Absente d'une réponse au scan : celle de l'import reste.
        popularity = case when p ? 'popularity' then excluded.popularity else t.popularity end,
        off_modified = excluded.off_modified
    where excluded.off_modified >= t.off_modified
      and (t.name, t.brand, t.kcal_100g, t.prot_100g, t.carb_100g, t.fat_100g, t.per, t.quantity, t.off_modified, t.popularity)
        is distinct from (excluded.name, excluded.brand, excluded.kcal_100g, excluded.prot_100g, excluded.carb_100g,
                          excluded.fat_100g, excluded.per, excluded.quantity, excluded.off_modified,
                          case when p ? 'popularity' then excluded.popularity else t.popularity end);
  perform public.recompute_product(b);
  if uid is not null then
    insert into public.product_scans (barcode, user_id) values (b, uid) on conflict do nothing;
  end if;
end;
$$;

/* Import par lots (workflow off-import, connexion directe à la base) : tableau d'OffProduct. Renvoie le nombre traité. */
create function public.import_off_products(items jsonb) returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  item jsonb;
  n integer := 0;
begin
  -- Ordre fixe des verrous : pas d'interblocage entre deux lots.
  for item in select e from jsonb_array_elements(items) e order by e ->> 'barcode' loop
    perform public.save_off_product(item, null);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ---------- Recherche ----------

-- Une colonne de plus (disputed) : le type de retour change, la fonction est recréée.
drop function public.search_products(text);

/* Comme la migration 3, plus : douteux et non confirmés en dernier, puis scans dans RepEAT, puis scans dans OFF. */
create function public.search_products(q text)
returns table (
  barcode text, name text, brand text, kcal_100g numeric, prot_100g numeric, carb_100g numeric, fat_100g numeric,
  per text, quantity text, source text, status text, scan_count integer, disputed boolean
)
language sql
stable
set search_path = ''
as $$
  with t as (
    select array_agg(case when length(w) > 3 then regexp_replace(w, '[sx]$', '') else w end) as words
    from unnest(string_to_array(public.fold_text(left(q, 60)), ' ')) as w
    where w <> ''
  )
  select p.barcode, p.name, p.brand, p.kcal_100g, p.prot_100g, p.carb_100g, p.fat_100g, p.per, p.quantity, p.source,
         p.status, p.scan_count, p.disputed
  from public.products p, t
  where length(array_to_string(t.words, '')) >= 3
    and p.search_text like '%' || (select w from unnest(t.words) as w order by length(w) desc limit 1) || '%'
    and not exists (select 1 from unnest(t.words) as w where strpos(p.search_text, w) = 0)
  order by p.status in ('proposed', 'suspect'), p.scan_count desc, p.popularity desc, p.name, p.barcode
  limit 20
$$;

-- ---------- Administration (Edge Function reel-admin, service_role) ----------

/*
 * Produits à trancher : contestés, puis proposés par un seul compte ou douteux et déjà scannés ; ou le produit d'un
 * code-barres donné. Propositions regroupées par valeurs, sans aucun identifiant de compte.
 */
create function public.product_admin_list(p_barcode text)
returns table (
  barcode text, name text, brand text, kcal_100g numeric, prot_100g numeric, carb_100g numeric, fat_100g numeric,
  per text, source text, status text, disputed boolean, scan_count integer, off jsonb, proposals jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.barcode, p.name, p.brand, p.kcal_100g, p.prot_100g, p.carb_100g, p.fat_100g, p.per, p.source, p.status,
         p.disputed, p.scan_count,
         (select jsonb_build_object('kcal', o.kcal_100g, 'prot', o.prot_100g, 'carb', o.carb_100g, 'fat', o.fat_100g, 'per', o.per)
            from public.off_values o where o.barcode = p.barcode),
         coalesce((select jsonb_agg(g.v order by g.n desc, g.latest desc) from (
           select count(*) as n, max(q.updated_at) as latest,
                  jsonb_build_object('kcal', q.kcal_100g, 'prot', q.prot_100g, 'carb', q.carb_100g, 'fat', q.fat_100g,
                                     'per', q.per, 'count', count(*)) as v
             from public.product_proposals q where q.barcode = p.barcode
            group by q.kcal_100g, q.prot_100g, q.carb_100g, q.fat_100g, q.per) g), '[]'::jsonb)
  from public.products p
  where case when p_barcode is null
    then (p.disputed or p.status in ('proposed', 'suspect')) and (p.disputed or p.status = 'proposed' or p.scan_count > 0)
    else p.barcode = p_barcode end
  order by p.disputed desc, p.scan_count desc, p.updated_at desc, p.barcode
  limit 50
$$;

/* Valeurs fixées par un administrateur : prioritaires jusqu'au déverrouillage. Faux si le produit n'existe pas. */
create function public.product_admin_decide(
  p_barcode text, p_name text, p_brand text, p_kcal numeric, p_prot numeric, p_carb numeric, p_fat numeric, p_per text
) returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.lock_product(p_barcode);
  if not exists (select 1 from public.products p where p.barcode = p_barcode) then
    return false;
  end if;
  insert into public.product_reviews as r (barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per)
  values (p_barcode, btrim(p_name), nullif(btrim(p_brand), ''), p_kcal, p_prot, p_carb, p_fat, p_per)
  on conflict (barcode) do update
    set name = excluded.name, brand = excluded.brand, kcal_100g = excluded.kcal_100g, prot_100g = excluded.prot_100g,
        carb_100g = excluded.carb_100g, fat_100g = excluded.fat_100g, per = excluded.per, decided_at = now();
  perform public.recompute_product(p_barcode);
  return true;
end;
$$;

/* Décision retirée : le produit suit de nouveau OFF et les propositions. Faux s'il n'y avait pas de décision. */
create function public.product_admin_unlock(p_barcode text) returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.lock_product(p_barcode);
  delete from public.product_reviews r where r.barcode = p_barcode;
  if not found then
    return false;
  end if;
  perform public.recompute_product(p_barcode);
  return true;
end;
$$;

-- ---------- Privilèges ----------

revoke all on table public.off_values, public.product_reviews from public, anon, authenticated;
revoke all on function
  public.macro_issue(numeric, numeric, numeric, numeric, text), public.import_off_products(jsonb),
  public.search_products(text), public.product_admin_list(text),
  public.product_admin_decide(text, text, text, numeric, numeric, numeric, numeric, text), public.product_admin_unlock(text)
  from public, anon, authenticated;
grant execute on function public.search_products(text) to authenticated, service_role;
grant select, insert, update, delete on table public.off_values, public.product_reviews to service_role;
grant execute on function
  public.import_off_products(jsonb), public.product_admin_list(text),
  public.product_admin_decide(text, text, text, numeric, numeric, numeric, numeric, text), public.product_admin_unlock(text)
  to service_role;

-- ---------- Produits existants ----------

insert into public.off_values (barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per, quantity)
select barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per, quantity from public.products where source = 'off';

do $$
declare b text;
begin
  for b in select p.barcode from public.products p loop
    perform public.recompute_product(b);
  end loop;
end $$;

alter table public.products validate constraint products_source_status;
