"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ds/button";
import { useToast } from "@/components/ds/toast";
import { deleteStringProductAction } from "@/app/inventory/actions";

/** Permanent delete — reserved for a mistaken entry (brief §33), separate
 * from ArchiveProductButton. Untouched receipts (nothing sold, used in a
 * job, or otherwise deducted) are deleted along with the product; blocked
 * server-side the moment any real activity exists on it instead. */
export function DeleteProductButton({ productId }: { productId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  if (confirming) {
    return (
      <div className="form-danger" style={{ maxWidth: 440 }}>
        <p>
          <strong>Delete this string product permanently?</strong> This removes it — and any stock received against it that hasn&rsquo;t been touched yet — from the inventory catalogue for good. It cannot be undone. If any of its stock has been sold, used in a job, or otherwise adjusted, the delete is blocked; archive it instead.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button
            size="sm"
            variant="danger"
            disabled={pending}
            onClick={() => {
              startTransition(async () => {
                const result = await deleteStringProductAction(productId);
                if (result.status === "deleted") {
                  toast("String product deleted");
                  router.push("/inventory");
                } else {
                  setError("Some of this product's stock has been sold, used, or adjusted, so it can't be deleted — archive it instead.");
                  setConfirming(false);
                }
              });
            }}
          >
            {pending ? "Deleting…" : "Delete permanently"}
          </Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
      <Button
        size="sm"
        variant="ghost"
        iconLeft="trash"
        style={{ color: "var(--signal-danger)" }}
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
      >
        Delete product
      </Button>
      {error ? <span style={{ fontSize: 12.5, color: "var(--signal-danger)", maxWidth: 260, textAlign: "right" }}>{error}</span> : null}
    </div>
  );
}
