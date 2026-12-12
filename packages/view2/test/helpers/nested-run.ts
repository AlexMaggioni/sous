import type { RunView } from "@sous-run/sdk";

// A real run of a workflow step, from sous2 run on the fakes: the workflow ticket, whose step wrap-up
// runs the design's nested workflow wrap-up (section 3.1), a script step last-tests and an agent
// step summary that saves summary.md, and then the step post that reads wrap-up/summary.md. The
// views are what GET /api/v1/runs/<id> gave while summary ran and after the run ended, with their
// folders made short.

/** The run while the nested workflow's summary step runs. */
export const NESTED_RUNNING: RunView = {
  "id": "20261212-080640-f9b2",
  "status": "running",
  "title": "ticket: TK-7",
  "project": "/work/web",
  "workflow": "ticket",
  "createdAt": "2026-12-12T13:06:40.870Z",
  "waits": [],
  "at": [
    "wrap-up.1/summary.1"
  ],
  "avatar": {
    "shape": "circle",
    "color": "sage"
  },
  "now": "starting its turn",
  "folder": "/work/web",
  "place": "folder",
  "inputs": {
    "ticket": "TK-7"
  },
  "handsOff": false,
  "frame": {
    "path": "",
    "kind": "root",
    "workflow": "ticket",
    "ended": false,
    "steps": [
      {
        "id": "implement",
        "kind": "agent",
        "avatar": {
          "shape": "drop",
          "color": "sage"
        },
        "harness": "claude",
        "exits": [
          {
            "name": "wrap-up",
            "to": "wrap-up",
            "taken": 1
          }
        ],
        "state": "done",
        "entries": [
          {
            "path": "implement.1",
            "entry": 1,
            "state": "done",
            "startedAt": "2026-12-12T13:06:41.071Z",
            "endedAt": "2026-12-12T13:06:41.159Z",
            "exit": "wrap-up",
            "message": "Implemented TK-7 in src/export.ts.",
            "sessionId": "c218cf89-2dcf-42f9-866e-50d923be9a87",
            "turns": 1,
            "artifacts": [],
            "scripts": [],
            "frames": []
          }
        ]
      },
      {
        "id": "wrap-up",
        "kind": "workflow",
        "exits": [
          {
            "name": "post",
            "to": "post",
            "taken": 0
          }
        ],
        "state": "running",
        "entries": [
          {
            "path": "wrap-up.1",
            "entry": 1,
            "state": "running",
            "startedAt": "2026-12-12T13:06:41.159Z",
            "from": "implement.1",
            "turns": 0,
            "artifacts": [],
            "scripts": [],
            "frames": [
              {
                "path": "wrap-up.1",
                "kind": "workflow",
                "workflow": "wrap-up",
                "ended": false,
                "steps": [
                  {
                    "id": "last-tests",
                    "kind": "script",
                    "exits": [
                      {
                        "name": "summary",
                        "to": "summary",
                        "taken": 1
                      }
                    ],
                    "state": "done",
                    "entries": [
                      {
                        "path": "wrap-up.1/last-tests.1",
                        "entry": 1,
                        "state": "done",
                        "startedAt": "2026-12-12T13:06:41.160Z",
                        "endedAt": "2026-12-12T13:06:41.274Z",
                        "exit": "summary",
                        "message": "12 tests pass.",
                        "turns": 0,
                        "artifacts": [],
                        "scripts": [
                          {
                            "entry": "wrap-up.1/last-tests.1",
                            "phase": "step",
                            "command": ".sous/scripts/tests.sh",
                            "code": 0,
                            "ms": 111
                          }
                        ],
                        "frames": []
                      }
                    ]
                  },
                  {
                    "id": "summary",
                    "kind": "agent",
                    "avatar": {
                      "shape": "circle",
                      "color": "sage"
                    },
                    "harness": "claude",
                    "exits": [
                      {
                        "name": "done",
                        "to": "done",
                        "taken": 0
                      }
                    ],
                    "state": "running",
                    "entries": [
                      {
                        "path": "wrap-up.1/summary.1",
                        "entry": 1,
                        "state": "running",
                        "startedAt": "2026-12-12T13:06:41.274Z",
                        "from": "wrap-up.1/last-tests.1",
                        "sessionId": "8ea7f278-f9c1-4a97-b8ef-844ae544a581",
                        "turns": 0,
                        "artifacts": [],
                        "scripts": [],
                        "frames": []
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      },
      {
        "id": "post",
        "kind": "agent",
        "avatar": {
          "shape": "square",
          "color": "teal"
        },
        "harness": "claude",
        "exits": [
          {
            "name": "done",
            "to": "done",
            "taken": 0
          }
        ],
        "state": "idle",
        "entries": []
      }
    ]
  },
  "events": [
    {
      "seq": 1,
      "at": "2026-12-12T13:06:40.871Z",
      "kind": "note",
      "frame": "",
      "text": "The last commit lacks the script .sous/scripts/tests.sh, so sous copies it from the project folder."
    },
    {
      "seq": 2,
      "at": "2026-12-12T13:06:41.072Z",
      "kind": "entered",
      "frame": "",
      "entry": "implement.1",
      "step": "implement",
      "stepKind": "agent"
    },
    {
      "seq": 3,
      "at": "2026-12-12T13:06:41.155Z",
      "kind": "handoff",
      "frame": "",
      "entry": "implement.1",
      "exit": "wrap-up",
      "to": "wrap-up",
      "message": "Implemented TK-7 in src/export.ts.",
      "artifacts": []
    },
    {
      "seq": 4,
      "at": "2026-12-12T13:06:41.159Z",
      "kind": "entered",
      "frame": "",
      "entry": "wrap-up.1",
      "step": "wrap-up",
      "stepKind": "workflow",
      "from": "implement.1",
      "exit": "wrap-up"
    },
    {
      "seq": 5,
      "at": "2026-12-12T13:06:41.160Z",
      "kind": "entered",
      "frame": "wrap-up.1",
      "entry": "wrap-up.1/last-tests.1",
      "step": "last-tests",
      "stepKind": "script"
    },
    {
      "seq": 6,
      "at": "2026-12-12T13:06:41.273Z",
      "kind": "script",
      "frame": "wrap-up.1",
      "entry": "wrap-up.1/last-tests.1",
      "phase": "step",
      "command": ".sous/scripts/tests.sh",
      "code": 0,
      "ms": 111
    },
    {
      "seq": 7,
      "at": "2026-12-12T13:06:41.274Z",
      "kind": "entered",
      "frame": "wrap-up.1",
      "entry": "wrap-up.1/summary.1",
      "step": "summary",
      "stepKind": "agent",
      "from": "wrap-up.1/last-tests.1",
      "exit": "summary"
    }
  ],
  "artifacts": [],
  "scripts": [
    {
      "entry": "wrap-up.1/last-tests.1",
      "phase": "step",
      "command": ".sous/scripts/tests.sh",
      "code": 0,
      "ms": 111
    }
  ],
  "can": {
    "tell": true,
    "approve": false,
    "stop": true,
    "resume": false,
    "discard": false
  }
};

/** The same run once it ended. */
export const NESTED_DONE: RunView = {
  "id": "20261212-080640-f9b2",
  "status": "done",
  "title": "ticket: TK-7",
  "project": "/work/web",
  "workflow": "ticket",
  "createdAt": "2026-12-12T13:06:40.870Z",
  "endedAt": "2026-12-12T13:07:10.190Z",
  "waits": [],
  "at": [],
  "result": "Posted the summary of TK-7.",
  "folder": "/work/web",
  "place": "folder",
  "inputs": {
    "ticket": "TK-7"
  },
  "handsOff": false,
  "frame": {
    "path": "",
    "kind": "root",
    "workflow": "ticket",
    "ended": true,
    "steps": [
      {
        "id": "implement",
        "kind": "agent",
        "avatar": {
          "shape": "drop",
          "color": "sage"
        },
        "harness": "claude",
        "exits": [
          {
            "name": "wrap-up",
            "to": "wrap-up",
            "taken": 1
          }
        ],
        "state": "done",
        "entries": [
          {
            "path": "implement.1",
            "entry": 1,
            "state": "done",
            "startedAt": "2026-12-12T13:06:41.071Z",
            "endedAt": "2026-12-12T13:06:41.159Z",
            "exit": "wrap-up",
            "message": "Implemented TK-7 in src/export.ts.",
            "sessionId": "c218cf89-2dcf-42f9-866e-50d923be9a87",
            "turns": 1,
            "artifacts": [],
            "scripts": [],
            "frames": []
          }
        ]
      },
      {
        "id": "wrap-up",
        "kind": "workflow",
        "exits": [
          {
            "name": "post",
            "to": "post",
            "taken": 1
          }
        ],
        "state": "done",
        "entries": [
          {
            "path": "wrap-up.1",
            "entry": 1,
            "state": "done",
            "startedAt": "2026-12-12T13:06:41.159Z",
            "endedAt": "2026-12-12T13:07:10.115Z",
            "from": "implement.1",
            "exit": "post",
            "message": "The summary of TK-7 is in summary.md.",
            "turns": 0,
            "artifacts": [
              {
                "entry": "wrap-up.1/summary.1",
                "file": "summary.md",
                "path": "/home/me/.sous/runs/20261212-080640-f9b2/steps/wrap-up/1/steps/summary/1/out/summary.md",
                "bytes": 74,
                "at": "2026-12-12T13:07:10.108Z"
              }
            ],
            "scripts": [],
            "frames": [
              {
                "path": "wrap-up.1",
                "kind": "workflow",
                "workflow": "wrap-up",
                "ended": true,
                "steps": [
                  {
                    "id": "last-tests",
                    "kind": "script",
                    "exits": [
                      {
                        "name": "summary",
                        "to": "summary",
                        "taken": 1
                      }
                    ],
                    "state": "done",
                    "entries": [
                      {
                        "path": "wrap-up.1/last-tests.1",
                        "entry": 1,
                        "state": "done",
                        "startedAt": "2026-12-12T13:06:41.160Z",
                        "endedAt": "2026-12-12T13:06:41.274Z",
                        "exit": "summary",
                        "message": "12 tests pass.",
                        "turns": 0,
                        "artifacts": [],
                        "scripts": [
                          {
                            "entry": "wrap-up.1/last-tests.1",
                            "phase": "step",
                            "command": ".sous/scripts/tests.sh",
                            "code": 0,
                            "ms": 111
                          }
                        ],
                        "frames": []
                      }
                    ]
                  },
                  {
                    "id": "summary",
                    "kind": "agent",
                    "avatar": {
                      "shape": "circle",
                      "color": "sage"
                    },
                    "harness": "claude",
                    "exits": [
                      {
                        "name": "done",
                        "to": "done",
                        "taken": 1
                      }
                    ],
                    "state": "done",
                    "entries": [
                      {
                        "path": "wrap-up.1/summary.1",
                        "entry": 1,
                        "state": "done",
                        "startedAt": "2026-12-12T13:06:41.274Z",
                        "endedAt": "2026-12-12T13:07:10.113Z",
                        "from": "wrap-up.1/last-tests.1",
                        "exit": "done",
                        "message": "The summary of TK-7 is in summary.md.",
                        "sessionId": "8ea7f278-f9c1-4a97-b8ef-844ae544a581",
                        "turns": 1,
                        "artifacts": [
                          {
                            "entry": "wrap-up.1/summary.1",
                            "file": "summary.md",
                            "path": "/home/me/.sous/runs/20261212-080640-f9b2/steps/wrap-up/1/steps/summary/1/out/summary.md",
                            "bytes": 74,
                            "at": "2026-12-12T13:07:10.108Z"
                          }
                        ],
                        "scripts": [],
                        "frames": []
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      },
      {
        "id": "post",
        "kind": "agent",
        "avatar": {
          "shape": "square",
          "color": "teal"
        },
        "harness": "claude",
        "exits": [
          {
            "name": "done",
            "to": "done",
            "taken": 1
          }
        ],
        "state": "done",
        "entries": [
          {
            "path": "post.1",
            "entry": 1,
            "state": "done",
            "startedAt": "2026-12-12T13:07:10.115Z",
            "endedAt": "2026-12-12T13:07:10.171Z",
            "from": "wrap-up.1",
            "exit": "done",
            "message": "Posted the summary of TK-7.",
            "sessionId": "1a9ca25f-9bc7-4e50-b212-4f9c710e3dbb",
            "turns": 1,
            "artifacts": [],
            "scripts": [],
            "frames": []
          }
        ]
      }
    ]
  },
  "events": [
    {
      "seq": 1,
      "at": "2026-12-12T13:06:40.871Z",
      "kind": "note",
      "frame": "",
      "text": "The last commit lacks the script .sous/scripts/tests.sh, so sous copies it from the project folder."
    },
    {
      "seq": 2,
      "at": "2026-12-12T13:06:41.072Z",
      "kind": "entered",
      "frame": "",
      "entry": "implement.1",
      "step": "implement",
      "stepKind": "agent"
    },
    {
      "seq": 3,
      "at": "2026-12-12T13:06:41.155Z",
      "kind": "handoff",
      "frame": "",
      "entry": "implement.1",
      "exit": "wrap-up",
      "to": "wrap-up",
      "message": "Implemented TK-7 in src/export.ts.",
      "artifacts": []
    },
    {
      "seq": 4,
      "at": "2026-12-12T13:06:41.159Z",
      "kind": "entered",
      "frame": "",
      "entry": "wrap-up.1",
      "step": "wrap-up",
      "stepKind": "workflow",
      "from": "implement.1",
      "exit": "wrap-up"
    },
    {
      "seq": 5,
      "at": "2026-12-12T13:06:41.160Z",
      "kind": "entered",
      "frame": "wrap-up.1",
      "entry": "wrap-up.1/last-tests.1",
      "step": "last-tests",
      "stepKind": "script"
    },
    {
      "seq": 6,
      "at": "2026-12-12T13:06:41.273Z",
      "kind": "script",
      "frame": "wrap-up.1",
      "entry": "wrap-up.1/last-tests.1",
      "phase": "step",
      "command": ".sous/scripts/tests.sh",
      "code": 0,
      "ms": 111
    },
    {
      "seq": 7,
      "at": "2026-12-12T13:06:41.274Z",
      "kind": "entered",
      "frame": "wrap-up.1",
      "entry": "wrap-up.1/summary.1",
      "step": "summary",
      "stepKind": "agent",
      "from": "wrap-up.1/last-tests.1",
      "exit": "summary"
    },
    {
      "seq": 8,
      "at": "2026-12-12T13:07:10.109Z",
      "kind": "handoff",
      "frame": "wrap-up.1",
      "entry": "wrap-up.1/summary.1",
      "exit": "done",
      "to": "done",
      "message": "The summary of TK-7 is in summary.md.",
      "artifacts": [
        "summary.md"
      ]
    },
    {
      "seq": 9,
      "at": "2026-12-12T13:07:10.114Z",
      "kind": "handoff",
      "frame": "",
      "entry": "wrap-up.1",
      "exit": "post",
      "to": "post",
      "message": "The summary of TK-7 is in summary.md.",
      "artifacts": [
        "summary.md"
      ]
    },
    {
      "seq": 10,
      "at": "2026-12-12T13:07:10.115Z",
      "kind": "entered",
      "frame": "",
      "entry": "post.1",
      "step": "post",
      "stepKind": "agent",
      "from": "wrap-up.1",
      "exit": "post"
    },
    {
      "seq": 11,
      "at": "2026-12-12T13:07:10.168Z",
      "kind": "handoff",
      "frame": "",
      "entry": "post.1",
      "exit": "done",
      "to": "done",
      "message": "Posted the summary of TK-7.",
      "artifacts": []
    },
    {
      "seq": 12,
      "at": "2026-12-12T13:07:10.190Z",
      "kind": "status",
      "frame": "",
      "status": "done"
    }
  ],
  "artifacts": [
    {
      "entry": "wrap-up.1/summary.1",
      "file": "summary.md",
      "path": "/home/me/.sous/runs/20261212-080640-f9b2/steps/wrap-up/1/steps/summary/1/out/summary.md",
      "bytes": 74,
      "at": "2026-12-12T13:07:10.108Z"
    }
  ],
  "scripts": [
    {
      "entry": "wrap-up.1/last-tests.1",
      "phase": "step",
      "command": ".sous/scripts/tests.sh",
      "code": 0,
      "ms": 111
    }
  ],
  "can": {
    "tell": false,
    "approve": false,
    "stop": false,
    "resume": false,
    "discard": true
  }
};
