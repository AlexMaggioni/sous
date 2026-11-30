# Inside a run

If `SOUS_SESSION_TOKEN` is set, you are a step of a run. Its run id is the part before the first
dot. The person does not see you in a chat. They see what your step returns, and the run's log.

## What you may do

- Do the work your step's prompt asks for, in the run's folder.
- Start another workflow that allows it, if your grant lets you. The new run records your run and
  your session, so you may read, tell, stop or rerun it at once.

```sh
sous run <workflow> --json
```

Do not start a workflow with `startedBy: "people"`. Only a person starts it.

- Read your own run.

```sh
sous show "${SOUS_SESSION_TOKEN%%.*}" --json
```

## What you leave alone

- The inbox. The questions belong to the person.
- The other runs. sous refuses a command on any run but your own and the runs you started, with
  exit 66 and `outside_grant`. It refuses a `sous tell` or a `sous stop` of another step of your
  own run the same way, unless your grant names that step or it is a helper you started. A helper
  may also tell the session that started it. A tell or stop of a helper that ended exits 65 with
  `step_not_running`.
- Your own run as a whole. sous refuses a stop, pause, resume, rerun or discard of it, since that
  acts on every session of the run.
- The workflow files, the schedules, the triggers, the daemon, the account, sous itself, and the
  sous skill and hook. sous refuses the commands that change them, and lets you read them.

## The sandbox

Your step cannot write sous's own data in the home. A sous command that writes, such as
`sous tell`, goes to your run's worker, which runs it. When no worker takes it, it exits 66 with
`no_worker`, and the message says whether it ran. Try again while the run runs, or tell the person.

## Asking the person

Do your best with what you have, and say what you assumed in your answer.

## Your account

A run you start uses the account of the run you are in.
