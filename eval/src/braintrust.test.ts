import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import * as core from "@actions/core";
import { expect, it, vi } from "vite-plus/test";

import { evalPaths, readSummaries } from "./braintrust";

vi.mock("@actions/core", () => ({ info: vi.fn() }));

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
