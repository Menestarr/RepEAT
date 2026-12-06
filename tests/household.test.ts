import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ownerOf, syncOnce } from '../src/cloud/engine';
import { householdMessage, INVALID_INVITE_MESSAGE } from '../src/cloud/householdErrors';
import { formatInviteCode, inviteShareText, isCompleteInviteCode, normalizeInviteCode } from '../src/cloud/inviteCode';
import { SERVER_OUTDATED_MESSAGE, SyncError } from '../src/cloud/remote';
import { parseHousehold, toSyncError } from '../src/cloud/supabaseRemote';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import type { Repos } from '../src/data/repos';
import { FakeRemote } from './fakeRemote';

const ALICE = '00000000-0000-4000-8000-00000000000a';
const BOB = '00000000-0000-4000-8000-00000000000b';
const CAROL = '00000000-0000-4000-8000-00000000000c';
const RIZ = { name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 };
const PHASE = { name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' };

type Device = { db: RepeatDB; repos: Repos; user: string };
const opened: RepeatDB[] = [];

async function device(user: string): Promise<Device> {
  const db = new RepeatDB(`household-${crypto.randomUUID()}`);
  await db.open();
  opened.push(db);
  return { db, repos: createDexieRepos(db), user };
}

const sync = (d: Device, server: FakeRemote) => syncOnce(d.repos.sync, server.as(d.user), d.user, () => new Date().toISOString());

const names = async (d: Device) => (await d.repos.foods.list()).map((f) => f.name).sort();
const stateKeys = async (d: Device) => (await d.db.syncState.toCollection().primaryKeys()).sort();

afterEach(async () => {
  vi.useRealTimers();
  for (const db of opened.splice(0)) await db.delete();
});

describe('routage', () => {
  it('catalogue vers le foyer, données personnelles vers l’utilisateur', () => {
    expect(ownerOf('foods', ALICE, 'F')).toBe('F');
    expect(ownerOf('recipeVersions', ALICE, 'F')).toBe('F');
    expect(ownerOf('days', ALICE, 'F')).toBe(ALICE);
    expect(ownerOf('foods', ALICE, null)).toBe(ALICE);
  });

  it('chez le foyer seulement le catalogue ; les journées d’un membre restent invisibles aux autres', async () => {
    const server = new FakeRemote();
    const f = server.createHousehold(ALICE);
    server.join(BOB, f);
    const a = await device(ALICE);
    const riz = await a.repos.foods.create(RIZ);
    await a.repos.recipes.create({ name: 'Bol', category: 'plat' }, [{ food_id: riz.id, quantity: 100, unit: 'g' }]);
    const phase = await a.repos.phases.create(PHASE);
    await sync(a, server);
    expect(server.ownersOf('foods', riz.id)).toEqual([f]);
    expect(server.ownersOf('phases', phase.id)).toEqual([ALICE]);

    const b = await device(BOB);
    await sync(b, server);
    expect(await names(b)).toEqual(['Riz']);
    expect((await b.repos.recipes.currents()).size).toBe(1);
    expect(await b.repos.phases.list()).toEqual([]);
  });
});

describe('changement de foyer', () => {
  it('entrée : le catalogue local part dans le foyer, celui des autres arrive, union par id', async () => {
    const server = new FakeRemote();
    const b = await device(BOB);
    const f = server.createHousehold(BOB);
    await b.repos.foods.create(RIZ);
    await sync(b, server);

    const a = await device(ALICE);
    await a.repos.foods.create(RIZ);
    await a.repos.foods.create({ ...RIZ, name: 'Pâtes' });
    await a.repos.phases.create(PHASE);
    await sync(a, server); // sans foyer
    expect(await a.repos.sync.cursor(ALICE)).toBeGreaterThan(0);

    server.join(ALICE, f);
    const report = await sync(a, server);
    expect(report.householdChanged).toBe(true);
    expect(report.household).toEqual({ id: f, name: 'Maison', role: 'member' });
    expect((await a.repos.sync.status()).householdId).toBe(f);
    // Deux « Riz » créés séparément restent deux aliments.
    expect(await names(a)).toEqual(['Pâtes', 'Riz', 'Riz']);
    await sync(b, server);
    expect(await names(b)).toEqual(['Pâtes', 'Riz', 'Riz']);
    expect(await b.repos.phases.list()).toEqual([]);
    expect(await a.db.outbox.count()).toBe(0);
    expect(await stateKeys(a)).toEqual([`cursor:${ALICE}`, `cursor:${f}`, 'household_id', 'last_error', 'last_success_at', 'user_id']);
  });

  it('modification hors ligne faite avant d’entrer dans un foyer : envoyée au foyer', async () => {
    const server = new FakeRemote();
    const a = await device(ALICE);
    await sync(a, server);
    server.offline = true;
    const riz = await a.repos.foods.create(RIZ);
    await expect(sync(a, server)).rejects.toThrow(SyncError);
    server.offline = false;
    const f = server.createHousehold(ALICE);
    await sync(a, server);
    expect(server.ownersOf('foods', riz.id)).toEqual([f]);
  });

  it('nouvel appareil qui rejoint avant sa première récupération : le serveur a transféré le catalogue, rien ne se perd', async () => {
    const server = new FakeRemote();
    const old = await device(ALICE);
    await old.repos.foods.create(RIZ);
    await sync(old, server);
    await old.repos.sync.eraseAll(); // seule copie restante : le serveur

    const f = server.createHousehold(BOB);
    server.join(ALICE, f); // depuis un appareil neuf, avant toute récupération
    const fresh = await device(ALICE);
    await sync(fresh, server);
    expect(await names(fresh)).toEqual(['Riz']);
    expect(server.ownersOf('foods', (await fresh.repos.foods.list())[0]!.id)).toEqual([f]);
  });

  it('sortie : le catalogue local, y compris celui des autres, reste et redevient personnel ; curseur du foyer oublié', async () => {
    const server = new FakeRemote();
    const f = server.createHousehold(BOB);
    const b = await device(BOB);
    const pates = await b.repos.foods.create({ ...RIZ, name: 'Pâtes' });
    await sync(b, server);
    server.join(ALICE, f);
    const a = await device(ALICE);
    const riz = await a.repos.foods.create(RIZ);
    await sync(a, server);
    expect(await names(a)).toEqual(['Pâtes', 'Riz']);

    server.leave(ALICE);
    const report = await sync(a, server);
    expect(report.householdChanged).toBe(true);
    expect(report.household).toBeNull();
    expect(await names(a)).toEqual(['Pâtes', 'Riz']);
    expect(server.ownersOf('foods', riz.id).sort()).toEqual([ALICE, f].sort());
    expect(server.ownersOf('foods', pates.id).sort()).toEqual([ALICE, f].sort());
    expect(await stateKeys(a)).not.toContain(`cursor:${f}`);
    expect((await a.repos.sync.status()).householdId).toBeNull();

    // Un autre appareil d'alice retrouve le catalogue dans son espace personnel.
    const a2 = await device(ALICE);
    await sync(a2, server);
    expect(await names(a2)).toEqual(['Pâtes', 'Riz']);
  });

  it('retrait par le propriétaire : envoi refusé pendant la synchronisation, la suivante bascule en personnel', async () => {
    const server = new FakeRemote();
    const f = server.createHousehold(BOB);
    server.join(ALICE, f);
    const a = await device(ALICE);
    await sync(a, server);
    const riz = await a.repos.foods.create(RIZ);
    // Retiré entre la lecture du foyer et l'envoi.
    server.beforePush = () => {
      if (server.members.has(ALICE)) server.remove(BOB, ALICE);
    };
    const err = await sync(a, server).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncError);
    expect((err as SyncError).kind).toBe('household');
    expect(await a.db.outbox.count()).toBe(1);
    await sync(a, server);
    expect(server.ownersOf('foods', riz.id)).toEqual([ALICE]);
    expect(await names(a)).toEqual(['Riz']);
  });

  it('changement de foyer : sortie de F puis entrée dans G', async () => {
    const server = new FakeRemote();
    const f = server.createHousehold(BOB);
    const g = server.createHousehold(CAROL);
    server.join(ALICE, f);
    const a = await device(ALICE);
    const riz = await a.repos.foods.create(RIZ);
    await sync(a, server);
    server.leave(ALICE);
    server.join(ALICE, g);
    await sync(a, server);
    expect(server.ownersOf('foods', riz.id).sort()).toEqual([f, g].sort());
    expect(await stateKeys(a)).toContain(`cursor:${g}`);
    expect(await stateKeys(a)).not.toContain(`cursor:${f}`);
  });

  it('dernier membre qui part : le catalogue du foyer devient le sien côté serveur', async () => {
    const server = new FakeRemote();
    const f = server.createHousehold(ALICE);
    const a = await device(ALICE);
    await a.repos.foods.create(RIZ);
    await sync(a, server);
    server.leave(ALICE);
    expect(server.households.has(f)).toBe(false);
    await sync(a, server);
    const fresh = await device(ALICE);
    await sync(fresh, server);
    expect(await names(fresh)).toEqual(['Riz']);
  });

  it('réponse du foyer en erreur : aucune synchronisation, la file est gardée', async () => {
    const server = new FakeRemote();
    const a = await device(ALICE);
    await a.repos.foods.create(RIZ);
    const remote = server.as(ALICE);
    remote.household = () => Promise.reject(new SyncError('network', 'x'));
    await expect(syncOnce(a.repos.sync, remote, ALICE, () => '')).rejects.toThrow(SyncError);
    expect(server.rows.size).toBe(0);
    expect(await a.db.outbox.count()).toBe(1);
  });
});

