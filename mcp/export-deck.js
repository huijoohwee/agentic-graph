import fs from "node:fs/promises";
import path from "node:path";

import { ExportProviderError } from "./export-provider-http.js";

const MAX_FINDINGS = 50;
/** Front matter a deck shows or plays. Everything else in the source header stays out of the exported file. */
const DECK_KEYS = Object.freeze([
  "continuity_id", "version", "layout", "transition", "background", "authors", "institution", "meeting", "date", "venue", "fragments",
]);

const loadPresentationRuntime = () => import("../grph-shared/dist/presentation/index.js");

const isInside = (root, candidate) => {
  const relative = path.relative(root, candidate);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/** Rebuild deck Markdown from the validated body plus only the header keys a deck may show. */
export const buildDeckMarkdown = ({ frontmatter = {}, body = "" }) => {
  const header = DECK_KEYS
    .filter((key) => typeof frontmatter[key] === "string" && frontmatter[key].trim() && !/[\r\n]/.test(frontmatter[key]))
    .map((key) => `${key}: ${frontmatter[key].trim()}`);
  return header.length > 0 ? `---\n${header.join("\n")}\n---\n\n${body}` : body;
};

/**
 * Read the local pictures and videos a deck names. A file must really sit below `rootPath` once links are followed;
 * anything else is left out, and the builder reports it as missing.
 */
export const loadDeckAssets = async ({ markdown, documentPath, rootPath, runtime, readLimitBytes = runtime.ASSET_LIMITS.bytesPerFile }) => {
  const assets = {};
  let total = 0;
  const root = await fs.realpath(rootPath);
  for (const source of runtime.listSlideAssetSources(markdown)) {
    let relative;
    try {
      relative = decodeURIComponent(source.split(/[?#]/)[0]);
    } catch {
      continue;
    }
    if (!relative || path.isAbsolute(relative) || relative.includes("\0")) continue;
    try {
      const file = await fs.realpath(path.resolve(path.dirname(documentPath), relative));
      if (!isInside(root, file)) continue;
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size > readLimitBytes || total + stat.size > runtime.ASSET_LIMITS.totalBytes) continue;
      assets[source] = new Uint8Array(await fs.readFile(file));
      total += stat.size;
    } catch (error) {
      if (!["ENOENT", "ENOTDIR", "EACCES", "ELOOP"].includes(error?.code)) throw error;
    }
  }
  return assets;
};

export const describeFindings = (findings) => {
  const lines = findings.slice(0, MAX_FINDINGS).map((finding) => `Slide ${finding.slideIndex + 1}: ${finding.message}`.slice(0, 300));
  return findings.length > MAX_FINDINGS ? [...lines.slice(0, -1), `${findings.length - MAX_FINDINGS + 1} more findings are not listed.`] : lines;
};

/** Build the one PowerPoint file that every provider receives. */
export const buildDeckFile = async ({ artifact, title, provider, runtime: supplied }) => {
  const runtime = supplied ?? await loadPresentationRuntime();
  const markdown = buildDeckMarkdown(artifact);
  const segments = String(artifact.artifact_id || "").split("/").filter(Boolean);
  const assets = artifact.file_path
    ? await loadDeckAssets({ markdown, documentPath: artifact.file_path, rootPath: path.resolve(artifact.file_path, ...segments.map(() => "..")), runtime })
    : {};
  try {
    const deck = runtime.buildPresentationArtifactFromMarkdown({ markdown, title, assets });
    return { bytes: deck.bytes, mimeType: deck.mimeType, slideCount: deck.slides.length, findings: describeFindings(deck.findings) };
  } catch (error) {
    throw new ExportProviderError(error instanceof Error ? error.message : "The deck could not be built", {
      code: "ARTIFACT_CONTENT_INVALID",
      provider,
    });
  }
};
