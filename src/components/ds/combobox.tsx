"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Input } from "@/components/ds/input";
import { Field } from "@/components/ds/field";

function norm(s: string) {
  return s.trim().toLowerCase();
}

/** One search-to-filter dropdown (used for Brand/Series/Model pickers in
 * both the customer racket form and the catalogue's model form), with an
 * inline "+ Add new …" row when nothing matches the typed query. */
export function Combobox<T>({
  label,
  placeholder,
  options,
  getLabel,
  getKey,
  selected,
  onSelect,
  disabled,
  loading,
  addNewLabel,
  onAddNew,
}: {
  label: string;
  placeholder: string;
  options: T[];
  getLabel: (t: T) => string;
  getKey: (t: T) => string;
  selected: T | null;
  onSelect: (t: T | null) => void;
  disabled?: boolean;
  loading?: boolean;
  addNewLabel: string;
  onAddNew: (query: string) => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const filtered = q.trim() ? options.filter((o) => norm(getLabel(o)).includes(norm(q))) : options;

  useEffect(() => {
    if (!open) return;
    // The dropdown is portaled to <body> (position:fixed) specifically so it
    // isn't clipped by a Dialog's scrollable body — see Dialog's own comment
    // about overflow-y:auto. Re-measuring every frame (rather than only on
    // scroll/resize events) is deliberate: on mobile, the on-screen keyboard
    // appearing and the browser's address bar collapsing both shift layout
    // without firing either event, which left the dropdown anchored to a
    // stale position. This is cheap (one rect read) and self-corrects
    // regardless of what moved the input.
    let raf: number;
    const tick = () => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (rect) {
        const next = { top: rect.bottom + 6, left: rect.left, width: rect.width };
        setCoords((prev) => (prev && prev.top === next.top && prev.left === next.left && prev.width === next.width ? prev : next));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open]);

  if (selected) {
    return (
      <Field label={label}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 8, minHeight: 38, padding: "9px 12px", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)", background: "var(--paper-100)" }}>
          <span style={{ flex: 1, fontSize: 15, lineHeight: 1.35 }}>{getLabel(selected)}</span>
          {!disabled ? (
            <button type="button" onClick={() => onSelect(null)} style={{ flexShrink: 0, border: "none", background: "none", color: "var(--ink-400)", cursor: "pointer", fontSize: 13, lineHeight: 1.35 }}>
              Change
            </button>
          ) : null}
        </div>
      </Field>
    );
  }

  return (
    <Field label={label}>
      <div ref={wrapperRef} style={{ position: "relative" }}>
        <Input
          placeholder={disabled ? "—" : loading ? "Loading…" : placeholder}
          value={q}
          disabled={disabled || loading}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          style={{ width: "100%" }}
        />
        {open && !disabled && !loading && coords
          ? createPortal(
              <div
                className="results"
                style={{ position: "fixed", top: coords.top, left: coords.left, width: coords.width, right: "auto", maxHeight: 240, zIndex: 70 }}
              >
                {filtered.length === 0 && !q.trim() ? (
                  <div className="res-empty">Type to search, or add a new one.</div>
                ) : (
                  filtered.map((o) => (
                    <button
                      key={getKey(o)}
                      type="button"
                      className="res"
                      onMouseDown={() => {
                        onSelect(o);
                        setQ("");
                      }}
                    >
                      <span className="res-t">{getLabel(o)}</span>
                    </button>
                  ))
                )}
                {q.trim() ? (
                  <button
                    type="button"
                    className="res"
                    onMouseDown={() => {
                      onAddNew(q.trim());
                      setQ("");
                    }}
                  >
                    <span className="res-t" style={{ color: "var(--court-600)" }}>
                      + {addNewLabel} “{q.trim()}”
                    </span>
                  </button>
                ) : null}
              </div>,
              document.body,
            )
          : null}
      </div>
    </Field>
  );
}
