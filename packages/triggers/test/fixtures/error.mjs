// A connector that fails with an error answer and writes noise on stderr.
process.stderr.write("NOISE-ON-STDERR\n");
process.stdout.write(`${JSON.stringify({ error: "The service refused the token." })}\n`, () => process.exit(1));
