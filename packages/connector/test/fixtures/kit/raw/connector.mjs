// A connector written without the helper, whose poll answers a delivery that lacks at. The helper
// would refuse such an answer itself, so this program shows the kit's own check of each answer.

const answers = {
  describe: { name: "raw", version: "1.0.0", verbs: ["poll"], secrets: [] },
  poll: { deliveries: [{ id: "1", source: "raw", kind: "opened", raw: null }], cursor: "1" },
};
process.stdin.resume();
process.stdin.on("end", () => process.stdout.write(`${JSON.stringify(answers[process.argv[2]])}\n`));
