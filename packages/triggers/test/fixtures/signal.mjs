// A connector that writes a line on stderr, then kills itself with SIGKILL before it answers.
process.stderr.write("dying now\n", () => process.kill(process.pid, "SIGKILL"));
