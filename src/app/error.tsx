"use client";

import { useEffect } from "react";
import { Button } from "@/components/ds/button";
import { Icon } from "@/components/ds/icon";

/** Root error boundary — without this, any unhandled error on any route
 * fell through to Next's generic unbranded error page. Next.js requires
 * this file be a Client Component. `reset()` re-renders the segment that
 * threw without a full page reload, so "Try again" can actually work for a
 * transient failure (e.g. a dropped DB connection) rather than just being
 * a relabelled refresh. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 14, maxWidth: 480, padding: "40px 0" }}>
      <Icon name="alert-circle" size={28} color="var(--signal-danger)" />
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <h2 style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-heading-m)", fontWeight: "var(--weight-semibold)", margin: 0 }}>
          Something went wrong
        </h2>
        <p style={{ margin: 0, fontFamily: "var(--font-body)", fontSize: "var(--text-body-m)", color: "var(--text-secondary)" }}>
          This page hit an unexpected error. Nothing on it has been saved or changed because of this.
        </p>
      </div>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
