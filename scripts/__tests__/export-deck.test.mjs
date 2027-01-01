import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { strFromU8, unzipSync } from "fflate";

import { parseExportDeckArgs, runExportDeck } from "../export-deck.mjs";

const inFolder = async (run) => {
  const cwd = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "export-deck-")));
  const lines = [];
  try {
    return await run(cwd, (...argv) => runExportDeck(argv, { cwd, io: { log: (line) => lines.push(line) } }), lines);
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
};

test("a deck is written locally with previews, and existing files are kept", async () => {
  await inFolder(async (cwd, run, lines) => {
    await fs.writeFile(path.join(cwd, "deck.md"), "# {{Company}}\n\nHello\n\n---\n\n## Two\n\n![Team](none.png)\n");
    const result = await run("--source", "deck.md", "--out", "out/deck.pptx", "--preview", "out/preview");
    assert.equal(result.slideCount, 2);
    assert.deepEqual(result.findings, ['Slide 2: The file for "none.png" was not supplied, so the slide shows its description instead.']);
    assert.deepEqual((await fs.readdir(path.join(cwd, "out/preview"))).sort(), ["slide-001.svg", "slide-002.svg"]);
    assert.match(lines[0], /^Wrote .*deck\.pptx \(2 slides\)\.$/);
    await assert.rejects(run("--source", "deck.md", "--out", "out/deck.pptx"), /already exists/);
    await run("--source", "deck.md", "--out", "out/deck.pptx", "--force");
    await fs.writeFile(path.join(cwd, "fill.json"), JSON.stringify({ values: { Company: "Northwind", Extra: "x" } }));
    const filled = await run("--template", "out/deck.pptx", "--fill", "fill.json", "--out", "filled.pptx");
    assert.deepEqual(filled.findings, ['The value "Extra" matches nothing in the template.']);
    assert.match(strFromU8(unzipSync(new Uint8Array(await fs.readFile(path.join(cwd, "filled.pptx"))))["ppt/slides/slide1.xml"]), /Northwind/);
  });
});

test("a PowerPoint file is read, checked and cut down", async () => {
  await inFolder(async (cwd, run, lines) => {
    await fs.writeFile(path.join(cwd, "deck.md"), "# One\n\nHello\n\n---\n\n# Two\n\n---\n\n# Three\n");
    await run("--source", "deck.md", "--out", "deck.pptx");
    const read = await run("--source", "deck.pptx", "--out", "back.md", "--preview", "shots");
    assert.deepEqual([read.slideCount, read.findings], [3, []]);
    assert.match(await fs.readFile(path.join(cwd, "back.md"), "utf8"), /# One\n\nHello\n\n---\n\n# Two/);
    assert.equal((await fs.readdir(path.join(cwd, "shots"))).length, 3);
    assert.equal((await run("--source", "deck.pptx", "--out", "cut.pptx", "--slides", "3,1")).slideCount, 2);
    await run("--source", "cut.pptx", "--out", "cut.md");
    assert.deepEqual((await fs.readFile(path.join(cwd, "cut.md"), "utf8")).match(/^# .*/gm), ["# Three", "# One"]);
    assert.deepEqual(await run("--source", "cut.pptx", "--check"), { out: null, slideCount: 2, findings: [] });
    assert.equal(lines.at(-1), "No problems found in 2 slides.");
    await assert.rejects(run("--source", "deck.pptx", "--out", "x.pptx", "--slides", "9"), /the file has 3 slides/);
    await assert.rejects(run("--source", "deck.pptx", "--out", "x.pptx", "--slides", "1,1"), /names a slide twice/);
  });
});

test("unclear requests are refused", () => {
  for (const [argv, reason] of [
    [["--source", "a.pptx", "--out", "b.pptx"], /add --slides/], [["--source", "a.md", "--check"], /need a \.pptx source/], [["--source", "a.pptx", "--check", "--out", "b.md"], /writes nothing/],
    [["--source", "a.md"], /--out must name/], [["--out", "a.pptx"], /either --source or --template/], [["--source", "a.md", "--template", "b.pptx", "--out", "a.pptx"], /either --source or --template/],
    [["--template", "b.pptx", "--out", "a.pptx"], /requires --fill/], [["--source", "--out"], /requires a value/], [["--nope"], /Unsupported argument/], [["--out", "a.pptx", "--out", "b.pptx"], /given twice/],
  ]) assert.throws(() => parseExportDeckArgs(argv), reason);
});
