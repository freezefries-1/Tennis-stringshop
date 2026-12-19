"use client";

import { useState, type CSSProperties, type HTMLAttributes, type MouseEvent } from "react";

type CardTone = "default" | "sunken" | "brand" | "inverse";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padding?: string;
  tone?: CardTone;
  interactive?: boolean;
}

const TONES: Record<CardTone, CSSProperties> = {
  default: { background: "var(--surface-card)", border: "1px solid var(--border-hairline)" },
  sunken: { background: "var(--surface-sunken)", border: "1px solid var(--border-hairline)" },
  brand: { background: "var(--surface-brand-soft)", border: "1px solid var(--court-200)" },
  inverse: {
    background: "var(--surface-inverse)",
    border: "1px solid var(--ink-800)",
    color: "var(--text-inverse)",
  },
};

export function Card({
  children,
  padding = "var(--space-3)",
  tone = "default",
  interactive = false,
  style,
  className,
  onClick,
  onKeyDown,
  tabIndex,
  role,
  ...rest
}: CardProps) {
  const [hover, setHover] = useState(false);
  const [pressed, setPressed] = useState(false);
  const releasePress = () => setPressed(false);
  // An interactive Card with no tabIndex/role/keyboard handling of its own
  // (the common case — every call site just passes onClick) was reachable by
  // mouse only. Supplying Enter/Space activation and a focus-visible outline
  // here fixes every clickable card across the app at once, rather than
  // leaving each call site to remember to do it.
  const keyboardActivatable = interactive && !!onClick;
  return (
    <div
      className={keyboardActivatable ? [className, "ds-card-interactive"].filter(Boolean).join(" ") : className}
      role={keyboardActivatable ? (role ?? "button") : role}
      tabIndex={keyboardActivatable ? (tabIndex ?? 0) : tabIndex}
      onClick={onClick}
      onKeyDown={(e) => {
        if (keyboardActivatable && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick?.(e as unknown as MouseEvent<HTMLDivElement>);
        }
        onKeyDown?.(e);
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => {
        setHover(false);
        releasePress();
      }}
      onMouseDown={() => interactive && setPressed(true)}
      onMouseUp={releasePress}
      onTouchStart={() => interactive && setPressed(true)}
      onTouchEnd={releasePress}
      onTouchCancel={releasePress}
      style={{
        borderRadius: "var(--radius-md)",
        padding,
        // Pressed flattens the shadow back down (as if the card sank under a
        // tap) rather than tinting the background — tone-agnostic, so it
        // reads correctly on every Card tone without special-casing each one.
        boxShadow: interactive && pressed ? "var(--shadow-1)" : interactive && hover ? "var(--shadow-2)" : "var(--shadow-1)",
        borderColor: interactive && hover ? "var(--border-subtle)" : undefined,
        cursor: interactive ? "pointer" : undefined,
        transition:
          "box-shadow var(--duration-fast) var(--ease-standard), border-color var(--duration-fast) var(--ease-standard)",
        ...TONES[tone],
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  );
}
