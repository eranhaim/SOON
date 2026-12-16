/**
 * A small in-memory fixed-window limiter for public, unauthenticated forms (RSVP, blessings,
 * gifts). One server process, so memory is enough; counts reset on restart.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

/** True when this key is still under `max` hits in the current `windowMs` window. */
export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    if (buckets.size > 50_000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  b.count += 1;
  return b.count <= max;
}
