import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  AgentGraphError,
  checkAgentGraphBudget,
  compareStableStrings,
} from "./contract.mjs";
import { iterateAgentGraphSnapshotShards } from "./query-shards.mjs";

const MAX_SEED_PATHS = 64;
const MAX_IMPACT_HOPS = 6;
const DEFAULT_IMPACT_HOPS = 2;

const boundedInteger = (value, fallback, minimum, maximum) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, Math.floor(number))) : fallback;
};

export function createQueryCheckpoint(options = {}, stage = "snapshot-query") {
  let operations = 0;
  const checkpoint = () => {
    operations += 1;
    if (operations % 128 === 0) {
      checkAgentGraphBudget({ ...options, stage, details: { operations } });
    }
  };
  checkpoint.force = () => checkAgentGraphBudget({
    ...options,
    stage,
    details: { operations },
  });
  checkpoint.force();
  return checkpoint;
}

export function evidenceForEdge(edge) {
  const properties = edge?.properties || {};
  return {
    edgeId: edge.id,
    sourcePath: String(properties["evidence:sourcePath"] || ""),
    lineStart: Number(properties["evidence:lineStart"] || 1),
    lineEnd: Number(properties["evidence:lineEnd"] || properties["evidence:lineStart"] || 1),
    columnStart: Number(properties["evidence:columnStart"] || 1),
    columnEnd: Number(properties["evidence:columnEnd"] || properties["evidence:columnStart"] || 1),
    excerpt: String(properties["evidence:excerpt"] || ""),
    excerptHash: String(properties["evidence:excerptHash"] || ""),
    kind: String(properties["evidence:kind"] || ""),
    confidence: String(properties["evidence:confidence"] || ""),
    certainty: String(properties["evidence:certainty"] || ""),
    ruleId: String(properties["evidence:ruleId"] || ""),
    explanation: String(properties["evidence:explanation"] || ""),
    parserId: String(properties["evidence:parserId"] || ""),
    parserVersion: String(properties["evidence:parserVersion"] || ""),
    parserDigest: String(properties["evidence:parserDigest"] || ""),
    sourceDigest: String(properties["evidence:sourceDigest"] || ""),
    premiseEdgeIds: properties["evidence:premiseEdgeIds"] || [],
    candidateCount: properties["evidence:candidateCount"] ?? 1,
    candidateIds: properties["evidence:candidateIds"] || [],
  };
}

export const normalizeImpactSeedPath = (rawPath) => {
  const trimmed = String(rawPath || "").trim().replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  if (!trimmed || trimmed.length > 512) return "";
  const normalized = path.posix.normalize(trimmed);
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../")) return "";
  return normalized;
};

export const isTestSourcePath = (relativePath) => (
  /(?:^|\/)(?:__tests__|__pbt__)\//u.test(relativePath)
  || /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(relativePath)
  || /(?:^|\/)test_[^/]+\.py$/u.test(relativePath)
);

const parseSeedPaths = (args = {}) => {
  const rawList = Array.isArray(args.seedPaths) && args.seedPaths.length > 0
    ? args.seedPaths
    : [args.from || args.query].filter(Boolean);
  if (!rawList.length) {
    throw new AgentGraphError("seed_paths_required", "seedPaths (or from/query) is required for impact_closure queries.");
  }
  if (rawList.length > MAX_SEED_PATHS) {
    throw new AgentGraphError("seed_paths_limit_exceeded", `seedPaths accepts at most ${MAX_SEED_PATHS} repo-relative paths.`);
  }
  const normalized = [...new Set(rawList.map(normalizeImpactSeedPath).filter(Boolean))].sort(compareStableStrings);
  if (!normalized.length) {
    throw new AgentGraphError("seed_paths_invalid", "seedPaths must contain valid repo-relative paths.");
  }
  return normalized;
};

