// A connector that answers a poll with its whole environment as the cursor.
for await (const chunk of process.stdin) void chunk;
process.stdout.write(`${JSON.stringify({ deliveries: [], cursor: JSON.stringify(process.env) })}\n`);
