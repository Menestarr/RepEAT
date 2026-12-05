-- RepEAT v1.7 : base commune des produits scannés (SPEC-v1.7.md §3).
--
-- products : un produit par code-barres, partagé par tous les comptes, sans lien avec qui l'a scanné.
--   source 'off'  : valeurs d'Open Food Facts (status 'verified'), toujours prioritaires ;
--   source 'user' : produit inconnu d'OFF, saisi par des utilisateurs : 'proposed', puis 'confirmed' quand
--                   deux comptes au moins ont saisi des valeurs concordantes.
-- product_scans : qui a scanné ou ajouté quel produit, pour compter les comptes distincts (scan_count). Jamais
--   lisible par les clients ; supprimé avec le compte.
-- product_proposals : valeurs saisies par chaque compte pour un produit inconnu d'OFF. Jamais lisible par les
--   clients ; supprimé avec le compte.

create extension if not exists pg_trgm with schema extensions;

-- ---------- Recherche ----------

/* Texte de recherche : minuscules, sans accents ni ponctuation. Sans extension unaccent (dépendance évitée). */
create function public.fold_text(t text) returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  -- Majuscules accentuées traduites explicitement : lower() ne les traite pas sous la locale C.
  select btrim(regexp_replace(
    lower(replace(replace(replace(replace(
      translate(coalesce(t, ''),
        'àâäáãåāçćčéèêëēėęíìîïīñńóòôöõøōúùûüūýÿžÀÂÄÁÃÅĀÇĆČÉÈÊËĒĖĘÍÌÎÏĪÑŃÓÒÔÖÕØŌÚÙÛÜŪÝŸŽ',
        'aaaaaaaccceeeeeeeiiiiinnooooooouuuuuyyzaaaaaaaccceeeeeeeiiiiinnooooooouuuuuyyz'),
      'œ', 'oe'), 'Œ', 'oe'), 'æ', 'ae'), 'Æ', 'ae')),
    '[^a-z0-9]+', ' ', 'g'))
$$;

-- ---------- Tables ----------

create table public.products (
  barcode text primary key check (barcode ~ '^[0-9]{8,14}$'),
  name text not null check (char_length(name) between 1 and 120),
  brand text check (brand is null or char_length(brand) between 1 and 80),
  -- Valeurs pour 100 g ou 100 ml (per), comme sur l'emballage.
  kcal_100g numeric(5, 1) check (kcal_100g between 0 and 900),
  prot_100g numeric(4, 1) check (prot_100g between 0 and 100),
  carb_100g numeric(4, 1) check (carb_100g between 0 and 100),
  fat_100g numeric(4, 1) check (fat_100g between 0 and 100),
  per text not null check (per in ('100g', '100ml')),
  quantity text check (quantity is null or char_length(quantity) between 1 and 60),
  source text not null check (source in ('off', 'user')),
  status text not null check (status in ('verified', 'proposed', 'confirmed')),
  scan_count integer not null default 0 check (scan_count >= 0),
  search_text text not null generated always as (public.fold_text(name || ' ' || coalesce(brand, ''))) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_scanned_at timestamptz,
  check ((source = 'off') = (status = 'verified'))
);

create index products_search on public.products using gin (search_text extensions.gin_trgm_ops);

create table public.product_scans (
  barcode text not null references public.products (barcode) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  scanned_at timestamptz not null default now(),
  primary key (barcode, user_id)
);

create index product_scans_user on public.product_scans (user_id);

