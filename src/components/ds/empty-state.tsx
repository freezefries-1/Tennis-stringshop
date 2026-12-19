import type { ReactNode } from "react";
import { Icon } from "./icon";

/** Pairs the plain-text ".rec-empty" message every list page already used
 * with a small, contextually relevant icon — the same "No X yet." copy,
 * just no longer just gray text on its own. */
export function EmptyState({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <div className="rec-empty">
      <div style={{ display: "flex", justifyContent: "center", marginBottom: 10 }}>
        <Icon name={icon} size={28} color="var(--ink-300)" />
      </div>
      {children}
    </div>
  );
}
