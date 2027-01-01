#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { loadDeckAssets } from "../mcp/export-deck.js";

export const EXPORT_DOCUMENT_USAGE = `Usage:
  npm run export:document -- --source <report.md> --out <report.docx> [--template <brand.docx|.dotx>] [--final] [--force]
  npm run export:document -- --source <report.docx> --out <report.md> [--final] [--force]
  npm run export:document -- --source <letter.docx> --out <letter.docx> [--fill <values.json>] [--accept | --reject] [--force]

Writes a Word file, or reads one as Markdown, on this computer. No account and no network access is used.

Options:
  --template   Take the styles, page, headers and footers from this file.
  --final      Leave out comments and tracked changes, and write the text as if every change were accepted.
  --fill       JSON object with a value for each {{name}} or mail-merge field.
  --accept     Accept every tracked change. --reject turns them all down.
  --force      Replace files that already exist.`;

const WORD = /\.(?:docx|dotx)$/i, MARKDOWN = /\.(?:md|markdown)$/i;

export function parseExportDocumentArgs(argv) {
  const text = { type: "string" }, flag = { type: "boolean" };
  const { values } = parseArgs({ args: argv, options: { source: text, out: text, template: text, fill: text, final: flag, accept: flag, reject: flag, force: flag, help: flag } });
  if (values.help) return values;
  if (!values.source || !(WORD.test(values.source) || MARKDOWN.test(values.source))) throw new Error("--source must name a .md or .docx file.");
  const toWord = /\.docx$/i.test(values.out ?? ""), fromWord = WORD.test(values.source);
  if (!toWord && !(fromWord && MARKDOWN.test(values.out ?? ""))) throw new Error(fromWord ? "--out must name a .docx or .md file." : "--out must name a .docx file.");
  if (values.template && (fromWord || !WORD.test(values.template))) throw new Error("--template takes a .docx or .dotx file and works only with a Markdown source.");
  if (values.accept && values.reject) throw new Error("Give either --accept or --reject.");
  if ((values.fill || values.accept || values.reject) && !(fromWord && toWord)) throw new Error("--fill, --accept and --reject need a .docx source and a .docx output.");
  if (fromWord && toWord && (values.final || !(values.fill || values.accept || values.reject))) throw new Error("Editing a .docx needs --fill, --accept or --reject.");
  return values;
}

const readBytes = async (file) => new Uint8Array(await fs.readFile(file));

const fromMarkdown = async (options, source, runtime, cwd) => {
  const markdown = await fs.readFile(source, "utf8"), relative = path.relative(cwd, source);
  const inside = !relative.startsWith("..") && !path.isAbsolute(relative);
  const assets = await loadDeckAssets({ markdown, documentPath: source, rootPath: inside ? cwd : path.dirname(source), runtime });
  const built = runtime.buildDocumentFromMarkdown({ markdown, assets, review: !options.final, ...(options.template ? { template: await readBytes(path.resolve(cwd, options.template)) } : {}) });
  return { files: [["", built.bytes]], notes: built.findings };
};
const toMarkdown = async (options, source, runtime, out) => {
  const read = runtime.readDocumentAsMarkdown(await readBytes(source), { assetFolder: `${path.basename(out).replace(MARKDOWN, "")}-media`, view: options.final ? "final" : "all" });
  return { files: [["", read.markdown], ...Object.entries(read.assets)], notes: read.dropped.length > 0 ? [`Markdown cannot hold ${read.dropped.join(", ")}. The Word file still has them.`] : [] };
};
const editWord = async (options, source, runtime, cwd) => {
  const doc = runtime.openDocument(await readBytes(source)), notes = [];
  if (options.fill) {
    const { missing } = runtime.fillDocument(doc, JSON.parse(await fs.readFile(path.resolve(cwd, options.fill), "utf8")));
    notes.push(...missing.map((name) => `{{${name}}} has no value.`));
  }
  if (options.accept || options.reject) runtime.settleChanges(doc, options.accept ? "accept" : "reject");
  return { files: [["", runtime.saveDocument(doc)]], notes: [...notes, ...runtime.checkDocument(doc).map(({ part, message }) => `${part}: ${message}`)] };
};

export async function runExportDocument(argv, { cwd = process.cwd(), io = console, runtime: supplied } = {}) {
  const options = parseExportDocumentArgs(argv);
  if (options.help) {
    io.log(EXPORT_DOCUMENT_USAGE);
    return null;
  }
  const runtime = supplied ?? await import("../grph-shared/dist/document/index.js");
  const source = path.resolve(cwd, options.source), out = path.resolve(cwd, options.out);
  const { files, notes } = !WORD.test(source) ? await fromMarkdown(options, source, runtime, cwd)
    : MARKDOWN.test(out) ? await toMarkdown(options, source, runtime, out) : await editWord(options, source, runtime, cwd);
  for (const [name, data] of files) {
    const file = name ? path.join(path.dirname(out), name) : out;
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
      await fs.writeFile(file, data, { flag: options.force ? "w" : "wx" });
    } catch (error) {
      if (error.code === "EEXIST") throw new Error(`${file} already exists. Use --force to replace it.`);
      throw error;
    }
  }
  io.log(`Wrote ${out}${files.length > 1 ? ` and ${files.length - 1} picture${files.length === 2 ? "" : "s"}` : ""}.`);
  for (const note of notes) io.log(`Check: ${note}`);
  return { out, findings: notes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runExportDocument(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
