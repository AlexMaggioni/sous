// The connector package of sous: the protocol a connector program speaks, and the helper to write
// one. docs/features/triggers/DESIGN.md section 6 describes it, and README.md shows how to write a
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
export type { ConnectorDefinition, PollCall, ReceiveCall, ReportCall } from "./answer.js";
