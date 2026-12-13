#!/usr/bin/env bash
# Runs slice 6's run of slice 5's scenario in the Linux container. From the Mac, at the repository root:
#
#   bash docs/proof/steps/slice-6/linux/run.sh
#
# It builds the image for linux/arm64, then in a container: clones this checkout's commit from a
# git bundle of it (a worktree's .git points outside the checkout), installs and builds it there
# (the Mac's node_modules are not Linux's), and runs scenario.sh from the mounted proof folder, so the log and the evidence land
# beside the Mac's as scenario-linux.log and scenario-linux/.
#
# The Claude Code login: the file TOKEN_FILE, when it is there, goes to the container as
# CLAUDE_CODE_OAUTH_TOKEN through an env file that only the container reads. The token is never
# printed, logged or committed. The Mac's keychain login is never copied: a refresh in the
# container could end the Mac's login. Without the file, the scenario runs with NO_TURN=1, which
# stops before the first Claude Code turn.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../../../.." && pwd)
PROOF=$(cd "$HERE/.." && pwd)
TOKEN_FILE=${TOKEN_FILE:-/private/tmp/claude-501/s/217604298411/scratchpad/linux-claude-token}
IMAGE=sous-qa6-linux

docker build --platform linux/arm64 -t "$IMAGE" "$HERE"

BUNDLE_DIR=$(mktemp -d)
ENV_FILE=
trap 'rm -rf "$BUNDLE_DIR"; [ -z "$ENV_FILE" ] || rm -f "$ENV_FILE"' EXIT
git -C "$REPO" bundle create -q "$BUNDLE_DIR/sous.bundle" HEAD

# The env file sits in ENV_DIR (the scratchpad by default), is made with mode 600, and is deleted
# when this script ends. printf is a shell builtin, so the token is never on a command line, and
# docker reads it with --env-file, never -e.
ENV_DIR=${ENV_DIR:-$(dirname "$TOKEN_FILE")}
ENV_ARGS=()
NO_TURN=1
if [ -s "$TOKEN_FILE" ]; then
  ENV_FILE=$(umask 077 && mktemp "$ENV_DIR/claude-env.XXXXXX")
  chmod 600 "$ENV_FILE"
  printf 'CLAUDE_CODE_OAUTH_TOKEN=%s\n' "$(tr -d '\n' <"$TOKEN_FILE")" >"$ENV_FILE"
  ENV_ARGS=(--env-file "$ENV_FILE")
  NO_TURN=
  echo "the Claude Code login: the token file, through an env file"
else
  echo "no token file at $TOKEN_FILE: the scenario stops before the first Claude Code turn"
fi

docker run --rm --platform linux/arm64 ${ENV_ARGS[@]+"${ENV_ARGS[@]}"} \
  -e NO_TURN="$NO_TURN" -e SUFFIX="${SUFFIX:-}" \
  -v "$BUNDLE_DIR/sous.bundle:/sous.bundle:ro" -v "$PROOF:/proof" "$IMAGE" bash -c '
set -e
git clone -q /sous.bundle /home/node/sous
cd /home/node/sous
git checkout -q '"$(git -C "$REPO" rev-parse HEAD)"'
pnpm install --frozen-lockfile >/tmp/install.log 2>&1 || { tail -20 /tmp/install.log; exit 1; }
pnpm build >/tmp/build.log 2>&1 || { tail -20 /tmp/build.log; exit 1; }
echo "built sous at $(git rev-parse --short HEAD) in the container"
REPO=/home/node/sous CLAUDE_PATH=$(command -v claude) bash /proof/scenario.sh
'
