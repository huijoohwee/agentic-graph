#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describeFindings, loadDeckAssets } from "../mcp/export-deck.js";

export const EXPORT_DECK_USAGE = `Usage:
  npm run export:deck -- --source <deck.md> --out <deck.pptx> [--comments] [--preview <folder>] [--force]
  npm run export:deck -- --source <deck.pptx> --out <deck.md> [--preview <folder>] [--force]
  npm run export:deck -- --source <deck.pptx> --out <new.pptx> --slides <3,1,5-7> [--force]
  npm run export:deck -- --source <deck.pptx> --check
  npm run export:deck -- --template <file.pptx|.potx> --fill <values.json> --out <deck.pptx> [--force]

Writes a PowerPoint file, or reads one as Markdown, on this computer. No account and no network access is used.

Options:
  --comments   Include open review comments. They are left out by default.
  --preview    Also write one SVG per slide to this folder.
  --slides     Keep only these slides of a PowerPoint file, in this order. Nothing else in the file changes.
  --check      List what would make PowerPoint offer to repair the file, and write nothing.
  --force      Replace files that already exist.

Fill file:
  { "values":   { "Company": "Northwind" },
    "shapes":   [{ "slide": 2, "shape": "Title 1", "text": "First line\\nSecond line" }],
    "pictures": [{ "slide": 3, "shape": "Picture 4", "file": "./team.png", "alt": "The team" }] }`;

const VALUE_OPTIONS = ["source", "out", "preview", "template", "fill", "slides"];
const FLAG_OPTIONS = ["comments", "check", "force", "help"];
const POWERPOINT = /\.(?:pptx|potx)$/i;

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
  if (Boolean(options.source) === Boolean(options.template)) throw new Error("Use either --source or --template.");
  const opened = POWERPOINT.test(options.source ?? ""), { check, slides } = options, out = options.out ?? "";
  if (options.template && !options.fill) throw new Error("--template requires --fill.");
  if (options.source && options.fill) throw new Error("--fill works only with --template.");
  if (options.template && (options.comments || options.preview)) throw new Error("--comments and --preview work only with --source.");
  if ((check || slides) && !opened) throw new Error("--check and --slides need a .pptx source.");
  if (opened && options.comments) throw new Error("--comments works only with a Markdown source.");
  if (check) {
    if (out || slides || options.preview) throw new Error("--check writes nothing, so use it alone with --source.");
    return options;
  }
  if (opened && !slides ? !/\.(?:md|markdown)$/i.test(out) : !/\.pptx$/i.test(out)) throw new Error(opened && !slides ? "--out must name a .md file, or add --slides to write a .pptx file." : "--out must name a .pptx file.");
  if (slides && options.preview) throw new Error("--preview does not work with --slides.");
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
    ? deck.slides.map((_, index) => [path.resolve(cwd, options.preview, `slide-${String(index + 1).padStart(3, "0")}.svg`), runtime.renderSlideDeckSvg(deck.deck, index, { assets: deck.assets })])
    : [];
  return { bytes: deck.bytes, slideCount: deck.slides.length, notes: describeFindings(deck.findings), previews };
};

/** `3,1,5-7` as slide numbers in that order. */
export const readSlideList = (text, count) => {
  const slides = text.split(",").flatMap((part) => {
    const [, from, to = from] = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part) ?? [];
    if (!from || Number(from) < 1 || Number(to) < Number(from) || Number(to) > count) throw new Error(`--slides cannot use "${part.trim()}"; the file has ${count} slides.`);
    return Array.from({ length: Number(to) - Number(from) + 1 }, (_, index) => Number(from) + index);
  });
  if (new Set(slides).size < slides.length) throw new Error("--slides names a slide twice.");
  return slides;
};

const problemsOf = (runtime, file) => runtime.checkPresentation(file).map(({ part, message }) => `${part}: ${message}`);
const fromPowerPoint = async (options, runtime, cwd) => {
  const file = runtime.openPresentation(new Uint8Array(await fs.readFile(path.resolve(cwd, options.source)))), count = runtime.slideParts(file).length;
  if (options.check) return { slideCount: count, notes: problemsOf(runtime, file), previews: [] };
  if (options.slides) {
    const keep = readSlideList(options.slides, count), gone = Array.from({ length: count }, (_, index) => index + 1).filter((slide) => !keep.includes(slide));
    runtime.reorderSlides(file, [...keep, ...gone]);
    if (gone.length > 0) runtime.removeSlides(file, gone.map((_, index) => keep.length + index + 1));
    return { bytes: runtime.savePresentation(file), slideCount: keep.length, notes: problemsOf(runtime, file), previews: [] };
  }
  const out = path.resolve(cwd, options.out), folder = `${path.basename(out).replace(/\.\w+$/, "")}-media`;
  const read = runtime.readPresentationAsMarkdown(file, { assetFolder: folder });
  const { deck, assets } = options.preview ? runtime.readPresentation(file) : { deck: { slides: [] } };
  return {
    bytes: read.markdown, slideCount: read.slideCount, notes: read.dropped.length > 0 ? [`Markdown cannot hold ${read.dropped.join(", ")}. The PowerPoint file still has them.`] : [],
    previews: [...Object.entries(read.assets).map(([name, data]) => [path.join(path.dirname(out), name), data]),
      ...deck.slides.map((_, index) => [path.resolve(cwd, options.preview, `slide-${String(index + 1).padStart(3, "0")}.svg`), runtime.renderSlideDeckSvg(deck, index, { assets })])],
  };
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
  const read = options.template ? fromTemplate : POWERPOINT.test(options.source) ? fromPowerPoint : fromSource;
  const result = await read(options, runtime, cwd);
  if (options.check) {
    io.log(result.notes.length > 0 ? `Found ${result.notes.length} problem${result.notes.length === 1 ? "" : "s"} in ${result.slideCount} slides.` : `No problems found in ${result.slideCount} slide${result.slideCount === 1 ? "" : "s"}.`);
    for (const note of result.notes) io.log(`Check: ${note}`);
    return { out: null, slideCount: result.slideCount, findings: result.notes };
  }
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
