"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ds/button";
import { useConfirm } from "@/components/ds/use-confirm";
import { useToast } from "@/components/ds/toast";
import { setStringProductArchivedAction } from "@/app/inventory/actions";

/** Archived products stay selectable on historical jobs/movements/reports
 * (brief §33) — this only removes them from the SportCraft Stock picker on
 * new string jobs and the default Inventory list. */
export function ArchiveProductButton({ productId, archived }: { productId: string; archived: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState(archived);
  const { confirm, dialog } = useConfirm();
  const toast = useToast();

  return (
    <>
      {dialog}
      <Button
        size="sm"
        variant="secondary"
        disabled={pending}
        onClick={async () => {
          if (!done && !(await confirm({ title: "Archive string product?", description: "It stops appearing as selectable stock for new jobs, but stays visible on historical records and can be unarchived later.", confirmLabel: "Archive" }))) return;
          startTransition(async () => {
            await setStringProductArchivedAction(productId, !done);
            setDone((d) => !d);
            toast(done ? "Product unarchived" : "Product archived");
            router.refresh();
          });
        }}
      >
        {done ? "Unarchive product" : "Archive product"}
      </Button>
    </>
  );
}
