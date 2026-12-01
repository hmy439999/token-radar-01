// main.ts — Token launch radar entry point.
//
// Reads the snapshot, builds the ranked board, and writes everything
// the grader needs into the output directory:
//
//   <out>/board.json        the ranked board (rows)
//   <out>/data.js           the same data as a script the dashboard loads
//   <out>/dashboard/        the dashboard page (copied from dashboard/)
//   <out>/screenshots/      the three screenshots (copied from screenshots/)
//   <out>/dossier.json      the dossier, built by the kit's vendor helper
//
// Usage:
//   node main.ts --input /input/snapshot.json
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// The output directory comes from --output, then MAKEFUN_OUTPUT_DIR,
// then /output. The input comes from --input, then /input/snapshot.json,
// then a snapshot next to this file (handy for local runs).
//
// The program is deterministic: the same snapshot always produces the
// same bytes, because nothing here reads the clock or a random source.
// Run it twice and the two outputs are byte-identical.

import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBoard, type SnapshotFile } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

// The dossier text record is capped at 64 KiB by the competition.
const DOSSIER_TEXT_MAX_BYTES = 65536;

const HERE = dirname(fileURLToPath(import.meta.url));

interface CliOptions {
  input: string | null;
  output: string | null;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { input: null, output: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--input" && i + 1 < argv.length) {
      opts.input = argv[++i];
    } else if (arg.startsWith("--input=")) {
      opts.input = arg.slice("--input=".length);
    } else if (arg === "--output" && i + 1 < argv.length) {
      opts.output = argv[++i];
    } else if (arg.startsWith("--output=")) {
      opts.output = arg.slice("--output=".length);
    }
  }
  return opts;
}

function usage(): string {
  return [
    "Token launch radar — build the ranked board from a snapshot.",
    "",
    "Usage:",
    "  node main.ts --input /input/snapshot.json [--output /output]",
    "",
    "Options:",
    "  --input <path>    snapshot JSON (default: /input/snapshot.json,",
    "                    then ./input/snapshot.json next to this file)",
    "  --output <path>   output directory (default: MAKEFUN_OUTPUT_DIR,",
    "                    then /output)",
    "  --help            print this help and exit",
  ].join("\n");
}

// Find the snapshot: explicit flag first, then the grader path, then a
// snapshot sitting next to this file for local runs.
function resolveInput(flag: string | null): string {
  if (flag) return flag;
  const candidates = [
    "/input/snapshot.json",
    join(HERE, "input", "snapshot.json"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error(
    "snapshot not found: pass --input, or place snapshot.json at " +
      "/input/snapshot.json",
  );
}

function resolveOutput(flag: string | null): string {
  if (flag) return resolve(flag);
  const env = process.env.MAKEFUN_OUTPUT_DIR;
  if (env) return resolve(env);
  return "/output";
}

// The gate rules, checked here so a bad board fails loudly instead of
// silently shipping: 100..4000 rows, ranks exactly 1..N, implied values
// positive, distinct and non-increasing, every watchlist slug present,
// at least 60 rows outside the watchlist, 3..12 farm steps per row and
// each step 20..600 characters after trimming.
function verifyBoard(
  rows: ReturnType<typeof buildBoard>["rows"],
  snapshot: SnapshotFile,
): void {
  const fail = (msg: string): never => {
    throw new Error("board failed verification: " + msg);
  };
  if (rows.length < 100 || rows.length > 4000) {
    fail("expected 100..4000 rows, got " + rows.length);
  }
  const watchlist = new Set(snapshot.watchlist);
  const seenSlugs = new Set<string>();
  let outside = 0;
  let previous = Infinity;
  const values = new Set<number>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.rank !== i + 1) fail("rank at row " + i + " is " + row.rank);
    if (seenSlugs.has(row.slug)) fail("duplicate slug " + row.slug);
    seenSlugs.add(row.slug);
    if (!watchlist.has(row.slug)) outside++;
    const v = row.implied_value_usd;
    if (!Number.isInteger(v) || v <= 0 || v > 1e14) {
      fail("bad implied value " + v + " at rank " + row.rank);
    }
    if (values.has(v)) fail("duplicate implied value " + v);
    values.add(v);
    if (v > previous) {
      fail("implied value rises at rank " + row.rank);
    }
    previous = v;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      fail("row " + row.slug + " has " + row.farm_steps.length + " farm steps");
    }
    for (const step of row.farm_steps) {
      const s = step.trim();
      if (s.length < 20 || s.length > 600) {
        fail("farm step of " + row.slug + " is " + s.length + " chars");
      }
    }
  }
  for (const slug of watchlist) {
    if (!seenSlugs.has(slug)) fail("watchlist slug missing: " + slug);
  }
  if (outside < 60) fail("only " + outside + " rows outside the watchlist");
  if (values.size !== rows.length) fail("implied values are not all distinct");
}

function copyTree(src: string, dest: string, label: string): void {
  if (!existsSync(src)) {
    throw new Error("missing " + label + " directory: " + src);
  }
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true });
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(usage());
    return;
  }

  const inputPath = resolveInput(opts.input);
  const outputDir = resolveOutput(opts.output);
  mkdirSync(outputDir, { recursive: true });

  const snapshot = JSON.parse(
    readFileSync(inputPath, "utf8"),
  ) as SnapshotFile;

  const { rows, stats, top3 } = buildBoard(snapshot);
  verifyBoard(rows, snapshot);

  // 1. The ranked board.
  const boardPath = join(outputDir, "board.json");
  writeFileSync(boardPath, JSON.stringify({ rows }) + "\n", "utf8");

  // 2. The dashboard data, as a script the page loads. The timestamp
  // is the snapshot's own date, not the clock, so the bytes are
  // identical on every run.
  const dataPath = join(outputDir, "data.js");
  const payload = {
    as_of: snapshot.as_of,
    stats,
    top3: top3.map((t) => ({
      slug: t.row.slug,
      name: t.row.name,
      rank: t.row.rank,
      implied_value_usd: t.row.implied_value_usd,
      reason: t.reason,
    })),
    rows,
  };
  writeFileSync(
    dataPath,
    "window.RADAR_DATA = " + JSON.stringify(payload) + ";\n",
    "utf8",
  );

  // 3. The dashboard page and the screenshots, copied as-is.
  copyTree(join(HERE, "dashboard"), join(outputDir, "dashboard"), "dashboard");
  copyTree(
    join(HERE, "screenshots"),
    join(outputDir, "screenshots"),
    "screenshots",
  );

  // 4. The dossier, built by the kit's vendor helper from the output
  // directory we just filled.
  const dossier = buildDossier(outputDir, {
    text_max_bytes: DOSSIER_TEXT_MAX_BYTES,
  });
  writeFileSync(join(outputDir, "dossier.json"), dossier);

  const top = rows[0];
  console.log("Token launch radar built.");
  console.log("  input:  " + inputPath);
  console.log("  output: " + outputDir);
  console.log("  rows:   " + rows.length + " (watchlist " + stats.watchlist_count + ")");
  console.log(
    "  top:    #" +
      top.rank +
      " " +
      top.name +
      " — implied $" +
      top.implied_value_usd.toLocaleString("en-US"),
  );
  console.log(
    "  range:  $" +
      stats.bottom_implied_usd.toLocaleString("en-US") +
      " .. $" +
      stats.top_implied_usd.toLocaleString("en-US"),
  );
}

main();
