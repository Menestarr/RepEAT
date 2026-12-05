import type { SupabaseClient } from '@supabase/supabase-js';
import { householdMessage, INVALID_INVITE_MESSAGE } from './householdErrors';
import { normalizeInviteCode } from './inviteCode';
import type { Household, HouseholdRole } from './remote';
import { parseHousehold } from './supabaseRemote';

export type Member = { userId: string; displayName: string | null; role: HouseholdRole; joinedAt: string };
export type Invite = { code: string; expiresAt: string };

/** Erreur lisible d'une action du foyer ou du profil. */
export class HouseholdError extends Error {}

type Row = Record<string, unknown>;

function parseMembers(data: unknown): Member[] {
  if (!Array.isArray(data)) throw new HouseholdError('Réponse du serveur inattendue (membres).');
  return (data as Row[]).map((r) => ({
    userId: String(r.user_id),
    displayName: typeof r.display_name === 'string' ? r.display_name : null,
    role: r.role === 'owner' ? 'owner' : 'member',
    joinedAt: String(r.joined_at),
  }));
}

function parseInvite(data: unknown): Invite {
  const r = data as Row | null;
  if (typeof r?.code !== 'string' || typeof r.expires_at !== 'string') {
    throw new HouseholdError('Réponse du serveur inattendue (invitation).');
  }
  return { code: r.code, expiresAt: r.expires_at };
}

/** Appels du foyer (SPEC v1.6 §2.3) et du profil. Erreurs traduites en HouseholdError. */
export function createHouseholdApi(client: SupabaseClient) {
  async function call(fn: string, args?: Row): Promise<unknown> {
    const res = await client.rpc(fn, args);
    if (res.error) throw new HouseholdError(householdMessage(res));
    return res.data;
  }

  return {
    async current(): Promise<Household | null> {
      return parseHousehold(await call('my_household'));
    },
    async members(): Promise<Member[]> {
      return parseMembers(await call('household_members'));
    },
    async create(name: string): Promise<void> {
      await call('create_household', { name: name.trim() });
    },
    async rename(name: string): Promise<void> {
      await call('rename_household', { name: name.trim() });
    },
    async invite(): Promise<Invite> {
      return parseInvite(await call('create_invite'));
    },
    /** Code refusé (inconnu, expiré, utilisé) : réponse false, pas une erreur (tentative comptée par le serveur). */
    async join(code: string): Promise<void> {
      if ((await call('join_household', { code: normalizeInviteCode(code) })) !== true) {
        throw new HouseholdError(INVALID_INVITE_MESSAGE);
      }
    },
    async leave(): Promise<void> {
      await call('leave_household');
    },
    async remove(userId: string): Promise<void> {
      await call('remove_member', { member: userId });
    },
    async displayName(userId: string): Promise<string | null> {
      const res = await client.from('profiles').select('display_name').eq('user_id', userId).maybeSingle();
      if (res.error) throw new HouseholdError(householdMessage(res));
      const row = res.data as Row | null;
      return typeof row?.display_name === 'string' ? row.display_name : null;
    },
    /** Nom vide : profil supprimé (les membres voient alors « Sans nom »). */
    async setDisplayName(userId: string, name: string): Promise<void> {
      const clean = name.trim();
      const res = clean
        ? await client.from('profiles').upsert({ user_id: userId, display_name: clean, updated_at: new Date().toISOString() })
        : await client.from('profiles').delete().eq('user_id', userId);
      if (res.error) throw new HouseholdError(householdMessage(res));
    },
  };
}

export type HouseholdApi = ReturnType<typeof createHouseholdApi>;
