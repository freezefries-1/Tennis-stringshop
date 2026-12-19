const PALETTE: { background: string; color: string }[] = [
  { background: "var(--court-100)", color: "var(--court-700)" },
  { background: "var(--clay-100)", color: "var(--clay-700)" },
  { background: "var(--signal-info-bg)", color: "var(--signal-info)" },
  { background: "var(--ink-100)", color: "var(--ink-700)" },
];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

function hash(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A colored initials circle — gives customer rows a visual anchor without
 * needing real photos, which don't really fit a single-user internal tool.
 * Color is picked deterministically from `seed` (the customer id, not the
 * name, so it doesn't change if they're renamed) — never optic/accent, kept
 * to court/clay/info/neutral tints per the design system's "optic at most
 * once per view" rule. */
export function Avatar({ name, seed, size = 32 }: { name: string; seed: string; size?: number }) {
  const tone = PALETTE[hash(seed) % PALETTE.length]!;
  return (
    <span
      aria-hidden="true"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        borderRadius: "50%",
        background: tone.background,
        color: tone.color,
        fontFamily: "var(--font-mono)",
        fontSize: size * 0.4,
        fontWeight: "var(--weight-medium)",
        letterSpacing: "var(--ls-mono-s)",
        flex: "0 0 auto",
      }}
    >
      {initials(name)}
    </span>
  );
}
