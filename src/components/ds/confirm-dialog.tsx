"use client";

import { Button } from "./button";
import { Dialog } from "./dialog";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The styled replacement for the browser's native confirm() — same Dialog
 * primitive every other popup in the app uses, so a destructive/reversible
 * action asks in the app's own voice instead of breaking out to an
 * unstyled system dialog. See useConfirm() for the usual way to drive this. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "default",
  pending = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onCancel}
      width={440}
      footer={
        <>
          <Button size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button size="sm" variant={tone === "danger" ? "danger" : "primary"} disabled={pending} onClick={onConfirm}>
            {pending ? `${confirmLabel}…` : confirmLabel}
          </Button>
        </>
      }
    >
      <p style={{ margin: 0, fontFamily: "var(--font-body)", fontSize: "var(--text-body-m)", lineHeight: "var(--lh-body-m)", color: "var(--text-secondary)" }}>
        {description}
      </p>
    </Dialog>
  );
}