describe('curseurs par propriétaire', () => {
  it("migration du curseur v1.5 : devient celui de l'utilisateur", async () => {
    const server = new FakeRemote();
    const a = await device(ALICE);
    await a.db.transaction('rw', ['syncState'], () =>
      a.db.syncState.bulkPut([
        { key: 'user_id', value: ALICE },
        { key: 'cursor', value: 1 },
      ]),
    );
    server.inject(ALICE, 'phases', crypto.randomUUID(), {}); // seq 1, déjà lue par la v1.5 (invalide si relue)
    const p = await (await device(ALICE)).repos.phases.create(PHASE);
    server.inject(ALICE, 'phases', p.id, p);
    const report = await sync(a, server);
    expect(report.invalid).toEqual([]);
    expect((await a.repos.phases.list()).map((x) => x.id)).toEqual([p.id]);
    expect(await stateKeys(a)).not.toContain('cursor');
    expect(await a.repos.sync.cursor(ALICE)).toBe(2);
  });

  it('écritures entrelacées de deux propriétaires : chacun son curseur, rien de sauté', async () => {
    const server = new FakeRemote();
    const f = server.createHousehold(ALICE);
    server.join(BOB, f);
    const a = await device(ALICE);
    const b = await device(BOB);
    await sync(a, server);
    await sync(b, server);
    // Bob écrit dans le foyer, puis alice chez elle : la ligne du foyer a le seq le plus petit.
    // Récupérée après la ligne personnelle, elle serait sautée par un curseur global.
    const fromBob = await b.repos.foods.create(RIZ);
    await server.as(BOB).push([{ owner: f, kind: 'foods', id: fromBob.id, data: fromBob }]);
    const day = await a.repos.days.create('2026-11-05', 1900, []);
    await server.as(ALICE).push([{ owner: ALICE, kind: 'days', id: day.id, data: day }]);
    await sync(a, server);
    expect(await a.repos.sync.cursor(ALICE)).toBe(server.seq);
    expect(await names(a)).toEqual(['Riz']);
    expect(await a.repos.sync.cursor(f)).toBe(server.seq - 1);
  });

  it('catalogue personnel périmé (ancienne app) ignoré pendant l’appartenance au foyer', async () => {
    const server = new FakeRemote();
    const f = server.createHousehold(ALICE);
    const a = await device(ALICE);
    const riz = await a.repos.foods.create(RIZ);
    await sync(a, server);
    server.inject(ALICE, 'foods', riz.id, { ...riz, name: 'Copie v1.5', updated_at: '2030-01-01T00:00:00.000Z' });
    await sync(a, server);
    expect(await names(a)).toEqual(['Riz']);
    expect(await a.repos.sync.cursor(ALICE)).toBe(server.seq);
    expect(server.ownersOf('foods', riz.id).sort()).toEqual([ALICE, f].sort());
  });
});

