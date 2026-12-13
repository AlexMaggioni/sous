// The connector package of sous: the protocol a connector program speaks, the helper to write
// one, and runConnector, which starts a connector program for sous and for the kit.
// docs/features/triggers/DESIGN.md section 6 describes it, and README.md shows how to write a
// connector.

export { VERBS, KINDS, REPORT_STATUSES, checkDelivery, checkAnswer } from "./protocol.js";
export type {
  Verb,
  Kind,
  ReportStatus,
  Delivery,
  Settings,
  DescribeRequest,
  DescribeAnswer,
  PollRequest,
  PollAnswer,
  ReceiveRequest,
  ReceiveAnswer,
  ReportRequest,
  ReportAnswer,
  ErrorAnswer,
  Requests,
  Answers,
} from "./protocol.js";
export { defineConnector } from "./helper.js";
export { runConnector, connectorEnv } from "./run.js";
export type { ProgramCall, ProgramRun, StderrTail, Ending } from "./run.js";
export type { ConnectorDefinition, PollCall, ReceiveCall, ReportCall } from "./answer.js";
