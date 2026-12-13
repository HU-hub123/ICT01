const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimited(ip: string, limit = 120): boolean {
  if (!Number.isFinite(limit) || limit <= 0) return false;
  const now = Date.now();
  const bucket = buckets.get(ip);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(ip, { count: 1, resetAt: now + 5 * 60_000 });
    if (buckets.size > 5000) {
      for (const [key, value] of buckets) {
        if (value.resetAt < now) buckets.delete(key);
      }
    }
    return false;
  }
  bucket.count++;
  return bucket.count > limit;
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") || "local";
}
