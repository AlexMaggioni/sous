// How the steps module answers a step's `say`, beside report.ts's answer to `report`. The grant
// decides it (protocol/grants.ts). An accepted say names its message, with an id unique across
// runs and the sessions it goes to, and the engine stores it in the run's queue once the row that
// records the call is kept (deliveries.ts). Nothing here does I/O.

import { randomUUID } from "node:crypto";
import type { CallReply, RecordedCall, SayArgs } from "../protocol/calls.js";
import { checkSay, type SessionGrant, type TurnGrant } from "../protocol/grants.js";
import { WORDS } from "../protocol/words.js";

/**
 * The steps module's answer to a say the endpoint let through. A label out of the grant's reach is
 * refused with `outside_grant`, and the reply ends with the labels in reach. An accepted call gives
 * its message, to the sessions in the order the call named them, each once, and its reply names
 * them (WORDS.said).
 */
export function answerSay(grant: SessionGrant, turn: TurnGrant, args: SayArgs): { reply: CallReply; message?: NonNullable<RecordedCall["message"]> } {
  const checked = checkSay(grant, turn, args);
  if (!checked.ok) return { reply: checked.reply };
  const named = args.to === "all" ? checked.to : [...new Set(args.to)].flatMap((label) => checked.to.filter((ref) => ref.label === label));
  return { reply: { accepted: true, text: WORDS.said(named.map((ref) => ref.label)) }, message: { id: randomUUID(), to: named } };
}