describe('convergence de deux membres', () => {
  it('même recette modifiée par deux membres : la dernière écriture gagne partout', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:00:00Z'));
    const server = new FakeRemote();
    const f = server.createHousehold(ALICE);
    server.join(BOB, f);
    const a = await device(ALICE);
    const b = await device(BOB);
    const riz = await a.repos.foods.create(RIZ);
    const { recipe } = await a.repos.recipes.create({ name: 'Bol', category: 'plat' }, [{ food_id: riz.id, quantity: 100, unit: 'g' }]);
    await sync(a, server);
    await sync(b, server);

    vi.setSystemTime(new Date('2026-11-01T11:00:00Z'));
    await a.repos.recipes.updateMeta(recipe.id, { name: 'Bol d’alice' });
    await a.repos.recipes.addVersion(recipe.id, [{ food_id: riz.id, quantity: 150, unit: 'g' }]);
    vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
    await b.repos.recipes.updateMeta(recipe.id, { name: 'Bol de bob' });
    await b.repos.recipes.addVersion(recipe.id, [{ food_id: riz.id, quantity: 200, unit: 'g' }]);
    await sync(b, server);
    await sync(a, server);
    await sync(b, server);

    for (const d of [a, b]) {
      expect((await d.repos.recipes.get(recipe.id))?.name).toBe('Bol de bob');
      expect((await d.repos.recipes.current(recipe.id))?.lines[0]?.quantity).toBe(200);
      expect(await d.repos.recipes.versions(recipe.id)).toHaveLength(3);
      expect(await d.db.outbox.count()).toBe(0);
    }
  });
});

