/**
 * Confirmation des actions destructrices (SPEC v1.3 §14) : une seule fenêtre stylée
 * (ConfirmDialog, montée dans App) à la place de window.confirm.
 */
export type ConfirmOptions = {
  title: string;
  message: string;
  /** Libellé du bouton d'action, ex. « Supprimer ». */
  confirmLabel: string;
};

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

export const confirmState: { current: Pending | null } = $state({ current: null });

/** Résout à true si l'utilisateur confirme ; false sur Annuler, ✕, Échap ou appui sur le fond. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  confirmState.current?.resolve(false);
  return new Promise((resolve) => {
    confirmState.current = { ...options, resolve };
  });
}

export function settleConfirm(ok: boolean): void {
  const c = confirmState.current;
  confirmState.current = null;
  c?.resolve(ok);
}
