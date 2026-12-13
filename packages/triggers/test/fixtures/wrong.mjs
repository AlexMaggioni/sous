// A connector whose poll answer has no cursor.
process.stderr.write("NOISE-ON-STDERR\n");
process.stdout.write(`${JSON.stringify({ deliveries: [] })}\n`, () => process.exit(0));
