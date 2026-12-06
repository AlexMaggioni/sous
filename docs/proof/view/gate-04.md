# Gate 4: the box and the @ list

## The gate's words

"The box answers a question, approves or sends back with a note, and sends a message. In the @
list, one member, several, or everyone can be picked by mouse and keyboard. A message to several
members reaches each one, and the thread shows it once."

## Verdict

Passed.

## Cases

The check is `gate-04-check.ts`. It starts runs on the repository's fake claude
(`packages/cli/test/helpers/world.ts`), serves them with `sous serve` on a port of its own with a
temporary HOME, and works the box in Chromium at 1440x900. It checks what each member gets, which
is each member's next prompt as the fake's log records it, and what the thread shows. Its team has
three members (writer, editor, checker), so two of them are "several" and not everyone.

- The box answers a question. The writer asks "Which format?". "Your answer" opens with the writer's
  chip, and Send answer sends "Use Markdown.". The writer's next prompt ends with it, and the thread
  shows it once, to the writer. Proved by the check's "the box answers the writer's question, and
  the writer's next prompt is the answer". Also `run-page.test.ts` (the answer lands in r-7k2m's
  store), `box.test.tsx` "on r-7k2m the box opens in question mode for reviewer, and Send answer
  posts a tell to reviewer", and `page-actions.test.ts` "story 5, the page half: ... the answer
  from the page's box reaches the agent in its session". Passed.
- The box sends back with a note. On a newsletter workflow whose writer waits for approval, "Note
  for writer" takes "Make it shorter." and Send back sends it. The writer's next prompt ends with
  the note, and the writer sends a new draft. Proved by the check's "the box sends back with a note,
  then approves with a note, and the writer's next prompts are those texts". Also `box.test.tsx` "on
  r-2b7e Approve posts approve for writer, Send back needs a note and posts it as a tell, and a note
  rides on Approve", and `page-actions.test.ts` "Approve and Send back on a route that waits for
  approval do what sous approve and sous tell to the writer do". Passed.
- The box approves with a note. On the new draft, the note "Post it after noon." and Approve. The
  writer's next prompt is exactly "Approved.", a blank line, and the note. The run then ends done
  with "Sent: Five tips.", and the thread shows the approval once: "You approved the draft of
  writer. Post it after noon.". Proved by the same check, by `run-page.test.ts` (an approve with a
  note lands in r-2b7e's store), and by `approve-note.test.ts` "POST approve with a note writes the
  same text as sous approve --note". Passed.
- The box sends a message. Each send below goes through "Write to someone else" or a box in
  message mode, and Send or Cmd+Enter. Proved by the check, and by `box.test.tsx` "one chip posts a
  tell with member, and Cmd+Enter or Ctrl+Enter sends". `box-pending.test.tsx` checks that a second
  press sends nothing more while one is out. Passed.
- One member by mouse. "Add a member", then a click on @writer. Proved by the check's "by mouse,
  one member and then a second", and by `box.test.tsx` "the @ button opens the list, a click picks
  a member, and a chip's x removes it". Passed.
- Several members by mouse. Then "Add a member" and a click on @editor gives the chips writer and
  editor. No repository test picks a second member by mouse, so the check does. Passed.
- Everyone by mouse. "Add a member", then a click on @everyone, gives one everyone chip. The send
  shows the toast "Sent to everyone". Proved by the check's "by mouse, everyone". No repository test
  picks everyone by mouse. Passed.
- One member by keyboard. "@wr" then Enter picks writer, in place of everyone. Proved by the
  check's "by keyboard, everyone, then one member in its place, then a second", by `run-page.test.ts`
  ("@", ArrowDown, Enter on r-3f9a), and by `box.test.tsx` "typing @re lists reviewer first, and
  ArrowDown then Enter picks it while the textarea keeps focus". Passed.
- Several members by keyboard. Then "@", ArrowDown and Enter add editor. The textarea keeps the
  focus. Proved by the check, by `run-page.test.ts` (two chips on r-3f9a), and by `box.test.tsx`
  "two names post one tell with members [a, b], picked with the arrows, which wrap". Passed.
- Everyone by keyboard. "@" then Enter picks @everyone. Proved by the check, and by `box.test.tsx`
  "@everyone posts every member but setup, the overseer and done, and says so in a toast". Passed.
- A message to several members reaches each one. The assertions that check each member's next
  prompt:
  - `tell-many.test.ts`, "sous tell <run> writer,editor writes a group of two lines, starts one
    worker, each member's next turn gets the text, and the API shows one entry to everyone":
    `w.until("both members' turns with the text", ...)` waits for two turns whose prompt is "hi",
    and `assert.deepEqual(..., [false, true], "the writer and the editor each got it")` checks one
    is the writer's and one the editor's. That test sends with `sous tell`. Its "POST tell takes
    members ..." shows the page's POST writes the same lines.
  - The check sends from the page. After "Mouse two." and "Keys two.", it waits on
    `w.until("the writer's and the editor's turns with ...")`, which needs exactly one writer turn
    and one editor turn whose prompt ends with the text. It then asserts "the checker, not picked,
    does not get it". After "Mouse everyone.", it waits for one turn of each of the three members.
  Passed.
- The thread shows it once. The check finds exactly one thread row for "Mouse two." and for "Keys
  two.", each with the chips writer and editor, and one row for "Mouse everyone." with an everyone
  chip. `run-page.test.ts` asserts "The send to two members shows once." with the chips implementer
  and reviewer. `tell-many.test.ts` asserts "the group is one entry" in the API. Passed.
- The page logged no console error, page error or CSP violation through the sends. The check's
  last case on the team run. Passed.

## Rerun

```
bash docs/proof/view/gate-04.sh
```

It writes its log to `docs/proof/view/gate-04/run.log`.

## Last run's output

```
== cli test/browser/run-page.test.ts (answer, approve with a note, a send to two shown once)
   ok
== view test/box.test.tsx (each mode of the box, the @ list by mouse and keyboard)
   ok
== view test/box-pending.test.tsx (no second post while one is out)
   ok
== cli test/tell-many.test.ts (a tell to two reaches each member's next turn, one entry)
   ok
== cli test/approve-note.test.ts (approve with a note is the member's next prompt)
   ok
== cli test/page-actions.test.ts (the page's answer, approve and send back reach the agent)
   ok
== gate-04-check.ts (from the page in Chromium to each member's next prompt)
   ok
== gate 4: passed
```

The check's own count was 6 tests, 6 passed. The run ran beside gates 2 and 3.

## Screenshots

- Two members picked by mouse: [two-by-mouse.png](gate-04/two-by-mouse.png)
- A send to everyone, shown once: [everyone-by-mouse.png](gate-04/everyone-by-mouse.png)
- A send to two picked by keyboard, shown once: [two-by-keys.png](gate-04/two-by-keys.png). The
  "Sent to everyone" toast in it is still the one from the send before.
- The approval box: [approval-box.png](gate-04/approval-box.png)
- The send back and the approval with its note: [approved.png](gate-04/approved.png)

## Notes

- A send to every member of a team shows in the thread with one everyone chip, not one chip per
  member. That is why the check's team has three members: a send to two of them shows two chips.
- After a send, the box keeps its chips. The check removes them with each chip's x before the next
  case.
- Under this runner, Node 24.2, an awaited `t.test()` returns before its subtest runs. The check's
  cases are top-level tests, run in order on one world and one page, for that reason.
