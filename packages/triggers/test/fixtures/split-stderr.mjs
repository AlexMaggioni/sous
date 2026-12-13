// A connector that writes "café" on stderr with the two bytes of its last character in two writes,
// apart in time, then exits with 2 and no error answer.
const bytes = Buffer.from("café", "utf8");
process.stderr.write(bytes.subarray(0, bytes.length - 1), () => {
  setTimeout(() => process.stderr.write(bytes.subarray(bytes.length - 1), () => process.exit(2)), 200);
});
