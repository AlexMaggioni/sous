# Proposal: cache prices in process memory
- Keep a map from price key to value in each API process, with a 60-second TTL per entry.
- On a read, return the cached value if it is fresh. Otherwise query the database, store the result, and return it.
- On a price write in the same process, delete that key so the writer sees the new price at once.
- Other API instances may serve a price up to 60 seconds old. Prices change a few times a day, so this is acceptable.
- Each key hits the database at most once per minute per process, instead of on every request.
- Use no new dependency. Add a small module with get, set and invalidate functions.
- Test: a read after a write returns the new value, and an expired entry triggers one query.
- Verify in production: log cache hit rate and p95 price-read latency for a day before and after.
- If a shorter staleness window is needed, lower the TTL, and do not add a shared cache such as Redis.
