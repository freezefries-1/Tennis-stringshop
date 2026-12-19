"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Icon } from "./icon";

export type ToastTone = "success" | "danger" | "neutral";

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

const TONE_ICON: Record<ToastTone, string> = { success: "check-circle", danger: "alert-circle", neutral: "info" };
const TONE_COLOR: Record<ToastTone, string> = { success: "var(--signal-success)", danger: "var(--signal-danger)", neutral: "var(--signal-info)" };

const ToastContext = createContext<((message: string, tone?: ToastTone) => void) | null>(null);

/** Read-after-action confirmation ("Customer archived", "Job cancelled", ...)
 * — before this, every archive/delete/save silently refreshed the page with
 * no feedback that it actually worked. The stack container itself never
 * animates (plain position:fixed, nothing else) — only each ToastCard leaf
 * transitions its own opacity/transform via a CSS transition (not a
 * @keyframes animation with fill-mode), which is what makes this safe: a
 * transition has no persisting "still in effect" state once it settles, so
 * it can't trigger the stacking-context trap page-level entrance animation
 * did earlier this session, and nothing here is ever an ancestor of a
 * Dialog the way .body was. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const show = useCallback((message: string, tone: ToastTone = "success") => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { id, message, tone }]);
  }, []);

  const remove = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast-stack">
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDone={remove} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}

function ToastCard({ item, onDone }: { item: ToastItem; onDone: (id: number) => void }) {
  const [phase, setPhase] = useState<"entering" | "visible" | "leaving">("entering");

  useEffect(() => {
    const raf = requestAnimationFrame(() => setPhase("visible"));
    const hideTimer = setTimeout(() => setPhase("leaving"), 3000);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(hideTimer);
    };
  }, []);

  useEffect(() => {
    if (phase !== "leaving") return;
    const t = setTimeout(() => onDone(item.id), 200);
    return () => clearTimeout(t);
  }, [phase, item.id, onDone]);

  const visible = phase === "visible";
  return (
    <div
      role="status"
      className="toast-card"
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? "translateY(0)" : "translateY(8px)",
      }}
    >
      <Icon name={TONE_ICON[item.tone]} size={18} color={TONE_COLOR[item.tone]} />
      <span style={{ fontFamily: "var(--font-body)", fontSize: "var(--text-body-m)", color: "var(--text-primary)" }}>{item.message}</span>
    </div>
  );
}
