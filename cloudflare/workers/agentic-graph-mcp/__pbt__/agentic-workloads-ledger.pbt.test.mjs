import { createWorkersAiTestVerifier } from "../../../shared/workers-ai-cost-gate.test-utils.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { createWorkloadEdgeWorker } from "../workloads/workload-edge-worker.mjs";
import {
  ROLLUP_MONTH_RETENTION,
  WORKLOAD_EXPORT_SCHEMA,
  WORKLOAD_RECEIPT_SCHEMA,
  WORKLOAD_ROLLUP_SCHEMA,
  buildAndCommitWorkloadRun,
  createLocalAgentStateNamespace,
  emitTriggerRecord,
  exportLedgerBundle,
  readLedgerAuditSnapshot,
  readTriggerRecord,
  readWorkloadRunBundle,
} from "../workloads/workload-guard-ledger.mjs";

const BEARER = "pbt-workload-bearer-token";
const ORIGIN = "https://workloads.pbt";
const safeIdArb = fc.string({ minLength: 1, maxLength: 14 }).map((s) => s.replace(/[^A-Za-z0-9]/g, "a") || "a");

async function postWorker(worker, env, pathname, body, extraHeaders = {}) {
  const res = await worker.fetch(
    new Request(`${ORIGIN}${pathname}`, {
      method: "POST",
      headers: { authorization: `Bearer ${BEARER}`, "content-type": "application/json", ...extraHeaders },
      body: JSON.stringify(body),
    }),
    env,
  );
  return { status: res.status, body: await res.json() };
}

test("Property 1 (VCC-04, >=150 runs): 100% of completed, failed, canceled, halted, and 429 runs persist 1 atomic receipt with 0 raw prompts", async () => {
  await fc.assert(
    fc.asyncProperty(
      safeIdArb,
      fc.constantFrom("completed", "failed", "canceled", "halted:max_iter", "halted:token_cap", "halted:circuit_breaker", "429"),
      fc.integer({ min: 1, max: 3 }),
      safeIdArb,
      async (idSeed, mode, steps, secretSuffix) => {
        const ns = createLocalAgentStateNamespace();
        const worker = createWorkloadEdgeWorker({ verifyProviderCostEvidence: createWorkersAiTestVerifier() });
        const env = { AGENT_STATE: ns, WORKLOAD_BEARER_TOKEN: BEARER, REQUEST_LIMIT_FAIL_OPEN: "false" };
        const runId = `run-${idSeed}-${mode.replace(/[^a-z0-9]/g, "")}`;
        const rawPromptSentinel = `RAW_PROMPT_SENTINEL_${secretSuffix}_DO_NOT_LOG`;
        const byokSentinel = `BYOK_KEY_SENTINEL_${secretSuffix}_EPHEMERAL`;

        let res;
        if (mode === "canceled") {
          res = await postWorker(worker, env, "/run.cancel", { runId, reason: rawPromptSentinel }, { "x-goog-api-key": byokSentinel });
          assert.equal(res.status, 200);
          assert.equal(res.body.outcome, "canceled");
        } else {
          res = await postWorker(
            worker,
            env,
            "/run.start",
            {
              runId,
              seedSliceUsed: mode === "429" ? 20_000 : 0,
              input: {
                goal: rawPromptSentinel,
                steps: mode === "halted:token_cap" ? 4 : steps,
                simulateTerminalFailure: mode === "failed",
                simulateInfiniteLoop: mode === "halted:max_iter",
                simulateTokensPerStep: mode === "halted:token_cap" ? 16_000 : 0,
                simulateConsecutiveFailures: mode === "halted:circuit_breaker" ? 3 : 0,
                bypassCache: true,
              },
            },
            { "x-goog-api-key": byokSentinel },
          );
          assert.equal(res.status, mode === "429" ? 429 : 200);
          const expectedOutcome = mode === "429" ? "halted:quota_slice_exhausted" : mode;
          assert.equal(res.body.outcome, expectedOutcome);
        }

        const bundle = await readWorkloadRunBundle(ns, runId);
        assert.ok(bundle?.receipt, "atomic receipt must exist");
        assert.equal(bundle.receipt.schema, WORKLOAD_RECEIPT_SCHEMA);
        assert.equal(bundle.receipt.runId, runId);
        assert.ok(typeof bundle.receipt.cpu_ms === "number" && bundle.receipt.cpu_ms >= 0);
        assert.ok(typeof bundle.receipt.wall_ms === "number" && bundle.receipt.wall_ms >= 0);
        assert.ok(Number.isInteger(bundle.receipt.billed_requests) && bundle.receipt.billed_requests >= 1);
        assert.equal(bundle.receipt.hosting_cost_usd, 0);

        const audit = await readLedgerAuditSnapshot(ns);
        assert.equal(audit.summaries.length, 1);
        const jsonExport = exportLedgerBundle(audit, "json");
        const ndjsonExport = exportLedgerBundle(audit, "ndjson");
        for (const serialized of [JSON.stringify(bundle), jsonExport, ndjsonExport]) {
          assert.ok(!serialized.includes(rawPromptSentinel), "raw prompt must never be persisted");
          assert.ok(!serialized.includes(byokSentinel), "BYOK key must never be persisted");
        }
      },
    ),
    { seed: 2026120501, numRuns: 150 },
  );
});

