// sous inbox, answer, approve and send-back: the questions runs ask.

import { answerCallsFor, answerQuestion, findQuestion, hint, loadRecord, questionView, runQuestions, triggerStatus, type HomePaths, type Reply as Typed, type RunQuestion } from "@sous-run/engine";
import { Usage, type Parsed } from "../args.js";
import { reply, visible, type Reply } from "../reply.js";
import { age, needRun, stopReply } from "./common.js";
import { answerNext, resumeNext, waitNext } from "./next.js";
import type { Ctx } from "./index.js";
import { requestLines } from "./trigger.js";

function needQuestion(paths: HomePaths, id: string | undefined): RunQuestion {
  if (!id) throw new Usage("give a question id (sous inbox shows them)");
  return findQuestion(paths, id);
}

export function cmdInbox(args: Parsed, ctx: Ctx): Reply<object> {
  const { paths } = ctx;
  // A step's session sees only the questions of the runs in its reach.
  const questions = args.positional[0] ? needRun(paths, args.positional[0]).questions : runQuestions(paths).filter((question) => !ctx.reach || ctx.reach.runs.includes(question.runId));
  // An agent's request to turn a trigger on waits for the person too, until they answer it.
  // A step's session sees none, since a trigger starts runs that no session started.
  const requests = args.positional[0] || ctx.reach ? [] : (triggerStatus(paths).requests ?? []);
  if (ctx.json) {
    // Each question as wait shows it, with who may answer it for its run, and the caller's answer calls.
    const views = questions.map((question) => ({ ...questionView(question, loadRecord(paths, question.runId)), runId: question.runId, workflow: question.workflow }));
    return reply({ questions: views, ...(requests.length ? { requests } : {}) }, { next: views.flatMap((view) => answerNext(view, ctx.who)) });
  }
  if (!questions.length && !requests.length) return reply({}, { text: ["nothing waits for you"] });
  // A prompt keeps its line breaks, and shows its other hidden characters as codes, so it cannot
  // rewrite the lines below it, such as an agent's request to turn a trigger on.
  const text = questions.flatMap((question) => [
    visible(`${question.id}  ${question.workflow}  ${age(question.askedAt, ctx.now())} ago`),
    ...question.prompt.split("\n").map((line) => `  ${visible(line)}`),
    `  ${visible(hint(question))}`,
  ]);
  for (const request of requests) {
    text.push(`an agent asks to turn on ${visible(request.workflow)}, on ${visible(request.source)}  ${age(request.at, ctx.now())} ago`, ...requestLines(request, "  "), `  sous trigger drop ${request.trigger} drops it`);
  }
  return reply({}, { text });
}

/** Words that look like a JSON object or list. */
const looksLikeJson = (text: string): boolean => /^\s*[[{]/.test(text);

export function cmdAnswer(args: Parsed, ctx: Ctx, via: Exclude<Typed["via"], "prompt">): Reply<object> {
  const { paths } = ctx;
  const question = needQuestion(paths, args.positional[0]);
  const { id, runId } = question;
  const text = args.positional.slice(1).join(" ");
  const valueJson = args.flags["value-json"] === true;
  const answer = answerQuestion(paths, question, { via, text, valueJson }, ctx.who);
  if ("usage" in answer) {
    if (!answer.choices) throw new Usage(answer.usage);
    // One call per choice, in the question's order, so each runs as it is.
    const { choices } = answer;
    const calls = answerCallsFor(paths, question, ctx.who, choices);
    const next = calls.map((call, n) => ({ call, does: `answer ${choices[n]}` }));
    throw new Usage(answer.usage, "not_a_choice", "Answer with one of the choices.", calls[0] ?? null, next);
  }
  if ("stopped" in answer) return stopReply(runId, answer.stopped, { question: id, runId, answered: true, outcome: answer.stopped.outcome });
  const notes: string[] = [];
  if (via === "answer" && !question.breakpoint && !question.schema && !valueJson && looksLikeJson(text)) notes.push("The answer went as text. Add --value-json to pass it as JSON.");
  if (answer.notJson) notes.push("The text is not JSON, so it went as text.");
  const next = answer.running
    ? [waitNext(runId, "waits for the run, which goes on with the answer")]
    : [resumeNext(runId, "resumes the run, which uses the answer")];
  return reply(
    { question: id, runId, answered: true, running: answer.running, by: ctx.who.by, through: ctx.who.through },
    { text: [`answered ${id}${answer.running ? "" : `. The run is not running: sous resume ${runId} uses the answer.`}`], notes, next },
  );
}
