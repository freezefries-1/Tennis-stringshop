"use client";

import { useState } from "react";
import { Field } from "@/components/ds/field";
import { Input } from "@/components/ds/input";
import { Button } from "@/components/ds/button";
import { Card } from "@/components/ds/card";
import { Dialog } from "@/components/ds/dialog";
import { quickCreateBrand, quickCreateSeries, type RacketBrand, type RacketSeries } from "./racket-picker-actions";

/** Replaces separately adding a brand, waiting for it to save, then
 * separately adding a series under it — the two-step sequence a brand new
 * racket (neither brand nor series exists yet) always needed, which is
 * what "add it to the database" actually meant most of the time. One
 * panel, one save, both created (or reused if either name already
 * matches — same dedup quickCreateBrand/quickCreateSeries always did).
 * Only used where NEITHER exists yet; adding just a series under an
 * already-picked brand is already a single field and stays as-is.
 *
 * `asDialog` switches presentation only — same fields, same save logic —
 * between an inline card (the catalogue's own Add Model page, where this
 * sits alongside a page that's already entirely about building the
 * catalogue) and a popup (the customer racket form, where it's an aside
 * from the task actually at hand: adding this customer's racket). */
export function BrandSeriesQuickAdd({
  initialBrandName,
  onCreated,
  onCancel,
  asDialog = false,
}: {
  initialBrandName: string;
  onCreated: (brand: RacketBrand, series: RacketSeries) => void;
  onCancel: () => void;
  asDialog?: boolean;
}) {
  const [brandName, setBrandName] = useState(initialBrandName);
  const [seriesName, setSeriesName] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!brandName.trim() || !seriesName.trim()) return;
    setSaving(true);
    const brand = await quickCreateBrand(brandName);
    const series = await quickCreateSeries(brand.id, seriesName);
    setSaving(false);
    onCreated(brand, series);
  };

  const fields = (
    <div className="form-grid">
      <Field label="Brand name" required>
        <Input value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="Yonex, Wilson, Head…" style={{ width: "100%" }} autoFocus={asDialog} />
      </Field>
      <Field label="Series name" required>
        <Input value={seriesName} onChange={(e) => setSeriesName(e.target.value)} placeholder="EZONE, Blade…" style={{ width: "100%" }} />
      </Field>
    </div>
  );

  const saveButton = (
    <Button type="button" size="sm" disabled={saving || !brandName.trim() || !seriesName.trim()} onClick={save}>
      {saving ? "Saving…" : "Save"}
    </Button>
  );
  const cancelButton = (
    <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
      Cancel
    </Button>
  );

  if (asDialog) {
    return (
      <Dialog open title="Add brand & series" description="Neither exists yet — add both at once, then pick or add the model next." onClose={onCancel} footer={<>{cancelButton}{saveButton}</>} width={800}>
        {fields}
      </Dialog>
    );
  }

  return (
    <Card tone="sunken" padding="16px" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="lab">Add brand &amp; series</div>
      {fields}
      <div style={{ display: "flex", gap: 8 }}>
        {saveButton}
        {cancelButton}
      </div>
    </Card>
  );
}
