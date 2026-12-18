"use client";

import { useCallback, useRef, useState } from "react";
import { ConfirmDialog } from "./confirm-dialog";

export interface ConfirmOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
}

/** Promise-based replacement for `if (!confirm("...")) return;` — swap that
 * line for `if (!(await confirm({ title, description }))) return;`, make the
 * enclosing handler async, and render `{dialog}` once alongside the
 * component's existing output. Resolves true/false exactly like the native
 * confirm(), but asks in the app's own ConfirmDialog instead of breaking out
 * to an unstyled system popup. */
export function useConfirm() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback((opts: ConfirmOptions) => {
    setOptions(opts);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const settle = (value: boolean) => {
    setOptions(null);
    resolver.current?.(value);
    resolver.current = null;
  };

  const dialog = options ? (
    <ConfirmDialog
      open
      title={options.title}
      description={options.description}
      confirmLabel={options.confirmLabel}
      cancelLabel={options.cancelLabel}
      tone={options.tone}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  ) : null;

  return { confirm, dialog };
}
