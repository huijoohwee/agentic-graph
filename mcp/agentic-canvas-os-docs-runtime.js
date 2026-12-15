import fs from "node:fs/promises";
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { AGENT_DOCS_REPOSITORY, AGENT_DICTIONARY_ROOT, AGENT_HISTORY_MANIFEST, AGENT_PINNED_RUNTIME_SOURCE_PATHS, GRAPH_DOC_PATHS, agentDocSourcePath } from "./agentic-os-doc-sources.mjs";

import {
  AGENTIC_CANVAS_OS_DOCS_KIND_FILES,
  AGENTIC_CANVAS_OS_LIVE_AGENT_PROOF_FILE,
  AGENTIC_CANVAS_OS_PROGRESSIVE_AGENTS_FILE,
} from "./agentic-canvas-os-docs-contract.mjs";
import {
  buildAgenticCanvasOsDocsInvokePayload,
} from "./agentic-canvas-os-docs-core.mjs";

const REQUIRED_DOC_FILE_NAMES = Object.freeze([
  ...Object.values(AGENTIC_CANVAS_OS_DOCS_KIND_FILES),
  AGENTIC_CANVAS_OS_LIVE_AGENT_PROOF_FILE,
  AGENTIC_CANVAS_OS_PROGRESSIVE_AGENTS_FILE,
]);

const normalizeText = (value) => String(value || "").trim();
const execFileAsync = promisify(execFile);
const SOURCE_REVISION_PATTERN = /^[0-9a-f]{40}$/;
const CANONICAL_DOCS_REPOSITORY = AGENT_DOCS_REPOSITORY;
const DOCS_SOURCE_AUTHORITY_ERROR_MESSAGE =
  "Agentic OS docs source authority could not be verified.";

const sourceAuthorityError = (message) => Object.assign(new Error(message), {
  code: "docs_source_authority_unverified",
});

const normalizeGitHubRepositoryIdentity = (remoteUrl) => {
  const value = normalizeText(remoteUrl);
  let repositoryPath = "";
  const httpsMatch = value.match(/^https:\/\/github\.com\/(.+)$/i);
  const scpSshMatch = value.match(/^git@github\.com:(.+)$/i);
  const urlSshMatch = value.match(/^ssh:\/\/git@github\.com(?::22)?\/(.+)$/i);
  if (httpsMatch) repositoryPath = httpsMatch[1];
  else if (scpSshMatch) repositoryPath = scpSshMatch[1];
  else if (urlSshMatch) repositoryPath = urlSshMatch[1];
  else return "";

  const normalizedPath = repositoryPath.replace(/\/+$/, "").replace(/\.git$/i, "");
  const segments = normalizedPath.split("/");
  if (segments.length !== 2 || segments.some((segment) => !segment)) return "";
  return segments.map((segment) => segment.toLowerCase()).join("/");
};

const PINNED_DOCS_CACHE_SCHEMA = "agentic-graph/pinned-agentic-os-docs-cache/v1";
const isSafeArchivePath = (entry) => {
  const value = entry.replace(/\/$/, "");
  if (!value || value.startsWith("/") || value.split("/").includes("..")) return false;
  return AGENT_PINNED_RUNTIME_SOURCE_PATHS.some((sourcePath) => (
    value === sourcePath || value.startsWith(`${sourcePath}/`)
      || sourcePath.startsWith(`${value}/`)
  ));
};

export function createPinnedAgenticOsDocsArchive({ repositoryRoot, revision }) {
  if (!SOURCE_REVISION_PATTERN.test(String(revision || ""))) throw new Error("Pinned Agentic OS docs ref must be an exact SHA");
  const gitEntries = execFileSync("git", [
    "-C", path.resolve(repositoryRoot), "ls-tree", "-r", "-z", "--full-tree", revision,
    "--", ...AGENT_PINNED_RUNTIME_SOURCE_PATHS,
  ], { maxBuffer: 16 * 1024 * 1024 });
  const records = gitEntries.toString("utf8").split("\0").filter(Boolean);
  if (!records.length || records.some((record) => {
    const tab = record.indexOf("\t");
    const [mode, type] = record.slice(0, tab).split(" ");
    const filePath = record.slice(tab + 1);
    return type !== "blob" || !["100644", "100755"].includes(mode) || !isSafeArchivePath(filePath);
  })) {
    throw new Error("The exact pinned Agentic OS docs archive contains unsupported source entries");
  }
  const archivePaths = AGENT_PINNED_RUNTIME_SOURCE_PATHS.filter((sourcePath) => records.some((record) => {
    const filePath = record.slice(record.indexOf("\t") + 1);
    return filePath === sourcePath || filePath.startsWith(`${sourcePath}/`);
  }));
  const archive = execFileSync("git", [
    "-C", path.resolve(repositoryRoot), "archive", "--format=tar", revision,
    ...archivePaths,
  ], { maxBuffer: 64 * 1024 * 1024 });
  const entries = execFileSync("tar", ["-tf", "-"], { input: archive, encoding: "utf8" })
    .split("\n").filter(Boolean);
  if (!entries.length || entries.some((entry) => !isSafeArchivePath(entry))) {
    throw new Error("The exact pinned Agentic OS docs archive has an invalid path inventory");
  }
  const archiveDigest = createHash("sha256").update(archive).digest("hex");
  const marker = JSON.stringify({ schema: PINNED_DOCS_CACHE_SCHEMA, ref: revision, archiveDigest });
  return { archive, archiveDigest, marker };
}

