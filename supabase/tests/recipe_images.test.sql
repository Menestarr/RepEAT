-- v1.25 (migration 16) : images des recettes, catalogue du foyer, move_catalog.
begin;

create function pg_temp.h() returns uuid language sql as $$ select current_setting('tests.h')::uuid $$;
grant execute on function pg_temp.h() to authenticated;
create function pg_temp.owned(e jsonb, owner uuid) returns jsonb language sql as $$ select e || jsonb_build_object('owner', owner) $$;
grant execute on function pg_temp.owned(jsonb, uuid) to authenticated;

-- Type accepté chez l'utilisateur ; même id que la recette, autre type : pas de conflit.
select tests.act_as('alice');
select tests.check(tests.push(jsonb_build_array(
  tests.entity('recipes', '80000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z',
    '{"name": "Poke", "category": "plat", "archived": false, "emoji": "🍣"}'),
  tests.entity('recipeImages', '80000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z',
    '{"type": "image/webp", "data": "UklGRg==", "width": 320, "height": 240, "source": "web"}'))) = 2,
  'recette et image de même id acceptées');

-- Création du foyer : l'image passe dans le foyer avec la recette (move_catalog).
select set_config('tests.h', public.create_household('Maison')::text, true);
select tests.check(
  (select array_agg(kind || ':' || (owner_id = pg_temp.h())::text order by kind) from public.entities)
    = array['recipeImages:true', 'recipes:true'],
  'move_catalog : image et recette au foyer');

-- Dans le foyer : image acceptée, dernière écriture gagnante (tombstone plus récent).
select tests.check(tests.push(jsonb_build_array(pg_temp.owned(
  tests.entity('recipeImages', '80000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z',
    '{"type": "image/webp", "data": "", "width": 320, "height": 240, "source": "web", "deleted_at": "2026-01-02T00:00:00.000Z"}'),
  pg_temp.h()))) = 1, 'tombstone de l''image au foyer');
select tests.check(
  (select deleted from public.entities where kind = 'recipeImages' and owner_id = pg_temp.h()),
  'image marquée supprimée');

-- Bob rejoint : il lit l'image du foyer.
select set_config('tests.code', public.create_invite() ->> 'code', true);
reset role;
select tests.act_as('bob');
select tests.check(public.join_household(current_setting('tests.code')), 'bob rejoint');
select tests.check((select count(*) from public.entities where kind = 'recipeImages') = 1, 'bob voit l''image du foyer');

-- Départs : l'image revient à la dernière membre avec le reste du catalogue.
select public.leave_household();
reset role;
select tests.act_as('alice');
select public.leave_household();
reset role;
select tests.check(
  exists (select from public.entities where owner_id = (select id from tests.ids where name = 'alice') and kind = 'recipeImages')
    and not exists (select from public.entities where owner_id = pg_temp.h()),
  'dernier départ : l''image revient à la dernière membre');

rollback;
