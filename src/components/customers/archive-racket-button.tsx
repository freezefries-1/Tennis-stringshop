"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ds/button";
import { useConfirm } from "@/components/ds/use-confirm";
import { useToast } from "@/components/ds/toast";
import { archiveRacketAction } from "@/app/customers/racket-actions";

export function ArchiveRacketButton({ customerId, racketId, archived }: { customerId: string; racketId: string; archived: boolean }) {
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
          if (!done && !(await confirm({ title: "Archive racket?", description: "It disappears from the customer's active racket list but nothing is deleted, and it can be unarchived later.", confirmLabel: "Archive" }))) return;
          startTransition(async () => {
            await archiveRacketAction(customerId, racketId, !done);
            setDone((d) => !d);
            toast(done ? "Racket unarchived" : "Racket archived");
            router.refresh();
          });
        }}
      >
        {done ? "Unarchive racket" : "Archive racket"}
      </Button>
    </>
  );
}