function inspectRegularTree(root, { excludeCacheMarker = false } = {}) {
  const files = new Map();
  const directories = new Set();
  const visit = (directory, relative = "") => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = entry.name;
      if (!relative && excludeCacheMarker && name === ".agentic-os-docs-cache.json") continue;
      const absolutePath = path.join(directory, name);
      const relativePath = relative ? `${relative}/${name}` : name;
      const info = lstatSync(absolutePath);
      if (info.isSymbolicLink()) throw new Error("Pinned Agentic OS docs cache contains a symbolic link");
      if (info.isDirectory()) {
        directories.add(relativePath);
        visit(absolutePath, relativePath);
      } else if (info.isFile()) {
        files.set(relativePath, { absolutePath, executable: (info.mode & 0o111) !== 0 });
      } else {
        throw new Error("Pinned Agentic OS docs cache contains an unsupported filesystem entry");
      }
    }
  };
  visit(root);
  return { files, directories };
}

export function verifyPinnedAgenticOsDocsCache({ docsRoot, expectedRevision, repositoryRoot, archiveInfo }) {
  const absoluteDocsRoot = path.resolve(docsRoot);
  const cacheRoot = path.resolve(absoluteDocsRoot, "../..");
  const markerPath = path.join(cacheRoot, ".agentic-os-docs-cache.json");
  try {
    if (!lstatSync(absoluteDocsRoot).isDirectory() || !lstatSync(cacheRoot).isDirectory()
        || !lstatSync(markerPath).isFile()) return false;
    const markerText = readFileSync(markerPath, "utf8");
    const markerValue = JSON.parse(markerText);
    if (markerValue.schema !== PINNED_DOCS_CACHE_SCHEMA || markerValue.ref !== expectedRevision
        || !/^[0-9a-f]{64}$/.test(String(markerValue.archiveDigest || ""))) return false;
    const sourceArchive = archiveInfo ?? createPinnedAgenticOsDocsArchive({ repositoryRoot, revision: expectedRevision });
    if (markerText !== `${sourceArchive.marker}\n` || markerValue.archiveDigest !== sourceArchive.archiveDigest) return false;
    const staging = mkdtempSync(path.join(tmpdir(), "agentic-os-docs-verify-"));
    try {
      execFileSync("tar", ["-xf", "-", "-C", staging], {
        input: sourceArchive.archive,
        stdio: ["pipe", "ignore", "pipe"],
      });
      const expected = inspectRegularTree(staging);
      const actual = inspectRegularTree(cacheRoot, { excludeCacheMarker: true });
      if (expected.files.size !== actual.files.size || expected.directories.size !== actual.directories.size) return false;
      for (const [relativePath, expectedFile] of expected.files) {
        const actualFile = actual.files.get(relativePath);
        if (!actualFile || expectedFile.executable !== actualFile.executable
            || !readFileSync(expectedFile.absolutePath).equals(readFileSync(actualFile.absolutePath))) return false;
      }
      for (const relativePath of expected.directories) if (!actual.directories.has(relativePath)) return false;
      return true;
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } catch {
    return false;
  }
}

function findCanonicalAgenticOsRepositoryRoot(startDir) {
  let cursor = path.resolve(startDir);
  while (true) {
    const candidate = path.join(cursor, "agentic-os");
    if (existsSync(path.join(candidate, AGENT_DICTIONARY_ROOT, "DICTIONARY-COMMAND.md"))) {
      try {
        const topLevel = normalizeText(execFileSync("git", [
          "-C", candidate, "rev-parse", "--show-toplevel",
        ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
        if (path.resolve(topLevel) === path.resolve(candidate)) return candidate;
      } catch {
        // Continue to the next ancestor when a marker is outside a Git checkout.
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) return "";
    cursor = parent;
  }
}

function assertPinnedAgenticOsSourceAuthority(repositoryRoot, revision) {
  const remoteUrls = normalizeText(execFileSync("git", [
    "-C", repositoryRoot, "remote", "get-url", "--all", "origin",
  ], { encoding: "utf8" })).split(/\r?\n/).map(normalizeText).filter(Boolean);
  if (!remoteUrls.length || remoteUrls.some((remoteUrl) => (
    normalizeGitHubRepositoryIdentity(remoteUrl) !== CANONICAL_DOCS_REPOSITORY
  ))) throw sourceAuthorityError("Agentic OS docs checkout origin is not canonical");
  const originMain = normalizeText(execFileSync("git", [
    "-C", repositoryRoot, "rev-parse", "--verify", "refs/remotes/origin/main^{commit}",
  ], { encoding: "utf8" }));
  if (!SOURCE_REVISION_PATTERN.test(originMain)) throw sourceAuthorityError("Agentic OS origin/main did not resolve to an exact Git SHA");
  try {
    execFileSync("git", ["-C", repositoryRoot, "merge-base", "--is-ancestor", revision, originMain], {
      stdio: ["ignore", "ignore", "ignore"],
    });
  } catch {
    throw sourceAuthorityError("Pinned Agentic OS docs ref is not contained in fetched origin/main");
  }
}

async function resolvePinnedCacheRevision({ absoluteDocsRoot, configuredRevision }) {
  const cacheRoot = path.resolve(absoluteDocsRoot, "../..");
  const markerPath = path.join(cacheRoot, ".agentic-os-docs-cache.json");
  if (!existsSync(markerPath)) return null;
  let marker;
  try { marker = JSON.parse(await fs.readFile(markerPath, "utf8")); }
  catch { throw sourceAuthorityError("Pinned Agentic OS docs cache marker is unreadable"); }
  if (marker.schema !== PINNED_DOCS_CACHE_SCHEMA || !SOURCE_REVISION_PATTERN.test(String(marker.ref || ""))) {
    throw sourceAuthorityError("Pinned Agentic OS docs cache marker is invalid");
  }
  const graphRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  let contract;
  try {
    const contractText = await fs.readFile(path.join(graphRoot, "docs", "runtime-readiness-contract.md"), "utf8");
    const frontmatter = String(contractText).match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    contract = frontmatter ? yaml.load(frontmatter[1]) : null;
  } catch {
    throw sourceAuthorityError("Graph runtime docs pin could not be verified");
  }
  const pinnedRef = normalizeText(contract?.docs_dependency?.ref);
  if (!SOURCE_REVISION_PATTERN.test(pinnedRef) || marker.ref !== pinnedRef
      || (configuredRevision && configuredRevision !== pinnedRef)) {
    throw sourceAuthorityError("Pinned Agentic OS docs cache does not match the Graph runtime contract");
  }
  const repositoryRoot = findCanonicalAgenticOsRepositoryRoot(graphRoot);
  if (!repositoryRoot) throw sourceAuthorityError("Canonical Agentic OS docs checkout could not be resolved");
  try {
    assertPinnedAgenticOsSourceAuthority(repositoryRoot, pinnedRef);
  } catch (error) {
    if (error?.code === "docs_source_authority_unverified") throw error;
    throw sourceAuthorityError("Pinned Agentic OS source authority could not be verified");
  }
  let archiveInfo;
  try { archiveInfo = createPinnedAgenticOsDocsArchive({ repositoryRoot, revision: pinnedRef }); }
  catch { throw sourceAuthorityError("Pinned Agentic OS docs archive could not be verified"); }
  if (!verifyPinnedAgenticOsDocsCache({
    docsRoot: absoluteDocsRoot, expectedRevision: pinnedRef, repositoryRoot, archiveInfo,
  })) throw sourceAuthorityError("Pinned Agentic OS docs cache digest does not match its source files");
  return pinnedRef;
}

export const resolveAgenticCanvasOsDocsRevision = async ({ absoluteDocsRoot, env = process.env }) => {
  const configuredRevision = normalizeText(env.AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_REVISION);
  if (configuredRevision) {
    if (!SOURCE_REVISION_PATTERN.test(configuredRevision)) {
      throw new Error("AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_REVISION must be an exact 40-character SHA");
    }
  }

  const cachedRevision = await resolvePinnedCacheRevision({
    absoluteDocsRoot,
    configuredRevision,
  });
  if (cachedRevision) return cachedRevision;

  let repositoryRoot;
  try {
    const { stdout } = await execFileAsync("git", [
      "-C", path.resolve(absoluteDocsRoot), "rev-parse", "--show-toplevel",
    ]);
    repositoryRoot = path.resolve(normalizeText(stdout));
    const [resolvedDocsRoot, expectedDocsRoot] = await Promise.all([
      fs.realpath(path.resolve(absoluteDocsRoot)),
      fs.realpath(path.join(repositoryRoot, AGENT_DICTIONARY_ROOT)),
    ]);
    if (resolvedDocsRoot !== expectedDocsRoot) {
      throw sourceAuthorityError("Agentic OS docs root is not the repository docs root");
    }
  } catch (error) {
    if (error?.code === "docs_source_authority_unverified") throw error;
    throw sourceAuthorityError("Agentic OS docs root is not a Git checkout");
  }

  const { stdout: dirtyOutput } = await execFileAsync("git", [
    "-C",
    repositoryRoot,
    "status",
    "--porcelain",
    "--untracked-files=all",
    "--",
    AGENT_DICTIONARY_ROOT,
    AGENT_HISTORY_MANIFEST,
    "docs",
  ]);
  if (normalizeText(dirtyOutput)) {
    throw sourceAuthorityError(
      "Agentic OS docs checkout has uncommitted content and cannot provide an exact source revision",
    );
  }

  let remoteUrls;
  try {
    const { stdout } = await execFileAsync("git", [
      "-C", repositoryRoot, "remote", "get-url", "--all", "origin",
    ]);
    remoteUrls = String(stdout || "").split(/\r?\n/).map(normalizeText).filter(Boolean);
  } catch {
    throw sourceAuthorityError("Agentic OS docs checkout has no canonical origin");
  }
  if (
    remoteUrls.length === 0
    || remoteUrls.some((remoteUrl) => (
      normalizeGitHubRepositoryIdentity(remoteUrl) !== CANONICAL_DOCS_REPOSITORY
    ))
  ) {
    throw sourceAuthorityError("Agentic OS docs checkout origin is not canonical");
  }

  const { stdout } = await execFileAsync("git", ["-C", repositoryRoot, "rev-parse", "HEAD"]);
  const revision = normalizeText(stdout);
  if (!SOURCE_REVISION_PATTERN.test(revision)) {
    throw sourceAuthorityError("Agentic OS docs checkout did not resolve to an exact Git SHA");
  }

  let originMainRevision;
  try {
    const { stdout: originMainOutput } = await execFileAsync("git", [
      "-C", repositoryRoot, "rev-parse", "--verify", "refs/remotes/origin/main^{commit}",
    ]);
    originMainRevision = normalizeText(originMainOutput);
    if (!SOURCE_REVISION_PATTERN.test(originMainRevision)) throw new Error("invalid revision");
    await execFileAsync("git", [
      "-C", repositoryRoot, "merge-base", "--is-ancestor", revision, originMainRevision,
    ]);
  } catch {
    throw sourceAuthorityError(
      "Agentic OS docs checkout HEAD is not contained in fetched origin/main",
    );
  }

  if (configuredRevision && configuredRevision !== revision) {
    throw new Error(`AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_REVISION ${configuredRevision} does not match docs checkout HEAD ${revision}`);
  }
  if (!configuredRevision && !normalizeText(env.AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_ROOT)) {
    try {
      const graphRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
      const contractPath = path.join(graphRoot, "docs", "runtime-readiness-contract.md");
      const contractText = await fs.readFile(contractPath, "utf8");
      const frontmatterMatch = String(contractText || "").match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
      const parsedContract = frontmatterMatch ? yaml.load(frontmatterMatch[1]) : null;
      const pinnedRef = normalizeText(parsedContract?.docs_dependency?.ref);
      if (SOURCE_REVISION_PATTERN.test(pinnedRef) && pinnedRef !== revision) {
        await execFileAsync("git", ["-C", repositoryRoot, "merge-base", "--is-ancestor", pinnedRef, revision]);
        await execFileAsync("git", [
          "-C",
          repositoryRoot,
          "diff",
          "--quiet",
          pinnedRef,
          revision,
          "--",
          AGENT_DICTIONARY_ROOT,
          AGENT_HISTORY_MANIFEST,
          "docs",
        ]);
        return pinnedRef;
      }
    } catch {
      // Fall back to checkout HEAD when pinned ref is not an unchanged ancestor.
    }
  }
  return revision;
};

export const resolveAgenticCanvasOsLiveProofRevision = async ({ absoluteDocsRoot }) => {
  const repositoryRoot = path.resolve(absoluteDocsRoot, "../..");
  const manifest = JSON.parse(await fs.readFile(path.join(repositoryRoot, AGENT_HISTORY_MANIFEST), "utf8"));
  const entry = manifest.history?.find(item => item.source === "docs/LIVE-AGENT-PROVIDER-PROOF.md");
  if (!entry || !SOURCE_REVISION_PATTERN.test(entry.sourceRevision)
      || entry.editable !== false || entry.currentRuntimeProof !== false) {
    throw sourceAuthorityError("Historical provider proof identity is missing");
  }
  return entry.sourceRevision;
};

export const resolveAgenticOsDocPath = ({ absoluteDocsRoot, fileName,
  graphRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") }) => {
  if (Object.hasOwn(GRAPH_DOC_PATHS, fileName)) return path.join(graphRoot, GRAPH_DOC_PATHS[fileName]);
  return path.join(path.resolve(absoluteDocsRoot, "../.."), agentDocSourcePath(fileName));
};

export const resolveAgenticCanvasOsDocsRoot = ({
  rootDir = process.cwd(),
  env = process.env,
} = {}) => {
  const explicitRoot = normalizeText(env.AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_ROOT);
  if (explicitRoot) {
    const resolved = path.resolve(explicitRoot);
    if (!existsSync(path.join(resolved, "DICTIONARY-COMMAND.md"))) {
      throw new Error(`AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_ROOT is not a readable Agentic OS docs root: ${resolved}`);
    }
    return resolved;
  }
  const findMarkerBackedAncestorRoot = (startDir) => {
    let cursor = path.resolve(startDir);
    while (true) {
      const candidate = path.join(cursor, "agentic-os", AGENT_DICTIONARY_ROOT);
      if (existsSync(path.join(candidate, "DICTIONARY-COMMAND.md"))) return candidate;
      const parent = path.dirname(cursor);
      if (parent === cursor) return "";
      cursor = parent;
    }
  };
  const ancestorRoot = findMarkerBackedAncestorRoot(rootDir);
  if (ancestorRoot) return ancestorRoot;
  try {
    const gitCommonDir = normalizeText(execFileSync(
      "git",
      ["-C", path.resolve(rootDir), "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ));
    const canonicalRepositoryRoot = path.basename(gitCommonDir) === ".git"
      ? path.dirname(gitCommonDir)
      : gitCommonDir;
    const canonicalRoot = findMarkerBackedAncestorRoot(canonicalRepositoryRoot);
    if (canonicalRoot) return canonicalRoot;
  } catch {
    // Non-Git callers still receive the marker-backed resolution error below.
  }
  throw new Error(`Could not resolve agentic-os/catalog/dictionaries from ${path.resolve(rootDir)}`);
};

export async function runAgenticCanvasOsDocsInvokeTool(args = {}, {
  rootDir = process.cwd(),
  env = process.env,
} = {}) {
  try {
    const absoluteDocsRoot = resolveAgenticCanvasOsDocsRoot({ rootDir, env });
    const sourceRevision = await resolveAgenticCanvasOsDocsRevision({ absoluteDocsRoot, env });
    const liveAgentProviderProofRevision = await resolveAgenticCanvasOsLiveProofRevision({
      absoluteDocsRoot,
      sourceRevision,
      env,
    });
    const docsContentByFileName = {};
    const missing = [];

    for (const fileName of REQUIRED_DOC_FILE_NAMES) {
      try {
        docsContentByFileName[fileName] = await fs.readFile(resolveAgenticOsDocPath({ absoluteDocsRoot, fileName }), "utf8");
      } catch {
        missing.push(fileName);
        docsContentByFileName[fileName] = "";
      }
    }

    const payload = buildAgenticCanvasOsDocsInvokePayload({
      docsContentByFileName,
      token: args.token,
      query: args.query,
      includeContent: args.includeContent === true,
      limit: args.limit,
      absoluteDocsRoot,
      sourceRevision,
      liveAgentProviderProofRevision,
    });

    if (missing.length) {
      return {
        ...payload,
        ok: false,
        error: {
          code: "docs_root_unreadable",
          message: `Missing required Agentic OS docs files: ${missing.join(", ")}`,
        },
      };
    }

    return payload;
  } catch {
    throw sourceAuthorityError(DOCS_SOURCE_AUTHORITY_ERROR_MESSAGE);
  }
}
