import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const repoRoot = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, repoRoot), "utf8");

/** Returns the lines of a top-level action.yml section, such as inputs. */
function actionSection(name: string) {
  const lines = read("action.yml").split("\n");
  const start = lines.indexOf(`${name}:`) + 1;
  const end = lines.findIndex((line, i) => i >= start && /^\S/.test(line));
  return lines.slice(start, end === -1 ? undefined : end);
}

/** Returns the names declared in a top-level action.yml section. */
function sectionNames(name: string) {
  return actionSection(name).flatMap(
    line => /^ {2}(\w+):$/.exec(line)?.[1] ?? [],
  );
}

function actionInputs() {
  const inputs = new Map<string, boolean>();
  let current: string | undefined;
  for (const line of actionSection("inputs")) {
    const name = /^ {2}(\w+):$/.exec(line)?.[1];
    if (name) current = name;
    const required = /^ {4}required: (true|false)$/.exec(line)?.[1];
    if (current && required) inputs.set(current, required === "true");
  }
  return inputs;
}

function readmeInputs() {
  const inputs = new Map<string, boolean>();
  for (const match of read("README.md").matchAll(
    /^\| `(\w+)`\s+\| (Yes|No)\s+\|/gm,
  )) {
    inputs.set(match[1], match[2] === "Yes");
  }
  return inputs;
}

describe("action metadata", () => {
  it("declares required for every input", () => {
    expect([...actionInputs().keys()]).toEqual(sectionNames("inputs"));
  });

  it("documents every input in the README with matching required flags", () => {
    expect(Object.fromEntries(readmeInputs())).toEqual(
      Object.fromEntries(actionInputs()),
    );
  });

  it("documents every output in the README", () => {
    const readme = read("README.md");
    const section = readme.slice(readme.indexOf("\n## Outputs\n"));
    // The table ends at the first blank line after it starts.
    const table = section.slice(
      0,
      section.indexOf("\n\n", section.indexOf("|")),
    );
    const documented = [...table.matchAll(/^\| `(\w+)`/gm)].map(m => m[1]);
    expect(documented).toEqual(sectionNames("outputs"));
  });
});
