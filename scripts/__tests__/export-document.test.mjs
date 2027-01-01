import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { parseExportDocumentArgs, runExportDocument } from "../export-document.mjs";

test("Markdown becomes Word and comes back, and existing files are kept", async () => {
  const cwd = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "export-document-"))), lines = [];
  const run = (...argv) => runExportDocument(argv, { cwd, io: { log: (line) => lines.push(line) } });
  try {
    await fs.writeFile(path.join(cwd, "report.md"), "# Report for {{Client}}\n\nDue <del>May</del><ins>June</ins>.\n\n![Team](none.png)\n");
    const result = await run("--source", "report.md", "--out", "out/report.docx");
    assert.deepEqual(result.findings, ['The picture "none.png" was left out: the file was not available, or it is not a PNG, JPEG or GIF.']);
    await assert.rejects(run("--source", "report.md", "--out", "out/report.docx"), /already exists/);
    await fs.writeFile(path.join(cwd, "fill.json"), JSON.stringify({ Client: "Northwind" }));
    assert.deepEqual((await run("--source", "out/report.docx", "--out", "final.docx", "--fill", "fill.json", "--accept")).findings, []);
    await run("--source", "final.docx", "--out", "back.md");
    assert.match(await fs.readFile(path.join(cwd, "back.md"), "utf8"), /# Report for Northwind\n\nDue June\./);
    await run("--source", "report.md", "--out", "branded.docx", "--template", "out/report.docx", "--final");
    await run("--source", "branded.docx", "--out", "branded.md");
    assert.match(await fs.readFile(path.join(cwd, "branded.md"), "utf8"), /Due June\./);
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
});

test("unclear requests are refused", () => {
  for (const [argv, reason] of [
    [["--out", "a.docx"], /--source must name/], [["--source", "a.md", "--out", "b.md"], /--out must name a \.docx/], [["--source", "a.docx", "--out", "b.docx"], /needs --fill/],
    [["--source", "a.docx", "--out", "b.docx", "--accept", "--reject"], /either --accept or --reject/], [["--source", "a.docx", "--out", "b.md", "--template", "c.docx"], /only with a Markdown source/], [["--source", "a.md", "--out", "b.docx", "--nope"], /nope/],
  ]) assert.throws(() => parseExportDocumentArgs(argv), reason);
});
