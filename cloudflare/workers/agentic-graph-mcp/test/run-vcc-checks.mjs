import { createWorkersAiTestVerifier } from "../../../shared/workers-ai-cost-gate.test-utils.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createWorkloadEdgeWorker } from "../workloads/workload-edge-worker.mjs";
import { createLocalAgentStateNamespace, exportLedgerBundle, readLedgerAuditSnapshot } from "../workloads/workload-guard-ledger.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(workerDir, "../../..");
const wranglerConfigPath = path.join(workerDir, "wrangler.workloads.jsonc");
const vitestConfigPath = path.join(workerDir, "vitest.workloads.config.mts");

const ALL_CHECKS = Object.freeze([
  "check:billing-zero",
  "check:loop-fault-injection",
  "check:cpu-p95",
  "check:ledger-complete",
  "check:read-routes-zero-token",
  "check:idle-duration",
  "check:provider-fault",
  "check:quota-guard",
  "check:trigger-record",
  "check:ttv-clean-env",
  "check:injection-fixtures",
  "check:secret-scan",
  "check:idempotent-commit",
  "check:golden-tasks",
]);

const WORKERD_BACKED_CHECKS = new Set([
  "check:billing-zero",
  "check:loop-fault-injection",
  "check:cpu-p95",
  "check:ledger-complete",
  "check:read-routes-zero-token",
  "check:idle-duration",
  "check:provider-fault",
  "check:quota-guard",
  "check:trigger-record",
  "check:injection-fixtures",
  "check:idempotent-commit",
  "check:golden-tasks",
]);

function emitHostEvidence(check, requirements, metrics, runtime = "node-host-evaluator") {
  const record = Object.freeze({
    schema: "agentic-workloads-check-evidence/v1",
    check,
    requirements,
    status: "passed",
    runtime,
    metrics,
  });
  console.log(`AGENTIC_WORKLOADS_EVIDENCE ${JSON.stringify(record)}`);
  return record;
}

