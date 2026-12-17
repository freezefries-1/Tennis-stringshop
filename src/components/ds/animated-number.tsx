"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Counts from the previous value up to `value` once per change, then holds —
 * never loops. Falls back to an instant jump under prefers-reduced-motion.
 */
export function AnimatedNumber({
  value,
  format,
  durationMs = 500,
}: {
  value: number;
  format: (n: number) => string;
  durationMs?: number;
}) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    const from = mountedRef.current ? prevRef.current : 0;
    const to = value;
    mountedRef.current = true;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || from === to) {
      setDisplay(to);
      prevRef.current = to;
      return;
    }

    const start = performance.now();
    const ease = (t: number) => 1 - (1 - t) ** 3;

    function tick(now: number) {
      const t = Math.min(1, (now - start) / durationMs);
      setDisplay(from + (to - from) * ease(t));
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        prevRef.current = to;
      }
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return <>{format(display)}</>;
}
