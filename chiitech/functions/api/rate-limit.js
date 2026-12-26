/**
 * In-memory endpoint rate limiter (Stage 11.7 hardening).
 * Testable abstraction. NOT sufficient for multi-instance production.
 */
const _stores = (globalThis.__chiitechRateLimitStores ||= new Map());
export function checkRateLimit(key, limit, windowMs, storeName='default') {
  const now = Date.now();
  if (!_stores.has(storeName)) _stores.set(storeName, new Map());
  const store = _stores.get(storeName);
  const rec = store.get(key) || { count: 0, resetAt: now + windowMs };
  if (now > rec.resetAt) { rec.count = 0; rec.resetAt = now + windowMs; }
  rec.count += 1;
  store.set(key, rec);
  const remaining = Math.max(0, limit - rec.count);
  return { allowed: rec.count <= limit, remaining, resetAt: rec.resetAt, retryAfterMs: Math.max(0, rec.resetAt - now), limit };
}
export function _resetRateLimitStore(storeName='default') { const s=_stores.get(storeName); if (s) s.clear(); }