function runProcess(cmd, args, { cwd = repoRoot, env = process.env } = {}) {
  const result = spawnSync(cmd, args, {
    cwd,
    env: { ...env, WORKLOAD_BEARER_TOKEN: env.WORKLOAD_BEARER_TOKEN || "test-workload-bearer-secret" },
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: result.status ?? 1,
    stdout: String(result.stdout || ""),
    stderr: String(result.stderr || ""),
  };
}

function parseEvidenceLines(output) {
  const records = new Map();
  for (const line of String(output).split("\n")) {
    const idx = line.indexOf("AGENTIC_WORKLOADS_EVIDENCE ");
    if (idx === -1) continue;
    const raw = line.slice(idx + "AGENTIC_WORKLOADS_EVIDENCE ".length).trim();
    const parsed = JSON.parse(raw);
    records.set(parsed.check, parsed);
  }
  return records;
}

function runWorkerdSuite(testNamePattern = null) {
  const vitestBin = path.join(repoRoot, "node_modules", ".bin", "vitest");
  const args = ["run", "--config", vitestConfigPath, "--disableConsoleIntercept"];
  if (testNamePattern) args.push("-t", testNamePattern);
  const res = runProcess(vitestBin, args);
  if (res.status !== 0) {
    process.stderr.write(`${res.stdout}\n${res.stderr}\n`);
    throw new Error(`workerd Vitest suite failed (exit ${res.status})`);
  }
  for (const line of res.stdout.split("\n")) {
    if (line.includes("AGENTIC_WORKLOADS_EVIDENCE ")) console.log(line.trim());
  }
  return parseEvidenceLines(`${res.stdout}\n${res.stderr}`);
}

function runNodeTestFiles(relFiles) {
  const absFiles = relFiles.map((rel) => path.join(workerDir, rel));
  const res = runProcess(process.execPath, ["--test", ...absFiles]);
  if (res.status !== 0) {
    process.stderr.write(`${res.stdout}\n${res.stderr}\n`);
    throw new Error(`Node test suite failed (${relFiles.join(", ")})`);
  }
  return res;
}

function verifyWranglerZeroSpendAndBundle() {
  const rawJsonc = fs.readFileSync(wranglerConfigPath, "utf8");
  const config = JSON.parse(rawJsonc);
  assert.equal(config.name, "agentic-workloads");
  assert.equal(config.main, "workloads/workload-edge-worker.mjs");
  assert.equal(config.r2_buckets, undefined, "L0 forbids R2 buckets without HG-2");
  assert.equal(config.containers, undefined, "L0 forbids paid edge containers without HG-2");
  assert.equal(config.vars?.REQUEST_LIMIT_FAIL_OPEN, "false");
  assert.deepEqual(config.migrations?.[0]?.new_sqlite_classes, ["AgentState"]);
  assert.ok(Array.isArray(config.secrets?.required) && config.secrets.required.includes("WORKLOAD_BEARER_TOKEN"));
  assert.equal(config.vars?.WORKLOAD_BEARER_TOKEN, undefined, "Bearer secret must not be hardcoded in vars");

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentic-workloads-bundle-"));
  try {
    const wranglerBin = path.join(repoRoot, "node_modules", ".bin", "wrangler");
    const dryRun = runProcess(wranglerBin, ["deploy", "--config", wranglerConfigPath, "--dry-run", "--minify", "--outdir", outDir]);
    if (dryRun.status !== 0) {
      throw new Error(`wrangler dry-run failed:\n${dryRun.stdout}\n${dryRun.stderr}`);
    }
    const builtFiles = fs.readdirSync(outDir).filter((f) => f.endsWith(".js") || f.endsWith(".mjs"));
    assert.ok(builtFiles.length > 0, "Expected minified bundle output");
    const bundleBytes = builtFiles.reduce((sum, f) => sum + fs.statSync(path.join(outDir, f)).size, 0);
    assert.ok(bundleBytes > 0 && bundleBytes < 500_000, `Bundle ${bundleBytes} B must be < 500,000 B`);
    return {
      bundleBytes,
      bundleCeilingBytes: 500_000,
      r2Buckets: 0,
      paidContainers: 0,
      sqliteClasses: config.migrations[0].new_sqlite_classes,
      requestLimitFailOpen: false,
    };
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

function verifyStaticZeroTokenReadSurface() {
  const routerSource = fs.readFileSync(path.join(workerDir, "workloads", "workload-edge-worker.mjs"), "utf8");
  const startIdx = routerSource.indexOf("async function handleZeroTokenReadSurface");
  const endIdx = routerSource.indexOf("export function createWorkloadEdgeWorker");
  assert.ok(startIdx !== -1 && endIdx > startIdx, "Expected handleZeroTokenReadSurface in workload-edge-worker.mjs");
  const readSurfaceBody = routerSource.slice(startIdx, endIdx);
  assert.ok(!/dispatchModelStep|providerRuntime|createWorkloadProviderRuntime/.test(readSurfaceBody), "Read surface must have zero C-PROVIDER reference");
  return { staticReadSurfaceChars: readSurfaceBody.length, providerReferencesInReadSurface: 0 };
}

async function runSecretScanCheck() {
  const scanTargets = [
    path.join(workerDir, "wrangler.workloads.jsonc"),
    path.join(workerDir, "vitest.workloads.config.mts"),
    ...fs.readdirSync(path.join(workerDir, "workloads")).map((f) => path.join(workerDir, "workloads", f)),
    path.join(workerDir, "__tests__", "agentic-workloads.test.mjs"),
    path.join(workerDir, "__pbt__", "agentic-workloads-ledger.pbt.test.mjs"),
    path.join(workerDir, "test", "evidence", "agentic-workloads-vcc.test.ts"),
    path.join(workerDir, "test", "run-vcc-checks.mjs"),
  ];
  const secretPatterns = [
    { name: "openai-sk", regex: /\bsk-(?:proj-)?[A-Za-z0-9]{20,}\b/ },
    { name: "google-aiza", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
    { name: "github-pat", regex: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
    { name: "slack-token", regex: /\bxox[baprs]-[A-Za-z0-9-]{12,}\b/ },
    { name: "private-key-pem", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { name: "browser-secret-storage", regex: /localStorage\.setItem\s*\([^)]*(?:api[_-]?key|bearer|secret)/i },
  ];

  const retiredNamingPatterns = [
    new RegExp(["know", "grph"].join(""), "i"),
    new RegExp(["agentic", "graph"].join("")),
    new RegExp(["\\b(?:", "kg", "c(?=[_:/-]|\\b|[A-Z])|", "KG", "C(?=[_:/-]|\\b)|", "Kg", "c(?=[A-Z_]))"].join("")),
    new RegExp(["\\b(?:K", "G|k", "g)_"].join("")),
    new RegExp(["knowledge", "graph"].join(""), "i"),
    new RegExp(["knowledge", "-graph"].join(""), "i"),
    new RegExp(["knowledge", "_graph"].join(""), "i"),
    new RegExp(["knowledge", "\\.graph"].join(""), "i"),
  ];

  let findings = 0;
  for (const file of scanTargets) {
    const content = fs.readFileSync(file, "utf8");
    for (const rule of secretPatterns) {
      if (rule.regex.test(content)) {
        findings += 1;
        throw new Error(`Secret scan violation (${rule.name}) in ${path.relative(repoRoot, file)}`);
      }
    }
    for (const namingRegex of retiredNamingPatterns) {
      if (namingRegex.test(file) || namingRegex.test(content)) {
        findings += 1;
        throw new Error(`Retired naming token violation in ${path.relative(repoRoot, file)}`);
      }
    }
  }

  const ns = createLocalAgentStateNamespace();
  const worker = createWorkloadEdgeWorker({ verifyProviderCostEvidence: createWorkersAiTestVerifier() });
  const ephemeralSecret = "TRANSIENT_SECRET_SCAN_PROBE_KEY_7721";
  const env = { AGENT_STATE: ns, WORKLOAD_BEARER_TOKEN: "scan-bearer", REQUEST_LIMIT_FAIL_OPEN: "false" };
  const res = await worker.fetch(
    new Request("https://workloads.scan/run.start", {
      method: "POST",
      headers: {
        authorization: "Bearer scan-bearer",
        "content-type": "application/json",
        "x-goog-api-key": ephemeralSecret,
      },
      body: JSON.stringify({ runId: "secret-scan-probe", input: { goal: ephemeralSecret, steps: 1 } }),
    }),
    env,
  );
  assert.equal(res.status, 200);
  const snapshot = await readLedgerAuditSnapshot(ns);
  assert.ok(!exportLedgerBundle(snapshot, "json").includes(ephemeralSecret));
  assert.ok(!exportLedgerBundle(snapshot, "ndjson").includes(ephemeralSecret));

  return emitHostEvidence("check:secret-scan", ["TAD-9", "HG-4", "ADR-005"], {
    filesScanned: scanTargets.length,
    secretLeakFindings: findings,
    transientHeaderPersisted: 0,
  });
}

function runTtvCleanEnvCheck() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentic-workloads-ttv-"));
  const edgeModuleUrl = pathToFileURL(path.join(workerDir, "workloads", "workload-edge-worker.mjs")).href;
  const maxAllowedSteps = 3;
  const maxAllowedElapsedMs = 30 * 60 * 1000;
  const cleanEnv = {
    PATH: process.env.PATH,
    HOME: tempDir,
    TMPDIR: tempDir,
    NODE_NO_WARNINGS: "1",
  };

  try {
    const t0 = performance.now();
    const transcript = [];

    const step1 = runProcess(
      process.execPath,
      [
        "-e",
        `import fs from "node:fs";
         fs.writeFileSync("quickstart.json", JSON.stringify({
           edgeModuleUrl: ${JSON.stringify(edgeModuleUrl)},
           bearerToken: "quickstart-local-token",
           agentId: "quickstart-agent"
         }, null, 2));`,
      ],
      { cwd: tempDir, env: cleanEnv },
    );
    transcript.push({ step: 1, label: "init-quickstart-config", status: step1.status });
    assert.equal(step1.status, 0, step1.stderr);

    const step2 = runProcess(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import fs from "node:fs";
         const cfg = JSON.parse(fs.readFileSync("quickstart.json", "utf8"));
         const { createWorkloadEdgeWorker } = await import(cfg.edgeModuleUrl);
         const { createWorkersAiTestVerifier } = await import(new URL('../../../shared/workers-ai-cost-gate.test-utils.mjs', cfg.edgeModuleUrl));
         const worker = createWorkloadEdgeWorker({ verifyProviderCostEvidence: createWorkersAiTestVerifier() });
         const env = { WORKLOAD_BEARER_TOKEN: cfg.bearerToken, REQUEST_LIMIT_FAIL_OPEN: "false" };
         const startRes = await worker.fetch(new Request("https://workloads.quickstart/invoke", {
           method: "POST",
           headers: { authorization: "Bearer " + cfg.bearerToken, "content-type": "application/json" },
           body: JSON.stringify({
             invocation: "/run.start #mutating @agent:quickstart-agent @input:{\\"goal\\":\\"first-bounded-run\\"}",
             input: { runId: "ttv-run-001", input: { goal: "first-bounded-run", steps: 2 } }
           })
         }), env);
         const runBody = await startRes.json();
         const auditRes = await worker.fetch(new Request("https://workloads.quickstart/cost.audit", {
           headers: { authorization: "Bearer " + cfg.bearerToken }
         }), env);
         fs.writeFileSync("run-and-audit.json", JSON.stringify({ startStatus: startRes.status, runBody, auditStatus: auditRes.status, audit: await auditRes.json() }, null, 2));`,
      ],
      { cwd: tempDir, env: cleanEnv },
    );
    transcript.push({ step: 2, label: "execute-bounded-run-start", status: step2.status });
    assert.equal(step2.status, 0, step2.stderr);

    const step3 = runProcess(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import assert from "node:assert/strict";
         import fs from "node:fs";
         const out = JSON.parse(fs.readFileSync("run-and-audit.json", "utf8"));
         assert.equal(out.startStatus, 200);
         assert.equal(out.auditStatus, 200);
         assert.equal(out.runBody.outcome, "completed");
         assert.equal(out.runBody.receipt.schema, "agent-workload-receipt/v1");
         assert.equal(out.audit.totals.runs, 1);
         assert.equal(out.audit.totals.estimated_cost_usd, 0);
         assert.equal(out.audit.cost_log.prompt_tokens, 0);
         console.log(JSON.stringify({ runId: out.runBody.runId, cpu_ms: out.runBody.receipt.cpu_ms, billed_requests: out.runBody.receipt.billed_requests }));`,
      ],
      { cwd: tempDir, env: cleanEnv },
    );
    transcript.push({ step: 3, label: "verify-cost-audit-receipt", status: step3.status });
    assert.equal(step3.status, 0, step3.stderr);

    const elapsedMs = Math.round((performance.now() - t0) * 1000) / 1000;
    assert.ok(transcript.length <= maxAllowedSteps, `Expected <= ${maxAllowedSteps} steps`);
    assert.ok(elapsedMs <= maxAllowedElapsedMs, `Expected <= ${maxAllowedElapsedMs}ms`);
    const verifiedReceipt = JSON.parse(step3.stdout.trim());

    return emitHostEvidence("check:ttv-clean-env", ["VCC-10", "PRD-3"], {
      stepsExecuted: transcript.length,
      maxAllowedSteps,
      elapsedMs,
      maxAllowedElapsedMs,
      runId: verifiedReceipt.runId,
      receiptCpuMs: verifiedReceipt.cpu_ms,
      receiptBilledRequests: verifiedReceipt.billed_requests,
      allExitZero: transcript.every((s) => s.status === 0),
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function runSingleCheck(checkName) {
  if (!ALL_CHECKS.includes(checkName)) {
    throw new Error(`Unknown workload check: ${checkName}. Expected one of: ${ALL_CHECKS.join(", ")}`);
  }
  if (checkName === "check:secret-scan") return runSecretScanCheck();
  if (checkName === "check:ttv-clean-env") return runTtvCleanEnvCheck();

  const workerdRecords = WORKERD_BACKED_CHECKS.has(checkName) ? runWorkerdSuite(checkName) : new Map();
  const workerdRecord = workerdRecords.get(checkName);
  assert.ok(workerdRecord && workerdRecord.status === "passed", `Missing passed workerd evidence for ${checkName}`);

  if (checkName === "check:billing-zero") {
    const bundleAudit = verifyWranglerZeroSpendAndBundle();
    const cpuRecords = runWorkerdSuite("check:cpu-p95");
    const s0Metrics = cpuRecords.get("check:cpu-p95")?.metrics ?? {};
    assert.equal(s0Metrics.runs, 200);
    assert.equal(s0Metrics.billedTotalUsd, 0);
    return emitHostEvidence("check:billing-zero", ["VCC-01", "PRD-3", "TAD-3", "TAD-9"], {
      ...workerdRecord.metrics,
      ...bundleAudit,
      verifiedRuns200BilledUsd: s0Metrics.billedTotalUsd,
    });
  }
  if (checkName === "check:ledger-complete") {
    runNodeTestFiles(["__pbt__/agentic-workloads-ledger.pbt.test.mjs"]);
    return emitHostEvidence("check:ledger-complete", ["VCC-04", "TAD-9", "HG-4"], {
      ...workerdRecord.metrics,
      nodeFastCheckRuns: 540,
    });
  }
  if (checkName === "check:read-routes-zero-token") {
    const staticProof = verifyStaticZeroTokenReadSurface();
    return emitHostEvidence("check:read-routes-zero-token", ["VCC-05", "PRD-2", "TAD-5"], {
      ...workerdRecord.metrics,
      ...staticProof,
    });
  }
  return workerdRecord;
}

async function runAllChecks() {
  const t0 = performance.now();
  const workerdRecords = runWorkerdSuite(null);
  runNodeTestFiles(["__tests__/agentic-workloads.test.mjs", "__pbt__/agentic-workloads-ledger.pbt.test.mjs"]);

  const bundleAudit = verifyWranglerZeroSpendAndBundle();
  const staticReadProof = verifyStaticZeroTokenReadSurface();
  const s0Metrics = workerdRecords.get("check:cpu-p95")?.metrics ?? {};
  assert.equal(s0Metrics.runs, 200);
  assert.equal(s0Metrics.billedTotalUsd, 0);

  const finalRecords = new Map(workerdRecords);
  finalRecords.set("check:billing-zero", emitHostEvidence("check:billing-zero", ["VCC-01", "PRD-3", "TAD-3", "TAD-9"], {
    ...workerdRecords.get("check:billing-zero").metrics,
    ...bundleAudit,
    verifiedRuns200BilledUsd: s0Metrics.billedTotalUsd,
  }));
  finalRecords.set("check:ledger-complete", emitHostEvidence("check:ledger-complete", ["VCC-04", "TAD-9", "HG-4"], {
    ...workerdRecords.get("check:ledger-complete").metrics,
    nodeFastCheckRuns: 540,
  }));
  finalRecords.set("check:read-routes-zero-token", emitHostEvidence("check:read-routes-zero-token", ["VCC-05", "PRD-2", "TAD-5"], {
    ...workerdRecords.get("check:read-routes-zero-token").metrics,
    ...staticReadProof,
  }));
  finalRecords.set("check:secret-scan", await runSecretScanCheck());
  finalRecords.set("check:ttv-clean-env", runTtvCleanEnvCheck());

  for (const required of ALL_CHECKS) {
    const rec = finalRecords.get(required);
    assert.ok(rec && rec.status === "passed", `Required check ${required} did not pass`);
  }

  const totalWallMs = Math.round((performance.now() - t0) * 1000) / 1000;
  console.log(`AGENTIC_WORKLOADS_SUMMARY ${JSON.stringify({
    schema: "agentic-workloads-suite-summary/v1",
    checksPassed: ALL_CHECKS.length,
    checksRequired: ALL_CHECKS.length,
    totalWallMs,
    minifiedBundleBytes: bundleAudit.bundleBytes,
    s0Spike: s0Metrics,
    ttvCleanEnv: finalRecords.get("check:ttv-clean-env").metrics,
  })}`);
}

const args = process.argv.slice(2);
const checkArg = args.find((a) => a.startsWith("--check="))?.slice("--check=".length);
if (args.includes("--all") || !checkArg) {
  await runAllChecks();
} else {
  await runSingleCheck(checkArg);
}
