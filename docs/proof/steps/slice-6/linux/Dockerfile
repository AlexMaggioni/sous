# The Linux machine of slice 6's run of slice 5's scenario: Node.js 22, git, pnpm 10 and Claude Code, with python3
# for the project's tests and the tools scenario.sh calls. It runs as the user node, since Claude
# Code refuses to skip its permission prompts as root.
#
#   docker build --platform linux/arm64 -t sous-qa6-linux docs/proof/steps/slice-6/linux
#   bash docs/proof/steps/slice-6/linux/run.sh
FROM node:22-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends git python3 jq bc curl ca-certificates procps \
  && rm -rf /var/lib/apt/lists/*

RUN npm install --global pnpm@10 @anthropic-ai/claude-code \
  && npm cache clean --force

USER node
WORKDIR /home/node
RUN git config --global user.email qa@example.com \
  && git config --global user.name "sous qa" \
  && mkdir -p /home/node/.claude
