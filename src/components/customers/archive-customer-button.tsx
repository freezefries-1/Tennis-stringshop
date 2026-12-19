"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ds/button";
import { useConfirm } from "@/components/ds/use-confirm";
import { useToast } from "@/components/ds/toast";
import { archiveCustomerAction } from "@/app/customers/actions";

export function ArchiveCustomerButton({ customerId, archived }: { customerId: string; archived: boolean }) {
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
          if (!done && !(await confirm({ title: "Archive customer?", description: "They disappear from the active customer list but nothing is deleted, and it can be unarchived later.", confirmLabel: "Archive" }))) return;
          startTransition(async () => {
            await archiveCustomerAction(customerId, !done);
            setDone((d) => !d);
            toast(done ? "Customer unarchived" : "Customer archived");
            router.refresh();
          });
        }}
      >
        {done ? "Unarchive customer" : "Archive customer"}
      </Button>
    </>
  );
}
