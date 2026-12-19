"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ds/button";
import { useConfirm } from "@/components/ds/use-confirm";
import { useToast } from "@/components/ds/toast";
import { archiveModelAction } from "@/app/catalogue/actions";

export function ArchiveModelButton({ modelId, archived }: { modelId: string; archived: boolean }) {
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
          if (!done && !(await confirm({ title: "Archive racket model?", description: "It stays visible on any customer racket that already uses it, and can be un-archived later.", confirmLabel: "Archive" }))) return;
          startTransition(async () => {
            await archiveModelAction(modelId, !done);
            setDone((d) => !d);
            toast(done ? "Model unarchived" : "Model archived");
          });
        }}
      >
        {done ? "Unarchive" : "Archive"}
      </Button>
    </>
  );
}
