Load the full price table into process memory at startup, and refresh it every 60 seconds in the background.
Each request reads the price from memory, so the 40 ms database read leaves the request path.
A price write in this process reloads the cache at once, so its own requests see the change immediately.
Other API instances see a change within 60 seconds, which is the staleness bound.
Assumption: a 60-second delay after a price change is acceptable. If it is not, use pub/sub invalidation instead of a timer.
Database reads drop from one per request to one per minute per instance.
Memory cost stays small if the table holds only current prices, so confirm the row count first.
If a refresh fails, keep serving the last good copy and log the error.
If the API runs as several instances, this design still works, but a shared cache such as Redis is the alternative if the 60-second bound is too loose.
Test: measure cache hit rate and p99 latency before and after the change.
