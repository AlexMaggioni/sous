// A connector that writes text that is not JSON on stdout and exits with 0.
process.stderr.write("NOISE-ON-STDERR\n");
process.stdout.write("this is not json\n", () => process.exit(0));
