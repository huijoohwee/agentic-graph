import assert from "node:assert/strict";
import test from "node:test";

import { discoverImpactWriteScope } from "../agent-graph/query-impact.mjs";
import { createFixture, ingestFixture, writeFile } from "./agent-graph-runtime-test-support.mjs";

test("impact_closure computes deterministic multi-hop editCandidates and affectedTests with zero model calls", async (t) => {
  const fixture = await createFixture(t);
  await writeFile(fixture.corpusRoot, "src/leaf.ts", "export const leafValue = 42;\n");
  await writeFile(
    fixture.corpusRoot,
    "src/service.ts",
    "import { leafValue } from './leaf';\nexport const readService = () => leafValue;\n",
  );
  await writeFile(
    fixture.corpusRoot,
    "src/route.ts",
    "import { readService } from './service';\nexport const handleRoute = () => readService();\n",
  );
  await writeFile(
    fixture.corpusRoot,
    "src/__tests__/route.test.ts",
    "import { handleRoute } from '../route';\nexport const testRoute = () => handleRoute();\n",
  );
  await writeFile(
    fixture.corpusRoot,
    "src/__tests__/service.test.ts",
    "import { readService } from '../service';\nexport const testService = () => readService();\n",
  );
  await writeFile(fixture.corpusRoot, "src/unrelated.ts", "export const unrelated = true;\n");

  const ingested = await ingestFixture(fixture);
  assert.equal(ingested.ok, true);

  const oneHop = await fixture.runtime.query({
    graphId: ingested.graphId,
    expectedSnapshotDigest: ingested.snapshotDigest,
    mode: "impact_closure",
    seedPaths: ["src/leaf.ts"],
    maxHops: 1,
    includeTests: true,
  });
  assert.equal(oneHop.ok, true);
  assert.deepEqual(oneHop.editCandidates, ["src/leaf.ts", "src/service.ts"]);
  assert.deepEqual(oneHop.affectedTests, []);
  assert.equal(oneHop.completeness.truncated, true);
  assert.equal(oneHop.completeness.reason, "max_hops");
  assert.equal(oneHop.cost.modelCalls, 0);
  assert.equal(oneHop.retrieval.vectorStore, false);

  const threeHops = await fixture.runtime.query({
    graphId: ingested.graphId,
    expectedSnapshotDigest: ingested.snapshotDigest,
    mode: "impact_closure",
    seedPaths: ["./src/leaf.ts"],
    maxHops: 3,
    includeTests: true,
  });
  assert.equal(threeHops.ok, true);
  assert.deepEqual(threeHops.editCandidates, [
    "src/leaf.ts",
    "src/route.ts",
    "src/service.ts",
  ]);
  assert.deepEqual(threeHops.affectedTests, [
    "src/__tests__/route.test.ts",
    "src/__tests__/service.test.ts",
  ]);
  assert.deepEqual(threeHops.writeScope, [
    "src/__tests__/route.test.ts",
    "src/__tests__/service.test.ts",
    "src/leaf.ts",
    "src/route.ts",
    "src/service.ts",
  ]);
  assert.equal(threeHops.completeness.complete, true);
  assert.equal(threeHops.citations.length, 4);

  const withoutTests = await fixture.runtime.query({
    graphId: ingested.graphId,
    expectedSnapshotDigest: ingested.snapshotDigest,
    mode: "reverse_importers",
    seedPaths: ["src/leaf.ts"],
    maxHops: 3,
    includeTests: false,
  });
  assert.equal(withoutTests.ok, true);
  assert.deepEqual(withoutTests.editCandidates, [
    "src/leaf.ts",
    "src/route.ts",
    "src/service.ts",
  ]);
  assert.deepEqual(withoutTests.affectedTests, []);

  const wrongDigest = await fixture.runtime.query({
    graphId: ingested.graphId,
    expectedSnapshotDigest: "0".repeat(64),
    mode: "impact_closure",
    seedPaths: ["src/leaf.ts"],
  });
  assert.equal(wrongDigest.ok, false);
});

test("discoverImpactWriteScope indexes a repository root and returns deterministic writeScope", async (t) => {
  const fixture = await createFixture(t);
  await writeFile(fixture.corpusRoot, "lib/core.mjs", "export const core = () => 'ok';\n");
  await writeFile(fixture.corpusRoot, "lib/consumer.mjs", "import { core } from './core.mjs';\nexport const run = () => core();\n");
  await writeFile(fixture.corpusRoot, "lib/__tests__/consumer.test.mjs", "import { run } from '../consumer.mjs';\nrun();\n");

  const scope = await discoverImpactWriteScope({
    rootPath: fixture.corpusRoot,
    seedPaths: ["lib/core.mjs"],
    maxHops: 2,
    includeTests: true,
  });
  assert.equal(scope.ok, true);
  assert.deepEqual(scope.editCandidates, ["lib/consumer.mjs", "lib/core.mjs"]);
  assert.deepEqual(scope.affectedTests, ["lib/__tests__/consumer.test.mjs"]);
  assert.deepEqual(scope.writeScope, [
    "lib/__tests__/consumer.test.mjs",
    "lib/consumer.mjs",
    "lib/core.mjs",
  ]);
});
