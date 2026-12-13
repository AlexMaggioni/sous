// The commands of sous (design 10.1), by name in the order the help lists them, and the help. The
// bin in cli.ts reads the words, finds the command here, and turns what went wrong into an exit code.

import { joined } from "./args.js";
import { approve, discard, resume, stop, tell } from "./control.js";
import { catalog, check, doctor, init } from "./files.js";
import { join } from "./join.js";
import { MCP_TOOLS, mcp } from "./mcp.js";
import { artifacts, log, run, status, wait, type Command } from "./runs.js";
import { serve } from "./serve.js";
import { out } from "./show.js";
import { skill } from "./skill.js";
import { connector, trigger } from "./triggers.js";

/** The help, which help, --help and -h print, after any command too. */
const HELP = `sous runs a team of Claude Code and Codex agent sessions in the background, on this machine.

Commands:
  sous run <workflow> [--<input> <value>]...   Starts a workflow, by its name or its file.
  sous run "<prompt>" [--agent <name>]         Starts a run of one agent step.
  sous status [<run>] [--tree]                 Lists what needs you first, then what runs, or shows one run.
  sous log <run> [-f] [--entry <path>]         Prints the run's events in full, or the transcript of one entry.
  sous wait <run> [--timeout N]                Waits for the run. Its exit code says why it returned.
  sous tell <run> [<entry>] "<text>"           Answers a question or steers a turn.
  sous approve <run> [<entry>] [--exit <name>] [--note "<text>"]
                                               Picks an exit of the approval that waits.
  sous artifacts <run> [<entry> <file>]        Lists the run's artifacts, or prints one.
  sous join <run> [<entry>]                    Opens the entry's session in your terminal.
  sous stop <run>                              Stops the run. Its folder and its sessions stay.
  sous resume <run> [--set <setting>]...       Starts a stopped, failed, interrupted or blocked run again.
  sous discard <run>                           Deletes a run that does not run, with its worktree and its branch.
  sous check <workflow or agent>               Names the problems and the warnings of a file.
  sous catalog                                 Lists what a run here can use.
  sous init                                    Writes a working example workflow into the project.
  sous doctor                                  Says whether this machine is ready to run.
  sous trigger list [--json]                   Lists the project's triggers, on or off, with each webhook's address and last delivery.
  sous trigger on <name> | --all               Turns triggers on for this machine.
  sous trigger off <name> | --all              Turns triggers off.
  sous trigger test <name> [--delivery <id> | --file <path>] [--json]
                                               Shows what a delivery would do. Starts nothing.
  sous trigger fire <name> [--delivery <id> | --file <path>]
                                               Takes a delivery through every check now. A clock trigger takes a tick.
  sous trigger log [<name>] [--limit N] [--json]
                                               Prints the delivery log, newest last, with each run's status now.
  sous serve [--port N] [--no-open] [--stop]   Runs the server and opens the page, or stops the server.
  sous mcp                                     An MCP server over stdio, for an outside agent.
  sous skill install|uninstall|status          Installs, removes or shows the sous skill of Claude Code and Codex.
  sous help                                    Prints this help. --help after a command prints it too.

Options:
  --wait               run: waits for the run, and exits as wait does.
  --json               run, status, wait, artifacts, check, catalog, doctor, skill, trigger list, test and log: prints the API's answer as JSON.
  --hands-off          run: a question of a step gets the reply that nobody is available.
  --overseer <agent>   run: sends each question of a step to a session of this agent, which answers it.
  --set <setting>      run and resume: [<step>.]<key>=<value> for the rest of the run, with the key model or effort, or harness on run, such as build.effort=high.
  --place <place>      run: worktree for a worktree of the run's own, folder for the project folder.
  --env-file <file>    run: a file of variables for the run's environment.
  --from <remote>      run: starts the run's worktree from the remote's default branch, or from <remote>/<branch>, such as origin/release.
  --timeout N          wait and run --wait: the most seconds to wait.
  --agent <name>       run: the agent that takes the prompt.
  --tree               status: shows the frames of the workflow steps, the parallel steps and the helpers.
  -f                   log: follows the events, or the transcript, while the run runs.
  --entry <path>       log: prints the transcript of one entry, such as build.1.
  --exit <name>        approve: the exit to take. Left out, the approval's first exit.
  --note "<text>"      approve: a note for the step the exit goes to.
  --port N             serve: the port. Left out, the port of the home's config.json.
  --no-open            serve: leaves the page closed.
  --stop               serve: stops the server of this home. Its runs go on.
  --project <path>     trigger: the project folder. Left out, the folder sous runs in.
  --all                trigger on and off: every trigger of the project, in place of names.
  --delivery <id>      trigger test and fire: a saved delivery of the trigger. Left out, a tick for a clock, else the latest saved one.
  --file <path>        trigger test and fire: a delivery as a JSON file, sent whole.
  --limit N            trigger log: the most lines, the newest. Left out, 50.

wait and run --wait exit 0 when the run is done, 1 when it failed, 2 on a wrong call, 3 when it waits for you, 4 when it was stopped, 5 when the timeout passed and 6 when it is blocked.

The tools of sous mcp: ${joined(MCP_TOOLS.map((tool) => tool.name))}. Claude Code adds it with: claude mcp add sous -- sous mcp

The home is SOUS_HOME, else ~/.sous. A command that calls the server starts it in the background when none answers.`;

const help: Command = async () => {
  out(HELP);
  return 0;
};

/** Each command by its name, in the order of the help. */
const TABLE: Record<string, Command> = { run, status, log, wait, tell, approve, artifacts, join, stop, resume, discard, check, catalog, init, doctor, trigger, serve, mcp, skill, help };

/** Commands the help leaves out: connector, until the conformance kit exists. */
const UNLISTED: Record<string, Command> = { connector };

/** The names of the commands, in the order of the help. */
export const COMMANDS: string[] = Object.keys(TABLE);

/** The command of a name, or undefined when there is none. */
export const commandOf = (name: string): Command | undefined => (Object.hasOwn(TABLE, name) ? TABLE[name] : Object.hasOwn(UNLISTED, name) ? UNLISTED[name] : undefined);
