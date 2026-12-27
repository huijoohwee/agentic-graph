import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

import { validateUpdate } from "../workspace-kanban-owner.mjs";

const ownerRoot = path.dirname(createRequire(import.meta.url).resolve("agentic-os/server.json"));
const statusesIn = async (file) => {
  const list = (await fs.readFile(file, "utf8")).match(/^const STATUSES = \[([^\]]+)\]/mu)?.[1];
  assert.ok(list, `${file} must declare its task statuses`);
  return [...list.matchAll(/'([a-z]+)'/gu)].map((match) => match[1]);
};
const update = (patch) => ({
  operation: "update", id: "TASK-1", expectedSourceRevision: "a".repeat(40),
  expectedRowRevision: "b".repeat(64), idempotencyKey: "status-parity-check", patch,
});

test("every status offered by the task view and accepted by the pinned board owner passes validation", async () => {
  const owner = await statusesIn(path.join(ownerRoot, "bin/agentic-os-workspace-kanban.mjs"));
  const view = await statusesIn(new URL(
    "../../canvas/src/features/workspace-project/WorkspaceTaskSnapshotView.tsx", import.meta.url));
  assert.deepEqual(view, owner);
  for (const status of owner) assert.doesNotThrow(() => validateUpdate(update({ status })), `status ${status}`);
});

test("an unknown status and a multi-field update are still refused", () => {
  for (const patch of [{ status: "unknown" }, { status: "" }, { status: "triage", priority: 1 }]) {
    assert.throws(() => validateUpdate(update(patch)), { code: "TASK_INVALID" });
  }
});
