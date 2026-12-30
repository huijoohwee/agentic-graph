#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describeFindings, loadDeckAssets } from "../mcp/export-deck.js";

export const EXPORT_DECK_USAGE = `Usage:
  npm run export:deck -- --source <deck.md> --out <deck.pptx> [--comments] [--preview <folder>] [--force]
  npm run export:deck -- --template <file.pptx|.potx> --fill <values.json> --out <deck.pptx> [--force]

Writes a PowerPoint file on this computer. No account and no network access is used.

Options:
  --comments   Include open review comments. They are left out by default.
  --preview    Also write one SVG per slide to this folder.
  --force      Replace files that already exist.

Fill file:
  { "values":   { "Company": "Northwind" },
    "shapes":   [{ "slide": 2, "shape": "Title 1", "text": "First line\\nSecond line" }],
    "pictures": [{ "slide": 3, "shape": "Picture 4", "file": "./team.png", "alt": "The team" }] }`;

const VALUE_OPTIONS = ["source", "out", "preview", "template", "fill"];
const FLAG_OPTIONS = ["comments", "force", "help"];

export function parseExportDeckArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index].replace(/^--/, "");
    if (!argv[index].startsWith("--") || ![...VALUE_OPTIONS, ...FLAG_OPTIONS].includes(name)) throw new Error(`Unsupported argument: ${argv[index]}.`);
    if (Object.hasOwn(options, name)) throw new Error(`--${name} is given twice.`);
    if (FLAG_OPTIONS.includes(name)) options[name] = true;
    else {
      const value = argv[index += 1];
      if (!value || value.startsWith("--")) throw new Error(`--${name} requires a value.`);
      options[name] = value;
    }
  }
  if (options.help) return options;
  if (!options.out || !/\.pptx$/i.test(options.out)) throw new Error("--out must name a .pptx file.");
  if (Boolean(options.source) === Boolean(options.template)) throw new Error("Give either --source or --template.");
  if (options.template && !options.fill) throw new Error("--template requires --fill.");
  if (options.source && options.fill) throw new Error("--fill works only with --template.");
  if (options.template && (options.comments || options.preview)) throw new Error("--comments and --preview work only with --source.");
  return options;
}

const readJson = async (file) => {
  const text = await fs.readFile(file, "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`);
  }
};

const fromSource = async (options, runtime, cwd) => {
  const source = path.resolve(cwd, options.source);
  const markdown = await fs.readFile(source, "utf8");
  // Pictures may sit anywhere below the working folder that holds the deck, otherwise only beside the deck.
  const inside = !path.relative(cwd, source).startsWith("..") && !path.isAbsolute(path.relative(cwd, source));
  const assets = await loadDeckAssets({ markdown, documentPath: source, rootPath: inside ? cwd : path.dirname(source), runtime });
  const deck = runtime.buildPresentationArtifactFromMarkdown({ markdown, assets, includeComments: Boolean(options.comments) });
  const previews = options.preview
    ? deck.slides.map((_, index) => [path.resolve(cwd, options.preview, `slide-${String(index + 1).padStart(3, "0")}.svg`), runtime.renderSlideDeckSvg(deck.deck, index)])
    : [];
  return { bytes: deck.bytes, slideCount: deck.slides.length, notes: describeFindings(deck.findings), previews };
};

const fromTemplate = async (options, runtime, cwd) => {
  const fill = await readJson(path.resolve(cwd, options.fill));
  const base = path.dirname(path.resolve(cwd, options.fill));
  const pictures = await Promise.all((fill.pictures ?? []).map(async ({ file, ...picture }) => ({ ...picture, bytes: new Uint8Array(await fs.readFile(path.resolve(base, file))) })));
  const filled = runtime.fillPresentationTemplate({
    template: new Uint8Array(await fs.readFile(path.resolve(cwd, options.template))), values: fill.values, shapes: fill.shapes, pictures,
  });
  const notes = [
    ...filled.unfilled.map((mark) => `Slide ${mark.slide}: {{${mark.name}}} has no value.`),
    ...Object.entries(filled.placed).filter(([, count]) => count === 0).map(([name]) => `The value "${name}" matches nothing in the template.`),
  ];
  return { bytes: filled.bytes, slideCount: filled.slideCount, notes, previews: [] };
};

export async function runExportDeck(argv, { cwd = process.cwd(), io = console, runtime: supplied } = {}) {
  const options = parseExportDeckArgs(argv);
  if (options.help) {
    io.log(EXPORT_DECK_USAGE);
    return null;
  }
  const runtime = supplied ?? await import("../grph-shared/dist/presentation/index.js");
  const result = options.source ? await fromSource(options, runtime, cwd) : await fromTemplate(options, runtime, cwd);
  const out = path.resolve(cwd, options.out);
  for (const [file, data] of [[out, result.bytes], ...result.previews]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
      await fs.writeFile(file, data, { flag: options.force ? "w" : "wx" });
    } catch (error) {
      if (error.code === "EEXIST") throw new Error(`${file} already exists. Use --force to replace it.`);
      throw error;
    }
  }
  io.log(`Wrote ${out} (${result.slideCount} slide${result.slideCount === 1 ? "" : "s"}).`);
  for (const note of result.notes) io.log(`Check: ${note}`);
  return { out, slideCount: result.slideCount, findings: result.notes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runExportDeck(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
