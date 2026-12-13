import type { ConnectorDefinition, PollAnswer, PollCall, ReceiveAnswer, ReceiveCall, ReportCall } from "@sous-run/connector";

export const connector = {
  name: "github",
  version: "0.2.0",
  secrets: { poll: ["GITHUB_TOKEN"], receive: ["GITHUB_WEBHOOK_SECRET"], report: ["GITHUB_TOKEN"] },
  async poll(_call: PollCall): Promise<PollAnswer> {
    throw new Error("Not built yet.");
  },
  async receive(_call: ReceiveCall): Promise<ReceiveAnswer> {
    throw new Error("Not built yet.");
  },
  async report(_call: ReportCall): Promise<void> {
    throw new Error("Not built yet.");
  },
} satisfies ConnectorDefinition;
