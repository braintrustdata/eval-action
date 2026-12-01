import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vite-plus/test";

import { runEval } from "./braintrust";

vi.mock("@actions/core", () => ({
  exportVariable: vi.fn(),
  info: vi.fn(),
}));

it("runs the nearest installed pnpm CLI from the configured eval directory", async () => {
  const cwd = process.cwd();
  const project = mkdtempSync(path.join(tmpdir(), "eval project "));
  try {
    const root = path.join(project, "app", "evals", "nested");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      path.join(root, "summary.json"),
      '{"evaluatorName":"nested","errors":[]}',
    );
    const windows = process.platform === "win32";
    const scripts = [
      [project, windows ? "@exit /b 1" : "#!/bin/sh\nexit 1"],
      [path.join(project, "app"), windows ? "@type %3" : '#!/bin/sh\ncat "$3"'],
    ];
    for (const [dir, script] of scripts) {
      const bin = path.join(dir, "node_modules", ".bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        path.join(bin, windows ? "braintrust.cmd" : "braintrust"),
        script,
        { mode: 0o755 },
      );
    }

    const onSummary = vi.fn();
    await runEval(
      {
        runtime: "node",
        package_manager: "pnpm",
        root,
        paths: "summary.json",
        api_key: "",
        use_proxy: false,
        terminate_on_failure: false,
        report_scores: [],
        report_metrics: [],
      },
      onSummary,
    );
    expect(onSummary).toHaveBeenCalledWith([
      { evaluatorName: "nested", errors: [] },
    ]);
  } finally {
    process.chdir(cwd);
    rmSync(project, { recursive: true, force: true });
  }
});
