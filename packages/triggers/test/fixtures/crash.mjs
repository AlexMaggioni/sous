// A connector that crashes: a long stderr, no answer on stdout, exit code 3.
process.stderr.write("FIRST-LINE-OF-STDERR\n");
for (let line = 0; line < 200; line += 1) process.stderr.write(`noise line ${line} of the crash\n`);
process.stderr.write("The last line of the crash.\n", () => process.exit(3));
