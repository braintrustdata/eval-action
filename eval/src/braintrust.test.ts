import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import * as core from "@actions/core";
import { exec } from "@actions/exec";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { evalPaths, readSummaries, runEval } from "./braintrust";
import type { Params } from "./main";

vi.mock("@actions/core", () => ({ exportVariable: vi.fn(), info: vi.fn() }));
vi.mock("@actions/exec", () => ({ exec: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

describe("runEval", () => {
  let root: string;
  let runnerTemp: string;
  let btPath: string;
  let args: Params;
  let nodeEvalArgs: string[];

  function mockProcess(launchError?: Error) {
    vi.mocked(spawn).mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), {
        stdout: Readable.from([]),
        stderr: Readable.from([]),
      });
      queueMicrotask(() => {
        if (launchError) child.emit("error", launchError);
        else child.emit("close", 0, null);
      });
      return child as ReturnType<typeof spawn>;
    });
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    root = await realpath(await mkdtemp(path.join(tmpdir(), "bt-eval-")));
    runnerTemp = path.join(root, "runner temp");
    btPath = path.join(root, "CLI with spaces", "bt.exe");
    await mkdir(runnerTemp);
    await mkdir(path.dirname(btPath));
    await writeFile(btPath, "", { mode: 0o755 });
    const nodeEvalFile = path.join(root, "one with spaces.eval.ts");
    await writeFile(nodeEvalFile, "");
    await writeFile(path.join(root, "eval_one.py"), "");
    vi.stubEnv("RUNNER_TEMP", runnerTemp);
    vi.mocked(exec).mockResolvedValue(0);
    mockProcess();
    args = {
      api_key: "test-key",
      root,
      paths: ".",
      runtime: "node",
      package_manager: "",
      use_proxy: false,
      terminate_on_failure: true,
      report_scores: [],
      report_metrics: [],
    };
    nodeEvalArgs = [
      "eval",
      "--language",
      "js",
      "--jsonl",
      "--no-input",
      "--terminate-on-failure",
      nodeEvalFile,
    ];
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it("runs the supplied executable directly without a package install", async () => {
    await runEval(
      { ...args, bt_path: btPath, package_manager: "pnpm" },
      vi.fn(),
    );

    expect(exec).not.toHaveBeenCalled();
    expect(spawn).toHaveBeenCalledExactlyOnceWith(
      btPath,
      nodeEvalArgs,
      expect.objectContaining({ cwd: root }),
    );
    expect(await readdir(runnerTemp)).toEqual([]);
  });

  it.each([
    ["", undefined, "npm", ["install", "--no-audit", "--no-fund"], "0.36.0"],
    ["pnpm", undefined, "pnpm", ["add", "--ignore-workspace"], "0.36.0"],
    ["", "0.37.1", "npm", ["install", "--no-audit", "--no-fund"], "0.37.1"],
    ["pnpm", "0.37.1", "pnpm", ["add", "--ignore-workspace"], "0.37.1"],
  ] as const)(
    "installs the CLI when bt_path is omitted (package_manager %j, bt_version %j)",
    async (package_manager, bt_version, manager, installArgs, version) => {
      await runEval({ ...args, package_manager, bt_version }, vi.fn());

      expect(exec).toHaveBeenCalledExactlyOnceWith(
        manager,
        [...installArgs, `@braintrust/bt@${version}`],
        { cwd: expect.any(String) },
      );
      const cliDir = vi.mocked(exec).mock.calls[0][2]!.cwd!;
      expect(path.dirname(cliDir)).toBe(runnerTemp);
      expect(spawn).toHaveBeenCalledExactlyOnceWith(
        process.execPath,
        [
          path.join(cliDir, "node_modules/@braintrust/bt/bin/bt"),
          ...nodeEvalArgs,
        ],
        expect.objectContaining({ cwd: root }),
      );
      expect(await readdir(runnerTemp)).toEqual([]);
    },
  );

  it("wraps the supplied executable with uv run -- for Python", async () => {
    await runEval(
      {
        ...args,
        bt_path: btPath,
        runtime: "python",
        package_manager: "uv",
        terminate_on_failure: false,
      },
      vi.fn(),
    );

    expect(exec).not.toHaveBeenCalled();
    expect(spawn).toHaveBeenCalledExactlyOnceWith(
      "uv",
      [
        "run",
        "--",
        btPath,
        "eval",
        "--language",
        "python",
        "--jsonl",
        "--no-input",
        path.join(root, "eval_one.py"),
      ],
      expect.objectContaining({ cwd: root }),
    );
  });

  it("rejects invalid paths without launching or installing bt", async () => {
    await expect(runEval({ ...args, bt_path: "bt" }, vi.fn())).rejects.toThrow(
      "bt_path must be an absolute path",
    );
    for (const invalidPath of [path.join(root, "missing"), root]) {
      await expect(
        runEval({ ...args, bt_path: invalidPath }, vi.fn()),
      ).rejects.toThrow(`Invalid bt_path ${JSON.stringify(invalidPath)}`);
    }
    expect(exec).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it("reports a launch error for the supplied executable without installing bt", async () => {
    mockProcess(new Error("spawn ENOENT"));

    await expect(
      runEval({ ...args, bt_path: btPath }, vi.fn()),
    ).rejects.toThrow(
      `Could not launch bt_path ${JSON.stringify(btPath)}. Check that bt can run on this runner. spawn ENOENT`,
    );
    expect(exec).not.toHaveBeenCalled();
  });
});

it("discovers evals for the selected runtime in a mixed project", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "bt-eval-"));
  try {
    await mkdir(path.join(root, "node_modules"));
    for (const file of [
      "node_modules/ignored.eval.ts",
      "one.eval.tsx",
      "eval_one.py",
    ]) {
      await writeFile(path.join(root, file), "");
    }
    expect(await evalPaths({ root, paths: ".", runtime: "node" })).toEqual([
      path.join(root, "one.eval.tsx"),
    ]);
    expect(await evalPaths({ root, paths: ".", runtime: "python" })).toEqual([
      path.join(root, "eval_one.py"),
    ]);
    expect(await evalPaths({ root, paths: ".", runtime: "go" })).toEqual([
      root,
    ]);
    await mkdir(path.join(root, "with spaces"));
    await writeFile(path.join(root, "with spaces/one.eval.ts"), "");
    await writeFile(path.join(root, "with spaces/eval_nested.py"), "");
    expect(
      await evalPaths({
        root,
        paths: '"with *" one.eval.tsx',
        runtime: "node",
      }),
    ).toEqual([
      path.join(root, "with spaces/one.eval.ts"),
      path.join(root, "one.eval.tsx"),
    ]);
    expect(
      await evalPaths({
        root,
        paths: '"with spaces/*.eval.ts"\none.eval.tsx',
        runtime: "node",
      }),
    ).toEqual([
      path.join(root, "with spaces/one.eval.ts"),
      path.join(root, "one.eval.tsx"),
    ]);
    if (process.platform !== "win32") {
      expect(
        await evalPaths({
          root,
          paths: "with\\ spaces/one.eval.ts",
          runtime: "node",
        }),
      ).toEqual([path.join(root, "with spaces/one.eval.ts")]);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Captured with bt 0.34.0 eval --no-send-logs --jsonl.
it.each([
  ["node", "My Evaluation", "Exact match", 1],
  ["python", "Say Hi Bot Python", "Levenshtein", 0.7777777777777778],
  ["go", "food-classifier", "exact_match", 0.8],
] as const)(
  "reads %s JSONL alongside ordinary eval output",
  async (runtime, name, score, value) => {
    const fixture = await readFile(
      new URL(`../test-fixtures/${runtime}.jsonl`, import.meta.url),
      "utf8",
    );
    const stdout = Readable.from([
      "ordinary log\n{invalid json\n{}",
      "\n",
      fixture.slice(0, 40),
      fixture.slice(40),
      '{"projectName":"p","experimentName":"minimal","scores":{"a":{"name":"a","score":1}}}',
    ]);
    const summary = vi.fn();
    const log = vi.mocked(core.info).mockClear();
    readSummaries(stdout, summary);
    await finished(stdout);
    expect(summary).toHaveBeenCalledTimes(2);
    expect(summary.mock.calls[0][0]).toMatchObject({
      experimentName: name,
      experimentUrl: null,
      scores: { [score]: { score: value, diff: null } },
    });
    expect(summary.mock.calls[0][0]).not.toHaveProperty("comparison");
    expect(summary.mock.calls[1][0]).toEqual({
      projectName: "p",
      experimentName: "minimal",
      scores: { a: { name: "a", score: 1 } },
    });
    expect(log.mock.calls.flat()).toEqual([
      "ordinary log",
      "{invalid json",
      "{}",
    ]);
  },
);

const skippedComparison = {
  status: "skipped",
  reason: "Score summarization was disabled",
};
const successfulComparison = {
  status: "success",
  scores: { Accuracy: { score: 0.8, diff: 0.1 } },
  metrics: {},
};
it.each([
  [skippedComparison, skippedComparison],
  [successfulComparison, successfulComparison],
  [
    { status: "skipped", reason: 123 },
    { status: "skipped", reason: undefined },
  ],
  [{ status: "pending" }, undefined],
])("reads comparison metadata from %j", async (comparison, expected) => {
  const legacy = {
    projectName: "project",
    experimentName: "experiment",
    scores: {},
    metrics: {},
  };
  const stdout = Readable.from([JSON.stringify({ ...legacy, comparison })]);
  const summary = vi.fn();
  readSummaries(stdout, summary);
  await finished(stdout);

  expect(summary).toHaveBeenCalledExactlyOnceWith({
    ...legacy,
    comparison: expected,
  });
});
