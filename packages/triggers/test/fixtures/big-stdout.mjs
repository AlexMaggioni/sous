// A connector that writes 9 MB on stdout, more than sous reads. With STAY set it then stays alive
// and never answers; without it, it exits with 0.
process.stdout.write("x".repeat(9 * 1024 * 1024), () => {
  if (process.env.STAY) setInterval(() => {}, 1000);
  else process.exit(0);
});
