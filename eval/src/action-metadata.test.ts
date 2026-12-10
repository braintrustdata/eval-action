import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const repoRoot = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, repoRoot), "utf8");

function actionInputs() {
  const yml = read("action.yml");
  const block = yml.slice(yml.indexOf("\ninputs:\n"), yml.indexOf("\nruns:\n"));
  const inputs = new Map<string, boolean>();
  let current: string | undefined;
  for (const line of block.split("\n")) {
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
    const yml = read("action.yml");
    const declared = [...yml.matchAll(/^ {2}(\w+):$/gm)].map(m => m[1]);
    expect([...actionInputs().keys()]).toEqual(declared);
  });

  it("documents every input in the README with matching required flags", () => {
    expect(Object.fromEntries(readmeInputs())).toEqual(
      Object.fromEntries(actionInputs()),
    );
  });
});