create table public.product_proposals (
  barcode text not null check (barcode ~ '^[0-9]{8,14}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  brand text check (brand is null or char_length(brand) between 1 and 80),
  kcal_100g numeric(5, 1) not null check (kcal_100g between 0 and 900),
  prot_100g numeric(4, 1) check (prot_100g between 0 and 100),
  carb_100g numeric(4, 1) check (carb_100g between 0 and 100),
  fat_100g numeric(4, 1) check (fat_100g between 0 and 100),
  per text not null check (per in ('100g', '100ml')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (barcode, user_id)
);

create index product_proposals_user_updated on public.product_proposals (user_id, updated_at);

alter table public.products enable row level security;
alter table public.product_scans enable row level security;
alter table public.product_proposals enable row level security;

-- Lecture par tout compte connecté ; aucune écriture directe (fonctions ci-dessous, service_role).
create policy products_select on public.products for select to authenticated using (true);

-- ---------- Compteur de scans ----------

/* scan_count = comptes distincts ayant scanné ou ajouté le produit ; suit aussi les suppressions de compte (cascade). */
create function public.product_scans_count() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.products set scan_count = scan_count + 1, last_scanned_at = new.scanned_at where barcode = new.barcode;
    return new;
  end if;
  update public.products set scan_count = greatest(scan_count - 1, 0) where barcode = old.barcode;
  return old;
end;
$$;

create trigger product_scans_count after insert or delete on public.product_scans
  for each row execute function public.product_scans_count();

-- ---------- Propositions ----------

/* Deux valeurs concordantes : toutes deux absentes, ou écart ≤ max(abs_tol, rel_tol × la plus grande). */
create function public.close_enough(a numeric, b numeric, abs_tol numeric, rel_tol numeric) returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select (a is null and b is null) or (a is not null and b is not null and abs(a - b) <= greatest(abs_tol, rel_tol * greatest(a, b)))
$$;

create function public.same_values(a public.product_proposals, b public.product_proposals) returns boolean
language sql
immutable
set search_path = ''
as $$
  select a.per = b.per
    and public.close_enough(a.kcal_100g, b.kcal_100g, 5, 0.05)
    and public.close_enough(a.prot_100g, b.prot_100g, 1, 0.1)
    and public.close_enough(a.carb_100g, b.carb_100g, 1, 0.1)
    and public.close_enough(a.fat_100g, b.fat_100g, 1, 0.1)
$$;

/*
 * Produit saisi par les utilisateurs, recalculé depuis les propositions : valeurs de la proposition qui recueille le
 * plus de propositions concordantes (la plus ancienne à égalité), 'confirmed' à partir de deux comptes.
 * Sans effet sur un produit OFF. Sans proposition (comptes supprimés) : le produit reste tel quel.
 * Renvoie le statut du produit, ou null s'il n'existe pas.
 */
create function public.recompute_product(b text) returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  best record;
  st text;
begin
  select p.*, (select count(*) from public.product_proposals q where q.barcode = b and public.same_values(p, q)) as votes
    into best
    from public.product_proposals p
   where p.barcode = b
   order by votes desc, p.created_at, p.user_id
   limit 1;
  if not found then
    return (select status from public.products where barcode = b);
  end if;
  st := case when best.votes >= 2 then 'confirmed' else 'proposed' end;
  insert into public.products as t (barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per, source, status)
  values (b, best.name, best.brand, best.kcal_100g, best.prot_100g, best.carb_100g, best.fat_100g, best.per, 'user', st)
  on conflict (barcode) do update
    set name = excluded.name, brand = excluded.brand, kcal_100g = excluded.kcal_100g, prot_100g = excluded.prot_100g,
        carb_100g = excluded.carb_100g, fat_100g = excluded.fat_100g, per = excluded.per, status = excluded.status,
        updated_at = now()
    where t.source = 'user';
  return (select status from public.products where barcode = b);
end;
$$;

/* Proposition retirée (compte supprimé) : le produit suit les propositions restantes. */
create function public.product_proposals_deleted() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.recompute_product(old.barcode);
  return old;
end;
$$;

create trigger product_proposals_deleted after delete on public.product_proposals
  for each row execute function public.product_proposals_deleted();

/* Une écriture à la fois par produit : propositions et données OFF concurrentes. */
create function public.lock_product(b text) returns void
language sql
volatile
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('repeat.product:' || b, 0))
$$;

/*
 * Valeurs saisies par l'appelant pour un produit (création d'un aliment après un scan sans résultat, ou
 * vérification d'un produit déjà proposé). Remplace sa proposition précédente pour ce code. 30 par heure au plus.
 * Renvoie le statut du produit : 'verified' si OFF le connaît (proposition ignorée), sinon 'proposed' ou 'confirmed'.
 */
create function public.propose_product(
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

/* Produit ajouté depuis la recherche : compté comme utilisé par l'appelant. Sans effet si le produit n'existe pas. */
create function public.note_product(barcode text) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  insert into public.product_scans (barcode, user_id)
  select p.barcode, uid from public.products p where p.barcode = note_product.barcode
  on conflict do nothing;
end;
$$;

/*
 * Produit trouvé dans Open Food Facts (Edge Function off-product, service_role) : enregistré ou mis à jour, il
 * remplace un produit saisi par les utilisateurs ; scan de l'utilisateur noté. p : OffProduct (normalize.ts).
 */
create function public.save_off_product(p jsonb, uid uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  b text := p ->> 'barcode';
  n text := left(coalesce(nullif(p ->> 'name', ''), nullif(p ->> 'brand', '')), 120);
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
    b, n, left(nullif(p ->> 'brand', ''), 80),
    least((p ->> 'kcal_100g')::numeric, 900), least((p ->> 'prot_100g')::numeric, 100),
    least((p ->> 'carb_100g')::numeric, 100), least((p ->> 'fat_100g')::numeric, 100),
    coalesce(p ->> 'per', '100g'), left(nullif(p ->> 'quantity', ''), 60), 'off', 'verified')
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

/*
 * Recherche par nom ou marque (§3.4) : tous les mots (3 caractères au moins en tout), pluriel en s/x toléré.
 * Produits vérifiés ou confirmés d'abord, puis les plus scannés.
 */
create function public.search_products(q text)
returns table (
  barcode text, name text, brand text, kcal_100g numeric, prot_100g numeric, carb_100g numeric, fat_100g numeric,
  per text, quantity text, source text, status text, scan_count integer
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
         p.status, p.scan_count
  from public.products p, t
  where length(array_to_string(t.words, '')) >= 3
    and p.search_text like '%' || (select w from unnest(t.words) as w order by length(w) desc limit 1) || '%'
    and not exists (select 1 from unnest(t.words) as w where strpos(p.search_text, w) = 0)
  order by p.status = 'proposed', p.scan_count desc, p.name, p.barcode
  limit 20
$$;

-- ---------- Privilèges ----------

revoke all on table public.products, public.product_scans, public.product_proposals from public, anon, authenticated;
revoke all on function
  public.fold_text(text), public.product_scans_count(), public.close_enough(numeric, numeric, numeric, numeric),
  public.same_values(public.product_proposals, public.product_proposals), public.recompute_product(text),
  public.product_proposals_deleted(), public.lock_product(text),
  public.propose_product(text, text, text, numeric, numeric, numeric, numeric, text), public.note_product(text),
  public.save_off_product(jsonb, uuid), public.search_products(text)
  from public, anon, authenticated;

grant select on table public.products to authenticated;
-- search_products s'exécute avec les droits de l'appelant (lecture de products, RLS) ; fold_text y sert.
grant execute on function
  public.fold_text(text), public.search_products(text),
  public.propose_product(text, text, text, numeric, numeric, numeric, numeric, text), public.note_product(text)
  to authenticated;

grant select, insert, update, delete on table public.products, public.product_scans, public.product_proposals to service_role;
-- save_off_product (security definer) : service_role seulement, jamais un client.
grant execute on function public.save_off_product(jsonb, uuid), public.fold_text(text), public.search_products(text) to service_role;
