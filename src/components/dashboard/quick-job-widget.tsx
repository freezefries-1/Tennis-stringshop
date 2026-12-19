"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ds/card";
import { Button } from "@/components/ds/button";
import { Field } from "@/components/ds/field";
import { Input } from "@/components/ds/input";
import { Dialog } from "@/components/ds/dialog";
import { RacketPicker } from "@/components/jobs/racket-picker";
import { fetchCustomersForPos, quickCreateCustomerForPos } from "@/app/pos/actions";
import type { PickerCustomer } from "@/lib/sales";
import type { RacketWithSpecs } from "@/lib/rackets";

function QuickAddCustomer({ initialName, onCreated, onCancel }: { initialName: string; onCreated: (c: PickerCustomer) => void; onCancel: () => void }) {
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);

  return (
    <Dialog
      open
      title="Add customer"
      onClose={onCancel}
      footer={
        <>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || !name.trim() || !phone.trim()}
            onClick={async () => {
              setSaving(true);
              const created = await quickCreateCustomerForPos(name, phone);
              setSaving(false);
              onCreated(created);
            }}
          >
            {saving ? "Saving…" : "Save customer"}
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} style={{ width: "100%" }} />
        </Field>
        <Field label="Phone" required>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" style={{ width: "100%" }} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Dashboard quick-entry point into the Phase 4 job flow. Picks a customer
 * and racket inline (reusing jobs/racket-picker.tsx as-is), then hands off
 * to the real /jobs/new form via ?repeat=1 — which auto-fills the previous
 * setup for that racket when one exists — rather than re-implementing the
 * job form's own validation/creation logic here. */
export function QuickJobWidget() {
  const [customer, setCustomer] = useState<PickerCustomer | null>(null);
  const [racket, setRacket] = useState<RacketWithSpecs | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<PickerCustomer[]>([]);
  const [quickAdd, setQuickAdd] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let active = true;
    const t = setTimeout(async () => {
      const r = await fetchCustomersForPos(q);
      if (active) setResults(r);
    }, 150);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query]);

  function reset() {
    setCustomer(null);
    setRacket(null);
    setQuery("");
  }

  return (
    <Card padding="18px" style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0, maxWidth: 480 }}>
      <div className="lab">New string job</div>
      {!customer ? (
        <Field label="Customer">
          <div style={{ position: "relative" }}>
            <Input
              placeholder="Search name, phone or customer ID…"
              value={query}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onBlur={() => setTimeout(() => setOpen(false), 150)}
              style={{ width: "100%" }}
            />
            {open && query.trim() ? (
              <div className="results" style={{ maxHeight: 240 }}>
                {results.length === 0 ? (
                  <div className="res-empty">No match for &ldquo;{query.trim()}&rdquo;.</div>
                ) : (
                  results.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="res"
                      onMouseDown={() => {
                        setCustomer(c);
                        setQuery("");
                      }}
                    >
                      <span className="res-t">{c.name}</span>
                      <span className="res-s num">
                        {c.code} · {c.phone}
                      </span>
                    </button>
                  ))
                )}
                <button type="button" className="res" onMouseDown={() => setQuickAdd(query.trim())}>
                  <span className="res-t" style={{ color: "var(--court-600)" }}>
                    + Add customer &ldquo;{query.trim()}&rdquo;
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        </Field>
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, height: 38, padding: "0 12px", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)", background: "var(--paper-100)" }}>
            <span style={{ flex: 1, fontSize: 15 }}>
              {customer.name} · {customer.code}
            </span>
            <button type="button" onClick={reset} style={{ border: "none", background: "none", color: "var(--ink-400)", cursor: "pointer", fontSize: 13 }}>
              Change
            </button>
          </div>
          <RacketPicker customerId={customer.id} selected={racket} onSelect={setRacket} />
        </>
      )}
      {customer && racket ? (
        <Link href={`/jobs/new?customerId=${customer.id}&racketId=${racket.id}&repeat=1`} style={{ textDecoration: "none" }}>
          <Button iconLeft="plus" style={{ width: "100%" }}>
            Start job
          </Button>
        </Link>
      ) : null}
      {quickAdd !== null ? (
        <QuickAddCustomer
          initialName={quickAdd}
          onCancel={() => setQuickAdd(null)}
          onCreated={(c) => {
            setCustomer(c);
            setQuickAdd(null);
            setQuery("");
          }}
        />
      ) : null}
    </Card>
  );
}
