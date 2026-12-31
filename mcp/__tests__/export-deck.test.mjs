import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { strFromU8, unzipSync } from "fflate";

import * as runtime from "../../grph-shared/dist/presentation/index.js";
import { buildDeckFile, buildDeckMarkdown, describeFindings, loadDeckAssets } from "../export-deck.js";
import { readExportArtifact } from "../export-artifact-reader.js";
import { EXPORT_PUBLISH_CONTRACT_VERSION, validateExportPublishResult } from "../export-publish-contract.js";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 1, 0, 8, 2, 0, 0, 0, 0, 0, 0, 0]);

const withRepo = async (run) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "deck-export-")));
  try {
    await fs.mkdir(path.join(base, "repo/docs/img"), { recursive: true });
    await fs.writeFile(path.join(base, "repo/docs/img/a b.png"), PNG);
    await fs.writeFile(path.join(base, "secret.png"), PNG);
    await fs.symlink(path.join(base, "secret.png"), path.join(base, "repo/docs/img/link.png"));
    return await run(path.join(base, "repo"));
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
};

test("only the header keys a deck shows travel with it", () => {
  const markdown = buildDeckMarkdown({ frontmatter: { title: "T", continuity_id: '"X"', version: "1.0.0", transition: "fade", owner: "private@example.test", private_note: "hidden" }, body: "# A" });
  assert.equal(markdown, '---\ncontinuity_id: "X"\nversion: 1.0.0\ntransition: fade\n---\n\n# A');
  assert.equal(buildDeckMarkdown({ frontmatter: { title: "T" }, body: "# A" }), "# A");
});

test("pictures load from below the repository root only, with links followed", async () => {
  await withRepo(async (root) => {
    const markdown = "![a](img/a%20b.png) ![b](img/link.png) ![c](../../secret.png) ![d](/etc/hosts) ![e](https://example.test/x.png) ![f](img/none.png) ![g](img)";
    const assets = await loadDeckAssets({ markdown, documentPath: path.join(root, "docs/deck.md"), rootPath: root, runtime });
    assert.deepEqual(Object.keys(assets), ["img/a%20b.png"]);
    const small = await loadDeckAssets({ markdown, documentPath: path.join(root, "docs/deck.md"), rootPath: root, runtime, readLimitBytes: 10 });
    assert.deepEqual(small, {});
  });
});

test("a repository document becomes a stamped deck with its picture and private notes", async () => {
  await withRepo(async (root) => {
    await fs.writeFile(path.join(root, "docs/deck.md"), "---\ntitle: Board pack\ncontinuity_id: SAMPLE\nversion: 0.3.0\nowner: hidden\n---\n# Cover\n\n![Site plan](img/a%20b.png)\n\n<!--\nquiet\n-->\n\n---\n\n## Missing\n\n![Team](img/none.png)\n");
    const artifact = await readExportArtifact("docs/deck.md", { repoRoot: root });
    const deck = await buildDeckFile({ artifact, title: artifact.title, provider: "microsoft" });
    const parts = Object.fromEntries(Object.entries(unzipSync(deck.bytes)).map(([name, bytes]) => [name, strFromU8(bytes)]));
    assert.equal(deck.slideCount, 2);
    assert.match(parts["ppt/slides/slide1.xml"], /SAMPLE@0\.3\.0/);
    assert.match(parts["ppt/slides/slide1.xml"], /descr="Site plan"/);
    assert.ok(!parts["ppt/slides/slide1.xml"].includes("quiet"));
    assert.ok(parts["ppt/notesSlides/notesSlide1.xml"].includes("quiet"));
    assert.ok(!Object.values(parts).some((part) => part.includes("hidden")));
    assert.deepEqual(deck.findings, ['Slide 2: The file for "img/none.png" was not supplied, so the slide shows its description instead.']);
  });
});

test("findings are bounded and part of the publish result", () => {
  const many = describeFindings(Array.from({ length: 60 }, (_, index) => ({ slideIndex: index, message: "x".repeat(400) })));
  assert.equal(many.length, 50);
  assert.equal(many.at(-1), "11 more findings are not listed.");
  assert.ok(many.every((line) => line.length <= 300));
  const result = { schema: EXPORT_PUBLISH_CONTRACT_VERSION, artifact_id: "a.md", kind: "slides", provider: "google", doc_id: "1", url: "https://example.test/1", url_or_file_id: "1", fallback_used: false, source_sha256: "a".repeat(64) };
  assert.deepEqual(validateExportPublishResult({ ...result, findings: many }).findings, many);
  assert.ok(!("findings" in validateExportPublishResult(result)));
  assert.throws(() => validateExportPublishResult({ ...result, findings: [] }), /findings must hold/);
});
