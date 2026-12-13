// A connector that echoes the value of SECRET in what it answers. With MODE=error it fails with
// an error answer that holds the value. With MODE=wrong it answers a poll whose delivery has the
// value as its at, which checkAnswer refuses and quotes.

let input = "";
for await (const chunk of process.stdin) input += chunk;
const secret = process.env.SECRET ?? "";
if (process.env.MODE === "error") {
  process.stdout.write(`${JSON.stringify({ error: `The service refused ${secret}.` })}\n`, () => process.exit(1));
} else {
  const delivery = { id: "one", source: "echo", kind: "opened", at: secret, raw: null };
  process.stdout.write(`${JSON.stringify({ deliveries: [delivery], cursor: "1" })}\n`, () => process.exit(0));
}
