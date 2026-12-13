// A program without the helper whose poll writes 9 MB on stdout and never ends: the kit stops it
// at its cap of 8 MB.

const verb = process.argv[2];
if (verb === "describe") {
  process.stdout.write(`${JSON.stringify({ name: "flood", version: "1.0.0", verbs: ["poll"], secrets: [] })}\n`);
} else {
  process.stdout.write("x".repeat(9 * 1024 * 1024));
  setInterval(() => {}, 1000);
}
