/** Generic, route-agnostic loading fallback — Next.js renders this inside
 * AppShell's `.body` (same place the page itself lands) while any route's
 * Server Component awaits the database, so the sidebar/top bar stay put and
 * only the content area shows this. A per-page skeleton shaped like that
 * page's real layout would read better, but this at least replaces the
 * blank white screen every route had before. Deliberately static — no
 * shimmer/pulse — per the design system's "nothing loops or pulses" rule. */
export default function Loading() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 1000 }} aria-busy="true" aria-live="polite">
      <div style={{ width: 160, height: 28, borderRadius: "var(--radius-sm)", background: "var(--ink-100)" }} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 16 }}>
        {[0, 1, 2].map((i) => (
          <div key={i} style={{ height: 88, borderRadius: "var(--radius-md)", background: "var(--ink-100)" }} />
        ))}
      </div>
      <div style={{ height: 220, borderRadius: "var(--radius-md)", background: "var(--ink-100)" }} />
      <div style={{ height: 220, borderRadius: "var(--radius-md)", background: "var(--ink-100)" }} />
    </div>
  );
}
