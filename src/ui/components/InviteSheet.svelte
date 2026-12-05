<script lang="ts">
  /** Code d'invitation tout juste créé : affiché une seule fois, en grand, à partager (SPEC v1.6 §3.3). */
  import type { Invite } from '../../cloud/household';
  import { formatInviteCode, inviteShareText } from '../../cloud/inviteCode';
  import { formatDateTimeFr } from '../../domain/dates';
  import { shareOrCopyText } from '../../platform';
  import { notify } from '../toast.svelte';
  import BottomSheet from './BottomSheet.svelte';

  let { invite, onclose }: { invite: Invite | null; onclose: () => void } = $props();

  async function share() {
    if (!invite) return;
    const result = await shareOrCopyText(inviteShareText(invite.code));
    if (result === 'copied') notify('Code copié.');
    if (result === 'failed') notify('Partage impossible : recopiez le code.', 'error');
  }
</script>

<BottomSheet open={invite !== null} title="Inviter dans le foyer" {onclose}>
  {#if invite}
    <p class="code num">{formatInviteCode(invite.code)}</p>
    <p class="small muted center">
      Valable jusqu'au {formatDateTimeFr(invite.expiresAt)}, pour une seule personne. Il ne sera plus affiché ensuite.
    </p>
    <div class="actions">
      <button onclick={onclose}>Fermer</button>
      <button class="primary" onclick={share}>Partager</button>
    </div>
  {/if}
</BottomSheet>

<style>
  .code {
    font-family: ui-monospace, 'SF Mono', Menlo, monospace;
    font-size: 2rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-align: center;
    margin: 0.5rem 0 0.75rem;
    padding: 0.75rem 0.5rem;
    border-radius: var(--radius-sm);
    background: var(--surface-2);
    user-select: all;
    -webkit-user-select: all;
  }
  .center {
    text-align: center;
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    margin-top: 1rem;
  }
  .actions button {
    min-height: 50px;
  }
</style>
