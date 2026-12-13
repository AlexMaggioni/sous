# The README's screenshots

`take.sh` makes the six images in `docs/assets` that the README shows, from a real run of the
built sous of this checkout. Take them again after the page changes.

```sh
pnpm build
pnpm --filter @sous-run/cli exec playwright install chromium   # once
bash docs/proof/steps/screenshots/take.sh /tmp/sous-shots
```

The folder you give must be new or empty, and outside the repository. The script puts the run's
sous home, a copy of the textkit example and a `sous` that runs the built CLI there. It starts
`sous serve` on a free port above 4400 and runs the shipped ticket workflow on one small ticket,
with every agent step on Claude Code haiku at low effort and decide on sonnet at low effort. It
needs jq and Claude Code logged in. The run that made the committed images took 67 seconds from start to end. Set
`CLAUDE_PATH` when the `claude` on your PATH is not the one to run.

The script keeps your HOME and `CLAUDE_CONFIG_DIR`, since Claude Code's login lives there. So
Claude Code writes each agent's session files into your Claude config folder (`~/.claude`, or
`CLAUDE_CONFIG_DIR`), under `projects/`, in folders named after the run's worktrees in the folder
you gave.

`shoot.mjs` takes each image with the Chromium of the page's browser stories, at 1440 by 860 with
a device scale factor of 2, so each file is 2880 by 1720, once in light and once in dark:

| Files | When |
| --- | --- |
| `home-light.png`, `home-dark.png` | The home page while the plan's approval waits. The script then approves it with `sous approve`. |
| `run-light.png`, `run-dark.png` | The run's page once both review branches have started. |
| `step-light.png`, `step-dark.png` | The run's page after the run ended, with the implement step's panel open. |

The run's page at its end also goes into `<folder>/at-end`, to compare. When the script is done it
stops the server and prints the run's status. A run that ends other than done, or a shot that
fails, makes the script exit 1. Do not commit the images of such a pass. The folder keeps the run,
so delete it when you are done.

Look at each image before you commit it. None may show a name, an email address, a path under the
home folder or a token. The project's git author is `textkit` with no address, and every path the
run makes is under the folder you gave. The page shows the project's path, so give a folder whose
path names nobody. `shoot.mjs` sets the panel's Join button to Terminal, so the button names no
other app this machine has.
