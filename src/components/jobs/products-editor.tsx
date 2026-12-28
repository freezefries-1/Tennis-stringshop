"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ds/input";
import { Field } from "@/components/ds/field";
import { Icon } from "@/components/ds/icon";
import { formatCents } from "@/lib/format";
import { fetchProductsForJobPicker } from "@/app/jobs/actions";
import type { ProductLineValues } from "@/lib/job-form-types";

export function productLineTotalCents(line: ProductLineValues): number {
  return Math.round((Number.parseFloat(line.unitPrice) || 0) * 100) * (Number.parseInt(line.quantity, 10) || 0);
}

type Result = Awaited<ReturnType<typeof fetchProductsForJobPicker>>[number];

/** Retail products bought along with the stringing. Stock is only deducted
 * when the job completes and its Sale is created, so nothing here blocks on
 * availability — the count is shown so a shortage isn't a surprise later. */
export function ProductsEditor({ products, onChange }: { products: ProductLineValues[]; onChange: (products: ProductLineValues[]) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ query: string; results: Result[] } | null>(null);
  const query = q.trim();

  useEffect(() => {
    if (!query) return;
    let active = true;
    const t = setTimeout(async () => {
      const results = await fetchProductsForJobPicker(query);
      if (active) setFound({ query, results });
    }, 150);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query]);

  const update = (i: number, patch: Partial<ProductLineValues>) => onChange(products.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));

  const add = (r: Result) => {
    const existing = products.findIndex((p) => p.productId === r.id);
    if (existing >= 0) update(existing, { quantity: String((Number.parseInt(products[existing].quantity, 10) || 0) + 1) });
    else onChange([...products, { productId: r.id, label: r.label, quantity: "1", unitPrice: r.defaultSellingPriceCents != null ? (r.defaultSellingPriceCents / 100).toFixed(2) : "" }]);
    setQ("");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {products.map((p, i) => (
        <div key={p.productId} style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 14px", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)" }}>
          <div className="row-t">{p.label}</div>
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
            <Field label="Qty" style={{ width: 64, minWidth: 0 }} htmlFor={`product-qty-${i}`}>
              <Input id={`product-qty-${i}`} type="number" inputMode="numeric" min="1" step="1" value={p.quantity} onChange={(e) => update(i, { quantity: e.target.value })} style={{ width: "100%", minWidth: 0 }} />
            </Field>
            <Field label="Unit price" style={{ width: 90, minWidth: 0 }} htmlFor={`product-price-${i}`}>
              <Input id={`product-price-${i}`} type="number" inputMode="decimal" min="0" step="0.01" value={p.unitPrice} onChange={(e) => update(i, { unitPrice: e.target.value })} placeholder="0.00" style={{ width: "100%", minWidth: 0 }} />
            </Field>
            <div className="num" style={{ flex: 1, minWidth: 60, textAlign: "right", paddingBottom: 9, fontSize: 14.5 }}>
              {formatCents(productLineTotalCents(p))}
            </div>
            <button type="button" onClick={() => onChange(products.filter((_, idx) => idx !== i))} aria-label={`Remove ${p.label}`} style={{ border: "none", background: "none", color: "var(--ink-400)", cursor: "pointer", paddingBottom: 9 }}>
              <Icon name="trash" size={16} />
            </button>
          </div>
        </div>
      ))}
      <Input
        iconLeft="search"
        placeholder="Search products to add"
        aria-label="Search products to add"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        // Enter here means "search", never "save the whole job".
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
        style={{ width: "100%" }}
      />
      {query && found ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 200, overflowY: "auto" }}>
          {found.results.length === 0 ? (
            <div className="row-s">No match.</div>
          ) : (
            found.results.map((r) => (
              <button key={r.id} type="button" className="res" onClick={() => add(r)}>
                <span className="res-t">{r.label}</span>
                <span className="res-s num">
                  {r.defaultSellingPriceCents != null ? formatCents(r.defaultSellingPriceCents) : "No price set"}
                  {r.trackInventory ? ` · ${r.available} in stock` : ""}
                </span>
              </button>
            ))
          )}
        </div>
      ) : null}
      {products.length ? <div className="row-s">Stock is deducted when the job is marked completed.</div> : null}
    </div>
  );
}