describe('codes et messages', () => {
  it('code : casse, espaces, tirets ignorés, O/I/L lus 0/1/1, affichage XXXXX-XXXXX', () => {
    expect(normalizeInviteCode(' ab0cd-efgh1 ')).toBe('AB0CDEFGH1');
    expect(normalizeInviteCode('oil')).toBe('011');
    expect(isCompleteInviteCode('abcde fghjk')).toBe(true);
    expect(isCompleteInviteCode('ABCDE-FGHJ')).toBe(false);
    expect(isCompleteInviteCode('ABCDE-FGHJU')).toBe(false);
    expect(formatInviteCode('abcdefghjk')).toBe('ABCDE-FGHJK');
    expect(inviteShareText('ABCDEFGHJK')).toBe("Code d'invitation RepEAT : ABCDE-FGHJK, valable 24 h");
  });

  it('erreurs du serveur traduites', () => {
    expect(householdMessage({ error: { code: 'RPE06', message: 'x' }, status: 400 })).toMatch(/complet/);
    expect(householdMessage({ error: { code: 'RPE07', message: 'x' }, status: 400 })).toMatch(/une heure/);
    expect(householdMessage({ error: { message: 'x' }, status: 0 })).toMatch(/injoignable/);
    expect(householdMessage({ error: { code: 'XX000', message: 'boom' }, status: 400 })).toBe('Refus du serveur : boom');
    expect(INVALID_INVITE_MESSAGE).toMatch(/expiré/);
    expect(householdMessage({ error: { code: 'RPE14', message: 'x' }, status: 400 })).toMatch(/Espace du compte plein/);
  });

  it('espace du compte plein (RPE14) : refus du serveur, non réessayé', () => {
    const err = toSyncError({ error: { code: 'RPE14', message: 'x' }, status: 400 });
    expect(err).toBeInstanceOf(SyncError);
    expect(err?.kind).toBe('server');
    expect(err?.message).toMatch(/Espace du compte plein/);
  });

  it('serveur pas à jour (entities_kind, fonction absente) : message explicite, pas le SQL brut', () => {
    const kind = toSyncError({
      error: { code: '23514', message: 'new row for relation "entities" violates check constraint "entities_kind"' },
      status: 400,
    });
    expect(kind?.kind).toBe('server');
    expect(kind?.message).toBe(SERVER_OUTDATED_MESSAGE);
    expect(toSyncError({ error: { code: 'PGRST202', message: 'x' }, status: 404 })?.message).toBe(SERVER_OUTDATED_MESSAGE);
    expect(householdMessage({ error: { code: 'PGRST202', message: 'x' }, status: 404 })).toBe(SERVER_OUTDATED_MESSAGE);
    // Autre contrainte : message du serveur, inchangé.
    expect(toSyncError({ error: { code: '23514', message: 'autre' }, status: 400 })?.message).toBe('Refus du serveur : autre');
  });

  it('réponse my_household inattendue : erreur, jamais un foyer deviné', () => {
    expect(parseHousehold(null)).toBeNull();
    expect(parseHousehold({ id: 'f', name: 'M', role: 'member' })).toEqual({ id: 'f', name: 'M', role: 'member' });
    expect(() => parseHousehold({ id: 'f' })).toThrow(SyncError);
    expect(() => parseHousehold(undefined)).toThrow(SyncError);
  });
});
