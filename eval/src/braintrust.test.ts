import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vite-plus/test";

import { evalPaths } from "./braintrust";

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
    expect(
      await evalPaths({
        root,
        paths: '"with spaces/*.eval.ts"\none.eval.tsx',
        runtime: "node",
      }),
    ).toEqual([
      path.join(root, "with spaces/*.eval.ts"),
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