test("Property 2 (VCC-08, >=150 runs): shared-account owner-slice enforces <80% normal, [80%,100%) degraded + T-QUOTA, and >=100% 429 zero-dispatch", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 50, max: 5_000 }),
      fc.constantFrom(0.1, 0.2, 0.25),
      fc.integer({ min: 0, max: 120 }),
      async (accountDailyLimit, ownerSliceRatio, pctPoints) => {
        const ns = createLocalAgentStateNamespace();
        const worker = createWorkloadEdgeWorker({ verifyProviderCostEvidence: createWorkersAiTestVerifier() });
        const env = {
          AGENT_STATE: ns,
          WORKLOAD_BEARER_TOKEN: BEARER,
          REQUEST_LIMIT_FAIL_OPEN: "false",
          WORKLOAD_ACCOUNT_DAILY_REQUEST_POOL: String(accountDailyLimit),
          WORKLOAD_OWNER_SLICE_RATIO: String(ownerSliceRatio),
        };
        const sliceLimit = Math.max(1, Math.floor(accountDailyLimit * ownerSliceRatio));
        const seedUsed = Math.floor((sliceLimit * pctPoints) / 100);
        const ratio = seedUsed / sliceLimit;

        const res = await postWorker(worker, env, "/run.start", {
          runId: `slice-${accountDailyLimit}-${pctPoints}`,
          seedSliceUsed: seedUsed,
          input: { goal: "slice-pbt", bypassCache: true },
        });
        const dispatches = worker.providerStats(env)?.modelDispatches ?? 0;

        if (ratio >= 1.0) {
          assert.equal(res.status, 429);
          assert.equal(res.body.outcome, "halted:quota_slice_exhausted");
          assert.equal(dispatches, 0);
        } else if (ratio >= 0.8) {
          assert.equal(res.status, 200);
          assert.equal(res.body.sliceMode, "degraded");
          assert.equal(res.body.output.degradedRoute, true);
          assert.ok(res.body.triggers.some((t) => t.triggerCode === "T-QUOTA"));
        } else {
          assert.equal(res.status, 200);
          assert.equal(res.body.sliceMode, "normal");
        }
      },
    ),
    { seed: 2026120502, numRuns: 150 },
  );
});

