// A connector that answers a poll and exits at once, before it reads its stdin.
process.stdout.write(`${JSON.stringify({ deliveries: [], cursor: "quick" })}\n`, () => process.exit(0));
