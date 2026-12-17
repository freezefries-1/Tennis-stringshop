"use client";

import type { CSSProperties, ReactNode } from "react";
import { IconButton } from "./icon-button";

export interface DialogProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  width?: number;
  style?: CSSProperties;
}

/** Ported from _ds_bundle.js's components/feedback/Dialog.jsx — same visual
 * language (scrim, card, header with a close IconButton, optional footer),
 * with two adaptations for real use here rather than the bundle's own
 * short demo content: `position: fixed` instead of `absolute` (an overlay
 * has to cover the whole viewport regardless of which scroll container it
 * sits in, not just the nearest positioned ancestor), and a max-height +
 * scrollable body (the bundle's own demo dialog never had enough content to
 * need it, ours can — see the racket quick-add forms this backs). */
export function Dialog({ open, title, description, children, footer, onClose, width = 480, style }: DialogProps) {
  if (!open) return null;
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(7,35,28,0.38)",
        backdropFilter: "blur(2px)",
        padding: "var(--space-3)",
        zIndex: 40,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: width,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          background: "var(--surface-card)",
          border: "1px solid var(--border-hairline)",
          borderRadius: "var(--radius-lg)",
          boxShadow: "var(--shadow-overlay)",
          overflow: "hidden",
          ...style,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 16, padding: "20px 20px 0", flex: "0 0 auto" }}>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            <h3
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "var(--text-heading-m)",
                lineHeight: "var(--lh-heading-m)",
                letterSpacing: "var(--ls-heading-m)",
                fontWeight: "var(--weight-semibold)",
                margin: 0,
              }}
            >
              {title}
            </h3>
            {description ? (
              <p style={{ margin: 0, fontFamily: "var(--font-body)", fontSize: "var(--text-body-m)", lineHeight: "var(--lh-body-m)", color: "var(--text-secondary)" }}>{description}</p>
            ) : null}
          </div>
          <IconButton icon="x" label="Close" size="sm" onClick={onClose} />
        </div>
        {children ? <div style={{ padding: "18px 20px 0", overflowY: "auto", flex: "1 1 auto" }}>{children}</div> : null}
        {footer ? (
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 8,
              padding: 20,
              marginTop: 20,
              borderTop: "1px solid var(--border-hairline)",
              background: "var(--paper-050)",
              flex: "0 0 auto",
            }}
          >
            {footer}
          </div>
        ) : (
          <div style={{ height: 20, flex: "0 0 auto" }} />
        )}
      </div>
    </div>
  );
}