test("Property 3 (TAD-9, >=120 runs): single-writer idempotency and write-once TriggerRecord immutability hold under replay and conflict", async () => {
  await fc.assert(
    fc.asyncProperty(
      safeIdArb,
      safeIdArb,
      fc.double({ min: 8.01, max: 99, noNaN: true }),
      fc.double({ min: 100, max: 500, noNaN: true }),
      async (runSuffix, keySuffix, firstCpu, secondCpu) => {
        const ns = createLocalAgentStateNamespace();
        const worker = createWorkloadEdgeWorker({ verifyProviderCostEvidence: createWorkersAiTestVerifier() });
        const env = { AGENT_STATE: ns, WORKLOAD_BEARER_TOKEN: BEARER, REQUEST_LIMIT_FAIL_OPEN: "false" };
        const runId = `idem-${runSuffix}`;
        const idempotencyKey = `key-${keySuffix}`;

        const r1 = await postWorker(worker, env, "/run.start", { runId, idempotencyKey, input: { goal: "first" } });
        const r2 = await postWorker(worker, env, "/run.start", { runId, idempotencyKey, input: { goal: "first" } });
        const rConflict = await postWorker(worker, env, "/run.start", { runId, idempotencyKey: `${idempotencyKey}-other`, input: { goal: "other" } });

        assert.equal(r1.status, 200);
        assert.equal(r2.status, 200);
        assert.equal(r2.body.idempotentReplay, true);
        assert.equal(r2.body.receipt.receiptDigest, r1.body.receipt.receiptDigest);
        assert.equal(rConflict.status, 409);

        const trigId = `trig-${runSuffix}`;
        const t1 = await emitTriggerRecord(ns, { triggerId: trigId, triggerCode: "T-CPU", observedValue: firstCpu, thresholdValue: 8 });
        const t2 = await emitTriggerRecord(ns, { triggerId: trigId, triggerCode: "T-CPU", observedValue: secondCpu, thresholdValue: 8 });
        const stored = await readTriggerRecord(ns, trigId);
        assert.equal(t1.stored, true);
        assert.equal(t2.stored, false);
        assert.equal(stored.digest, t1.record.digest);
      },
    ),
    { seed: 2026120503, numRuns: 120 },
  );
});

test("Property 4 (VCC-04, >=120 runs): 13-month rollup retention bound and exact arithmetic conservation across multi-year spans", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          monthIndex: fc.integer({ min: 0, max: 23 }),
          promptTokens: fc.integer({ min: 0, max: 500 }),
          completionTokens: fc.integer({ min: 0, max: 500 }),
        }),
        { minLength: 1, maxLength: 24 },
      ),
      async (items) => {
        const ns = createLocalAgentStateNamespace();
        for (let idx = 0; idx < items.length; idx += 1) {
          const item = items[idx];
          const year = 2025 + Math.floor(item.monthIndex / 12);
          const month = (item.monthIndex % 12) + 1;
          const at = Date.UTC(year, month - 1, 10, 0, 0, 0);
          await buildAndCommitWorkloadRun(ns, {
            runId: `mrun-${idx}`,
            promptTokens: item.promptTokens,
            completionTokens: item.completionTokens,
            cpuMs: 1.5,
            wallMs: 2.5,
            outcome: "completed",
            at,
          });
        }
        const snapshot = await readLedgerAuditSnapshot(ns);
        assert.ok(snapshot.rollups.length <= ROLLUP_MONTH_RETENTION);
        for (const bucket of snapshot.rollups) {
          assert.equal(bucket.schema, WORKLOAD_ROLLUP_SCHEMA);
          assert.equal(bucket.total_tokens, bucket.prompt_tokens + bucket.completion_tokens);
          assert.equal(bucket.hosting_cost_usd, 0);
        }
        const exported = JSON.parse(exportLedgerBundle(snapshot, "json"));
        assert.equal(exported.schema, WORKLOAD_EXPORT_SCHEMA);
        assert.equal(exported.monthRetention, ROLLUP_MONTH_RETENTION);
      },
    ),
    { seed: 2026120504, numRuns: 120 },
  );
});