export async function queryAgentGraphImpactClosure(snapshot, args = {}, options = {}) {
  const checkpoint = options.checkpoint || createQueryCheckpoint(options, "snapshot-impact-closure");
  const mode = String(args.mode || "impact_closure");
  const seedPaths = parseSeedPaths(args);
  const maxHops = boundedInteger(args.maxHops ?? args.maxDepth, DEFAULT_IMPACT_HOPS, 1, MAX_IMPACT_HOPS);
  const includeTests = args.includeTests !== false;
  const limit = boundedInteger(args.limit, 200, 1, 1000);

  const nodeSourcePath = new Map();
  const indexedSources = new Set();
  const rawEdges = [];

  for await (const { shard } of iterateAgentGraphSnapshotShards(snapshot, {
    ...options,
    checkpoint,
  })) {
    for (const node of shard.nodes || []) {
      checkpoint();
      const sourcePath = normalizeImpactSeedPath(
        node.properties?.["corpus:sourcePath"] || (node.type === "SourceFile" ? node.label : ""),
      );
      if (!sourcePath) continue;
      nodeSourcePath.set(node.id, sourcePath);
      if (node.type === "SourceFile") indexedSources.add(sourcePath);
    }
    for (const edge of shard.edges || []) {
      checkpoint();
      if (edge.label === "resolvesToSource" || edge.label === "resolvesTo") {
        rawEdges.push(edge);
      }
    }
  }

  const incomingByTarget = new Map();
  for (const edge of rawEdges) {
    checkpoint();
    const targetPath = nodeSourcePath.get(edge.target);
    const importerPath = normalizeImpactSeedPath(
      edge.properties?.["evidence:sourcePath"] || nodeSourcePath.get(edge.source) || "",
    );
    if (!targetPath || !importerPath || importerPath === targetPath) continue;
    let byImporter = incomingByTarget.get(targetPath);
    if (!byImporter) {
      byImporter = new Map();
      incomingByTarget.set(targetPath, byImporter);
    }
    const existing = byImporter.get(importerPath);
    if (!existing || compareStableStrings(edge.id, existing.id) < 0) {
      byImporter.set(importerPath, edge);
    }
  }

  const visitedPaths = new Set(seedPaths);
  const unindexedSeedPaths = seedPaths.filter((seedPath) => !indexedSources.has(seedPath));
  const reverseImporters = [];
  const traversedEdges = [];
  let frontier = seedPaths.filter((seedPath) => indexedSources.has(seedPath));
  let limitTruncated = false;

  for (let hop = 1; hop <= maxHops && frontier.length > 0; hop += 1) {
    checkpoint();
    const nextFrontier = [];
    for (const targetPath of frontier) {
      const importers = incomingByTarget.get(targetPath);
      if (!importers) continue;
      const sortedImporters = [...importers.entries()]
        .sort(([left], [right]) => compareStableStrings(left, right));
      for (const [importerPath, edge] of sortedImporters) {
        checkpoint();
        if (visitedPaths.has(importerPath)) continue;
        if (!includeTests && isTestSourcePath(importerPath)) continue;
        if (visitedPaths.size >= limit) {
          limitTruncated = true;
          break;
        }
        visitedPaths.add(importerPath);
        nextFrontier.push(importerPath);
        traversedEdges.push(edge);
        reverseImporters.push({
          path: importerPath,
          importedPath: targetPath,
          hop,
          isTest: isTestSourcePath(importerPath),
          edgeId: edge.id,
          certainty: String(edge.properties?.["evidence:certainty"] || "inferred"),
        });
      }
      if (limitTruncated) break;
    }
    if (limitTruncated) break;
    frontier = nextFrontier.sort(compareStableStrings);
  }

  const depthLimited = !limitTruncated && frontier.some((targetPath) => {
    const importers = incomingByTarget.get(targetPath);
    if (!importers) return false;
    for (const importerPath of importers.keys()) {
      if (!visitedPaths.has(importerPath) && (includeTests || !isTestSourcePath(importerPath))) {
        return true;
      }
    }
    return false;
  });

  const allPaths = [...visitedPaths].sort(compareStableStrings);
  const editCandidates = allPaths.filter((entry) => !isTestSourcePath(entry));
  const affectedTests = includeTests ? allPaths.filter((entry) => isTestSourcePath(entry)) : [];
  const writeScope = [...new Set([...editCandidates, ...affectedTests])].sort(compareStableStrings);

  return {
    mode,
    snapshotDigest: snapshot.pointer.snapshotDigest,
    seedPaths,
    unindexedSeedPaths,
    maxHops,
    includeTests,
    editCandidates,
    affectedTests,
    writeScope,
    reverseImporters,
    citations: traversedEdges.map(evidenceForEdge),
    retrieval: snapshot.manifest.retrieval,
    cost: snapshot.manifest.cost,
    completeness: {
      complete: !limitTruncated && !depthLimited && unindexedSeedPaths.length === 0,
      truncated: limitTruncated || depthLimited,
      reason: limitTruncated
        ? "result_limit"
        : depthLimited
          ? "max_hops"
          : unindexedSeedPaths.length > 0
            ? "seed_unindexed"
            : "full_impact_closure",
      limit,
      maxHops,
    },
  };
}

export async function discoverImpactWriteScope({
  rootPath,
  seedPaths,
  maxHops = DEFAULT_IMPACT_HOPS,
  includeTests = true,
  limit = 200,
  outputRoot = null,
  runtime = null,
  agenticGraphRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."),
} = {}) {
  const resolvedRoot = path.resolve(String(rootPath || ""));
  let tempOutputRoot = null;
  const effectiveOutputRoot = outputRoot
    ? path.resolve(outputRoot)
    : (tempOutputRoot = await mkdtemp(path.join(tmpdir(), "agent-graph-impact-")));
  try {
    const activeRuntime = runtime ?? (await import("./runtime.mjs")).createAgentGraphRuntime({
      agenticGraphRoot,
      allowedRoots: [resolvedRoot],
      outputRoot: effectiveOutputRoot,
    });
    const ingested = await activeRuntime.ingest({
      rootPath: resolvedRoot,
      strict: false,
      useCache: true,
    });
    if (!ingested?.ok) return ingested;
    return await activeRuntime.query({
      graphId: ingested.graphId,
      expectedSnapshotDigest: ingested.snapshotDigest,
      mode: "impact_closure",
      seedPaths,
      maxHops,
      includeTests,
      limit,
    });
  } finally {
    if (tempOutputRoot) {
      await rm(tempOutputRoot, { recursive: true, force: true });
    }
  }
}

export const suggestWriteScope = discoverImpactWriteScope;
