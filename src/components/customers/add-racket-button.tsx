"use client";

import { useState } from "react";
import { Button } from "@/components/ds/button";
import { Dialog } from "@/components/ds/dialog";
import { RacketForm } from "./racket-form";
import { createRacketAction } from "@/app/customers/racket-actions";
import { emptyRacketFormState } from "@/lib/racket-form-types";

/** Opens the Add Racket form as a popup over whatever page triggered it
 * (the customer profile header, or its Rackets tab empty state) instead of
 * navigating to /customers/[id]/rackets/new as a separate page — the
 * dedicated form a Save still resolves through (createRacketAction redirects
 * to the new racket's own page on success) is unchanged; only how you get
 * to the blank form changed. */
export function AddRacketButton({ customerId }: { customerId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" iconLeft="plus" onClick={() => setOpen(true)}>
        Add racket
      </Button>
      {open ? (
        <Dialog open title="Add racket" onClose={() => setOpen(false)} width={760}>
          <RacketForm action={createRacketAction.bind(null, customerId)} initialState={emptyRacketFormState} submitLabel="Save racket" />
        </Dialog>
      ) : null}
    </>
  );
}
