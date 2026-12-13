Cache prices in process memory with a 60-second TTL.
Store each price in a map keyed by product ID, and read from the database only on a miss or after the entry expires.
A cache hit returns in microseconds, so the 40 ms read happens at most once per key per minute.
Prices change a few times a day, so a stale window of at most 60 seconds is an acceptable trade.
When a price is updated in the process that writes it, delete that key from the cache at once.
Other API instances see the new price within 60 seconds, which is the bound to state in the API docs.
If the stale window must be shorter, or if instances must agree at once, move the cache to Redis and delete the key on write.
Measure the hit rate and p95 latency before and after, so the gain is a number and not an estimate.
Test that a write removes the key, that an expired entry reloads, and that a miss returns the database value.
