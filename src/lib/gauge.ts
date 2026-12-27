/** Gauge columns are plain numerics (mm, max 9.99), but the inputs are free
 * text and people naturally type the unit: "1.25mm", "1.25 mm", "1,25".
 * Returns the bare number for those, and anything else trimmed but
 * otherwise untouched so isValidGauge can reject it with a message. */
export function normaliseGauge(raw: string | null | undefined): string {
  const text = (raw ?? "").trim();
  const match = /^(\d*[.,]?\d+)\s*(?:mm)?$/i.exec(text);
  return match ? match[1].replace(",", ".") : text;
}

/** Blank is fine — gauge is optional. */
export function isValidGauge(gauge: string): boolean {
  if (!gauge) return true;
  const n = Number(gauge);
  return n > 0 && n < 9.995;
}
