// Step 0 PoC — reads a wedding-hall seating sketch with Gemini and scores the result against the iPlan ground truth.
// Standalone: own package.json, not part of the app build. The key is read from tools/hall-sketch-poc/.env.local
// (preferred) or <repo>/.env.local — both gitignored — and never printed.
// Output (JSON + an HTML overlay report) goes to <repo>/tmp/hall-sketch-poc/, which is gitignored.
//
//   npm run models                                  list the models this key can call
//   npm run poc -- --model <id>                     run on the iPlan screenshot (scored against ground truth)
//   npm run poc -- --model <id> --image <file>      run on another PNG/JPEG (no ground truth → checks only)
//   options: --thinking HIGH|MEDIUM|LOW|MINIMAL (default MEDIUM — the Step 0b decision), --media-resolution LOW|MEDIUM|HIGH, --self-test (offline, no API call)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, MediaResolution, ThinkingLevel, Type } from "@google/genai";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const ENV_FILES = [path.join(HERE, ".env.local"), path.join(ROOT, ".env.local")];
const DEFAULT_IMAGE = path.join(ROOT, "docs", "mockups", "assets", "iplan-hall-sketch.png");
const OUT_ROOT = path.join(ROOT, "tmp", "hall-sketch-poc");

/* ------------------------------------------------------------------ */
/* Ground truth: table centers in pixels of the 813×768 iPlan screenshot (hand-measured, ±5px).        */
/* ------------------------------------------------------------------ */
const TRUTH_IMAGE = { name: "iplan-hall-sketch.png", width: 813, height: 768 };
const TRUTH_TABLES = [
  [19, 178, 225, "square", "wood"], [18, 242, 225, "round", "wood"], [32, 312, 225, "square", "linen"],
  [17, 178, 290, "round", "wood"], [15, 242, 290, "square", "wood"], [38, 312, 290, "square", "linen"],
  [14, 178, 350, "square", "wood"], [16, 242, 350, "square", "linen"], [35, 315, 387, "knight", "wood", 90],
  [9, 178, 418, "square", "linen"], [10, 242, 418, "square", "linen"],
  [39, 178, 483, "square", "linen"], [7, 262, 483, "rect", "wood"],
  [40, 178, 545, "square", "linen"], [8, 262, 545, "rect", "wood"],
  [23, 510, 225, "round", "wood"], [26, 575, 225, "square", "wood"],
  [37, 510, 290, "square", "linen"], [27, 575, 290, "round", "wood"],
  [36, 510, 387, "knight", "wood", 90], [25, 575, 350, "square", "wood"], [12, 575, 418, "square", "linen"],
  [6, 560, 483, "rect", "wood"], [5, 560, 545, "rect", "wood"],
  [20, 640, 225, "square", "linen"], [28, 705, 225, "square", "linen"],
  [24, 640, 290, "square", "wood"], [30, 705, 290, "square", "linen"],
  [22, 640, 350, "square", "linen"], [21, 705, 350, "square", "linen"],
  [11, 640, 418, "square", "linen"], [13, 705, 418, "square", "linen"],
  [29, 640, 483, "square", "linen"], [34, 705, 483, "square", "linen"],
  [33, 640, 545, "square", "linen"], [31, 705, 545, "square", "linen"],
].map(([n, x, y, shape, finish, rotation = 0]) => ({ label: String(n), x, y, shape, finish, rotation, seats: shape === "knight" ? 24 : 12 }));
// Approximate tabletop sizes in the screenshot, used only by --self-test to fabricate a perfect answer.
const TRUTH_SIZE = { square: [32, 32], round: [36, 36], rect: [50, 22], knight: [20, 86] };
const TRUTH_ELEMENTS = ["bar", "stairs|entrance", "deck"];

const TARGETS = { labels: 34, shapeAndSeats: 0.95, positionTolerancePx: 16 }; // 16px = half a standard table

/* ------------------------------------------------------------------ */
/* Prompt + response schema (doc appendices A and B). Boxes: box_2d = [ymin, xmin, ymax, xmax], 0–1000. */
/* ------------------------------------------------------------------ */
const PROMPT = `You are analyzing a top-down floor plan ("סקיצת אולם") of a wedding hall. The image may be a screenshot from a seating app, a PDF export, or a phone photo of a printed plan.
Extract every guest table and the main hall elements. Return JSON that matches the provided schema exactly.

Rules:
- Coordinates: every box is box_2d = [ymin, xmin, ymax, xmax], normalized to 0-1000 relative to the full image (y top to bottom, x left to right). For a table, the box covers the tabletop only, without the chairs.
- Label: each table shows its number (e.g. "18"). Copy it exactly.
- Seats: if an occupancy label like "0/12" is visible, set seats to N and seatsSource to "text". Otherwise set seats to 24 for a knight table and 12 for any other shape, and seatsSource to "shape_default".
- Chair counting: whenever chairs are drawn, count them and put the total in chairsCounted. For square, rect and knight tables count side by side — top + bottom + left + right — and add the four sides. For round tables count clockwise starting at 12 o'clock. If the count is odd or unusual for the shape (anything other than 12, or 24 for a knight table), set confidence to "medium". chairsCounted is a cross-check only; do not change seats because of it.
- Shapes: round = circular table; square = square table; rect = rectangular table about twice as long as it is wide; knight = long banquet table, usually 20+ seats.
- Finish: wood for brown or wooden tabletops, linen for white tabletops.
- Rotation: 0 when the long side is horizontal, 90 when it is vertical.
- Elements: bar, stage, dance floor, DJ booth, buffet or food stations, chuppah, entrance, stairs, raised deck. Include any visible text label as-is (may be Hebrew); empty string if none.
- Never invent tables. If a number is unreadable, give your best reading, set confidence to "low", and explain in notes.
- Ignore everything outside the hall drawing: app toolbars, a strip of table chips above the plan, legends.`;

const BOX = (description) => ({ type: Type.ARRAY, items: { type: Type.INTEGER }, minItems: 4, maxItems: 4, description });
const SCHEMA = {
  type: Type.OBJECT,
  required: ["hall", "tables", "elements", "notes"],
  propertyOrdering: ["hall", "tables", "elements", "notes"],
  properties: {
    hall: { type: Type.OBJECT, required: ["box_2d"], properties: { box_2d: BOX("Inner walls of the hall: [ymin, xmin, ymax, xmax], normalized 0-1000") } },
    tables: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ["label", "shape", "box_2d", "rotation", "seats", "seatsSource", "finish", "confidence"],
        propertyOrdering: ["label", "shape", "box_2d", "rotation", "seats", "seatsSource", "chairsCounted", "finish", "confidence"],
        properties: {
          label: { type: Type.STRING, description: 'Table number exactly as written, e.g. "18"' },
          shape: { type: Type.STRING, enum: ["round", "square", "rect", "knight"] },
          box_2d: BOX("Tabletop only (no chairs): [ymin, xmin, ymax, xmax], normalized 0-1000"),
          rotation: { type: Type.INTEGER, description: "Degrees. 0 = long side horizontal, 90 = long side vertical" },
          seats: { type: Type.INTEGER, description: 'N from an "x/N" label if visible; otherwise 24 for knight, 12 for any other shape' },
          seatsSource: { type: Type.STRING, enum: ["text", "shape_default"] },
          chairsCounted: { type: Type.INTEGER, description: "Optional: number of chairs drawn around the table, if countable" },
          finish: { type: Type.STRING, enum: ["linen", "wood", "unknown"] },
          confidence: { type: Type.STRING, enum: ["high", "medium", "low"] },
        },
      },
    },
    elements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ["kind", "label", "box_2d", "rotation"],
        properties: {
          kind: { type: Type.STRING, enum: ["bar", "stage", "dance_floor", "dj", "buffet", "chuppah", "entrance", "stairs", "deck", "pillar", "other"] },
          label: { type: Type.STRING, description: "Visible text on the element, as written (may be Hebrew); empty string if none" },
          box_2d: BOX("[ymin, xmin, ymax, xmax], normalized 0-1000"),
          rotation: { type: Type.INTEGER, description: "Degrees, 0 if axis-aligned" },
        },
      },
    },
    notes: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Anything ambiguous the user should double-check" },
  },
};

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */
function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { images: [], model: null, thinking: "MEDIUM", mediaResolution: null, listModels: false, selfTest: false, truth: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) fail(`Missing value for ${arg}`);
      return v;
    };
    if (arg === "--list-models") opts.listModels = true;
    else if (arg === "--self-test") opts.selfTest = true;
    else if (arg === "--model") opts.model = value();
    else if (arg === "--image") opts.images.push(path.resolve(value()));
    else if (arg === "--thinking") opts.thinking = value().toUpperCase();
    else if (arg === "--media-resolution") opts.mediaResolution = value().toUpperCase();
    else if (arg === "--truth") opts.truth = value();
    else fail(`Unknown argument: ${arg}`);
  }
  if (!opts.images.length) opts.images.push(DEFAULT_IMAGE);
  if (!(opts.thinking in ThinkingLevel)) fail(`--thinking must be one of: MINIMAL, LOW, MEDIUM, HIGH`);
  if (opts.mediaResolution && !(`MEDIA_RESOLUTION_${opts.mediaResolution}` in MediaResolution)) fail(`--media-resolution must be LOW, MEDIUM or HIGH`);
  return opts;
}

function loadApiKey() {
  if (!process.env.GEMINI_API_KEY) {
    //  The copy next to this script wins: root .env.local is also a Vite override file, and QA runs have created and deleted it before.
    const envFile = ENV_FILES.find((file) => fs.existsSync(file));
    if (!envFile) fail(`No .env.local found. Expected ${ENV_FILES[0]} (preferred) or ${ENV_FILES[1]}`);
    process.loadEnvFile(envFile);
  }
  const key = (process.env.GEMINI_API_KEY || "").trim();
  if (!key) fail("GEMINI_API_KEY is empty. Paste the key right after GEMINI_API_KEY= in .env.local and save the file.");
  return key;
}

/** PNG/JPEG dimensions without extra dependencies. */
function readImage(file) {
  if (!fs.existsSync(file)) fail(`Image not found: ${file}`);
  const buf = fs.readFileSync(file);
  if (buf.length > 24 && buf.toString("ascii", 1, 4) === "PNG") {
    return { buf, mimeType: "image/png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) { i += marker === 0xff ? 1 : 2; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { buf, mimeType: "image/jpeg", height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  fail(`Unsupported image (use PNG or JPEG): ${file}`);
}

/** box_2d [ymin, xmin, ymax, xmax] in 0–1000 → pixel box with a computed center. */
function boxToPx(box, width, height) {
  if (!Array.isArray(box) || box.length !== 4 || box.some((v) => !Number.isFinite(Number(v)))) return null;
  let [ymin, xmin, ymax, xmax] = box.map(Number);
  const flipped = ymin > ymax || xmin > xmax;
  if (ymin > ymax) [ymin, ymax] = [ymax, ymin];
  if (xmin > xmax) [xmin, xmax] = [xmax, xmin];
  const outOfRange = [ymin, xmin, ymax, xmax].some((v) => v < 0 || v > 1000);
  const x0 = (xmin / 1000) * width, x1 = (xmax / 1000) * width, y0 = (ymin / 1000) * height, y1 = (ymax / 1000) * height;
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, flipped, outOfRange };
}

const shapeSeats = (shape) => (shape === "knight" ? 24 : 12);

/** Deterministic clean-up after the model: centers, seat rule, sanity checks. */
function postProcess(parsed, width, height) {
  const issues = [];
  const tables = (parsed.tables || []).map((t, index) => {
    const px = boxToPx(t.box_2d, width, height);
    if (!px) issues.push(`Table "${t.label}" has an invalid box_2d`);
    else if (px.flipped) issues.push(`Table "${t.label}": box_2d values were out of order (fixed by swapping)`);
    else if (px.outOfRange) issues.push(`Table "${t.label}": box_2d outside 0–1000`);
    const fromText = t.seatsSource === "text" && Number.isInteger(t.seats) && t.seats > 0;
    const seats = fromText ? t.seats : shapeSeats(t.shape);
    if (!fromText && t.seats !== seats) issues.push(`Table "${t.label}": seats ${t.seats} without a text source → using shape default ${seats}`);
    const chairMismatch = Number.isInteger(t.chairsCounted) && t.chairsCounted !== seats;
    if (chairMismatch) issues.push(`Table "${t.label}": ${t.chairsCounted} chairs drawn vs ${seats} seats (warning only)`);
    return { index, label: String(t.label ?? "").trim(), shape: t.shape, finish: t.finish, rotation: t.rotation, seats, seatsSource: fromText ? "text" : "shape_default", chairsCounted: t.chairsCounted ?? null, confidence: t.confidence, px, chairMismatch };
  });

  const counts = new Map();
  tables.forEach((t) => counts.set(t.label, (counts.get(t.label) || 0) + 1));
  const duplicates = [...counts].filter(([, n]) => n > 1).map(([label]) => label);
  duplicates.forEach((label) => issues.push(`Duplicate table number "${label}" (saving would be blocked)`));

  const numbers = tables.map((t) => Number(t.label)).filter(Number.isInteger);
  const missing = [];
  if (numbers.length) {
    const present = new Set(numbers);
    for (let n = Math.min(...numbers); n <= Math.max(...numbers); n++) if (!present.has(n)) missing.push(String(n));
  }
  if (missing.length) issues.push(`Gap in the numbering: ${missing.join(", ")} not found`);

  const lowConfidence = tables.filter((t) => t.confidence === "low").map((t) => t.label);
  const elements = (parsed.elements || []).map((e) => ({ kind: e.kind, label: e.label, rotation: e.rotation, px: boxToPx(e.box_2d, width, height) }));
  const hall = boxToPx(parsed.hall?.box_2d, width, height);
  const needsReview = new Set([...duplicates, ...lowConfidence, ...tables.filter((t) => !t.px || t.chairMismatch).map((t) => t.label)]);
  return { tables, elements, hall, notes: parsed.notes || [], issues, duplicates, missing, lowConfidence, needsReview: [...needsReview] };
}

/** Compares to the hand-measured iPlan ground truth (only for that exact screenshot). */
function score(result) {
  const truthByLabelSeats = new Map(TRUTH_TABLES.map((t) => [t.label, t.seats]));
  const byLabel = new Map();
  result.tables.forEach((t) => { if (!byLabel.has(t.label)) byLabel.set(t.label, t); });
  const rows = TRUTH_TABLES.map((truth) => {
    const got = byLabel.get(truth.label);
    if (!got) return { label: truth.label, found: false };
    const error = got.px ? Math.hypot(got.px.cx - truth.x, got.px.cy - truth.y) : Infinity;
    return {
      label: truth.label, found: true, error,
      shapeOk: got.shape === truth.shape, seatsOk: got.seats === truth.seats, finishOk: got.finish === truth.finish,
      positionOk: error <= TARGETS.positionTolerancePx, gotShape: got.shape, truthShape: truth.shape,
    };
  });
  const found = rows.filter((r) => r.found);
  const errors = found.map((r) => r.error).filter(Number.isFinite);
  const truthLabels = new Set(TRUTH_TABLES.map((t) => t.label));
  const kinds = new Set(result.elements.map((e) => e.kind));
  const elementsFound = TRUTH_ELEMENTS.filter((k) => k.split("|").some((kind) => kinds.has(kind)));
  const counted = result.tables.filter((t) => Number.isInteger(t.chairsCounted) && truthByLabelSeats.has(t.label));
  const chairs = {
    counted: counted.length,
    correct: counted.filter((t) => t.chairsCounted === truthByLabelSeats.get(t.label)).length,
    wrong: counted.filter((t) => t.chairsCounted !== truthByLabelSeats.get(t.label)).map((t) => `${t.label}: ${t.chairsCounted} (truth ${truthByLabelSeats.get(t.label)})`),
    bySource: result.tables.reduce((acc, t) => ({ ...acc, [t.seatsSource]: [...(acc[t.seatsSource] || []), t.label] }), {}),
  };
  const summary = {
    chairs,
    labelsFound: found.length,
    labelsTotal: TRUTH_TABLES.length,
    extraLabels: result.tables.map((t) => t.label).filter((l) => !truthLabels.has(l)),
    shapeAndSeatsRate: found.length ? found.filter((r) => r.shapeOk && r.seatsOk).length / found.length : 0,
    finishRate: found.length ? found.filter((r) => r.finishOk).length / found.length : 0,
    withinTolerance: found.filter((r) => r.positionOk).length,
    meanErrorPx: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null,
    maxErrorPx: errors.length ? Math.max(...errors) : null,
    elementsFound,
  };
  summary.pass = {
    labels: summary.labelsFound >= TARGETS.labels,
    shapeAndSeats: summary.shapeAndSeatsRate >= TARGETS.shapeAndSeats,
    position: summary.withinTolerance >= Math.ceil(found.length * 0.95),
    elements: elementsFound.length >= 2,
  };
  return { rows, summary };
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (v) => `${Math.round(v * 100)}%`;

function reportHtml({ image, width, height, result, scoring, meta }) {
  const truthByLabel = new Map(TRUTH_TABLES.map((t) => [t.label, t]));
  const rowByLabel = new Map((scoring?.rows || []).map((r) => [r.label, r]));
  const review = new Set(result.needsReview);
  const boxes = result.tables.filter((t) => t.px).map((t) => {
    const r = rowByLabel.get(t.label);
    const color = review.has(t.label) || (scoring && !truthByLabel.has(t.label)) ? "#e11d48"
      : r && (!r.positionOk || !r.shapeOk || !r.seatsOk) ? "#f59e0b" : "#16a34a";
    const truth = truthByLabel.get(t.label);
    return `<g>
      <rect x="${t.px.x0}" y="${t.px.y0}" width="${t.px.w}" height="${t.px.h}" fill="${color}22" stroke="${color}" stroke-width="2"/>
      ${scoring && truth ? `<line x1="${t.px.cx}" y1="${t.px.cy}" x2="${truth.x}" y2="${truth.y}" stroke="#2563eb" stroke-width="1.5"/>` : ""}
      <text x="${t.px.x0 + 2}" y="${t.px.y0 - 3}" font-size="11" font-weight="700" fill="${color}" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(t.label)} · ${esc(t.shape)} · ${t.seats}</text>
    </g>`;
  }).join("");
  const truthMarks = scoring ? TRUTH_TABLES.map((t) => `<circle cx="${t.x}" cy="${t.y}" r="3.5" fill="#2563eb"/>${rowByLabel.get(t.label)?.found ? "" : `<circle cx="${t.x}" cy="${t.y}" r="12" fill="none" stroke="#2563eb" stroke-width="2" stroke-dasharray="3 2"/>`}`).join("") : "";
  const elements = result.elements.filter((e) => e.px).map((e) => `<rect x="${e.px.x0}" y="${e.px.y0}" width="${e.px.w}" height="${e.px.h}" fill="none" stroke="#7c3aed" stroke-width="2" stroke-dasharray="5 3"/><text x="${e.px.x0 + 2}" y="${e.px.y1 + 12}" font-size="11" fill="#7c3aed" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(e.kind)}${e.label ? " · " + esc(e.label) : ""}</text>`).join("");
  const s = scoring?.summary;
  const check = (ok) => (ok ? "✅" : "❌");
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>Step 0 · ${esc(meta.model)}</title>
<style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;margin:24px;color:#1e293b;background:#f8fafc}h1{font-size:20px}table{border-collapse:collapse;margin:12px 0}td,th{border:1px solid #cbd5e1;padding:6px 10px;text-align:right}th{background:#f1f5f9}.wrap{position:relative;display:inline-block;border:1px solid #cbd5e1;background:#fff}.wrap svg{position:absolute;inset:0;direction:ltr}ul{line-height:1.7}.legend span{margin-left:16px}</style></head><body>
<h1>שלב 0 — ניתוח סקיצה עם Gemini</h1>
<p>מודל: <b>${esc(meta.model)}</b> · thinking: ${esc(meta.thinking)} · תמונה: ${esc(meta.image)} (${width}×${height}) · זמן: ${(meta.ms / 1000).toFixed(1)} שנ׳ · טוקנים: קלט ${meta.usage?.promptTokenCount ?? "?"} / פלט ${meta.usage?.candidatesTokenCount ?? "?"} / חשיבה ${meta.usage?.thoughtsTokenCount ?? "?"}${meta.selfTest ? " · <b>בדיקה עצמית ללא קריאה ל־API</b>" : ""}</p>
${s ? `<table><tr><th>מדד</th><th>תוצאה</th><th>יעד</th><th></th></tr>
<tr><td>מספרי שולחנות שזוהו</td><td>${s.labelsFound}/${s.labelsTotal}${s.extraLabels.length ? ` (מיותרים: ${esc(s.extraLabels.join(", "))})` : ""}</td><td>≥ ${TARGETS.labels}</td><td>${check(s.pass.labels)}</td></tr>
<tr><td>צורה + קיבולת נכונות</td><td>${pct(s.shapeAndSeatsRate)}</td><td>≥ ${pct(TARGETS.shapeAndSeats)}</td><td>${check(s.pass.shapeAndSeats)}</td></tr>
<tr><td>מיקום בטווח (≤ ${TARGETS.positionTolerancePx}px)</td><td>${s.withinTolerance}/${s.labelsFound} · ממוצע ${s.meanErrorPx?.toFixed(1) ?? "-"}px · מקסימום ${s.maxErrorPx?.toFixed(1) ?? "-"}px</td><td>≥ 95%</td><td>${check(s.pass.position)}</td></tr>
<tr><td>ספירת כיסאות</td><td>${s.chairs.correct}/${s.chairs.counted} נכונות${s.chairs.wrong.length ? ` · שגויות: ${esc(s.chairs.wrong.join("; "))}` : ""}</td><td>מידע</td><td></td></tr>
<tr><td>גימור (עץ/לבן)</td><td>${pct(s.finishRate)}</td><td>מידע</td><td></td></tr>
<tr><td>אלמנטים (בר, מדרגות/כניסה, דק)</td><td>${esc(s.elementsFound.join(", ") || "—")}</td><td>≥ 2 מתוך 3</td><td>${check(s.pass.elements)}</td></tr></table>` : `<p>אין ground truth לתמונה הזו — מוצגות רק בדיקות הסבירות.</p>`}
<p class="legend"><span style="color:#16a34a">■ תקין</span><span style="color:#f59e0b">■ צורה/קיבולת/מיקום שגויים</span><span style="color:#e11d48">■ לבדיקה (כפול, ביטחון נמוך, מיותר)</span><span style="color:#2563eb">● מיקום אמת (עיגול מקווקו = לא זוהה)</span><span style="color:#7c3aed">▭ אלמנט</span></p>
<div class="wrap" style="width:${width}px;height:${height}px"><img src="data:${meta.mimeType};base64,${image.toString("base64")}" width="${width}" height="${height}" alt=""><svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${elements}${boxes}${truthMarks}</svg></div>
<h2>דורשים בדיקה (${result.needsReview.length})</h2><p>${esc(result.needsReview.join(", ") || "—")}</p>
<h2>בעיות שזוהו בקוד</h2><ul>${result.issues.map((i) => `<li>${esc(i)}</li>`).join("") || "<li>—</li>"}</ul>
<h2>הערות המודל</h2><ul>${result.notes.map((n) => `<li>${esc(n)}</li>`).join("") || "<li>—</li>"}</ul>
</body></html>`;
}

/** Offline: a perfect answer built from the ground truth, to check the pipeline without calling the API. */
function fabricatePerfectAnswer() {
  const toBox = (cx, cy, w, h) => [cy - h / 2, cx - w / 2, cy + h / 2, cx + w / 2].map((v, i) => Math.round((v / (i % 2 ? TRUTH_IMAGE.width : TRUTH_IMAGE.height)) * 1000));
  return {
    hall: { box_2d: toBox(433, 433, 650, 500) },
    tables: TRUTH_TABLES.map((t) => {
      const [w, h] = TRUTH_SIZE[t.shape];
      return { label: t.label, shape: t.shape, box_2d: toBox(t.x, t.y, w, h), rotation: t.rotation, seats: t.seats, seatsSource: "text", finish: t.finish, confidence: "high" };
    }),
    elements: [
      { kind: "bar", label: "", box_2d: toBox(412, 391, 88, 62), rotation: 0 },
      { kind: "stairs", label: "", box_2d: toBox(729, 715, 54, 106), rotation: 0 },
      { kind: "deck", label: "", box_2d: toBox(675, 398, 154, 404), rotation: 0 },
    ],
    notes: ["self-test: fabricated from ground truth"],
  };
}

/* ------------------------------------------------------------------ */
/* Main                                                                 */
/* ------------------------------------------------------------------ */
const opts = parseArgs(process.argv.slice(2));
let ai = null;
let apiKey = "";
if (!opts.selfTest) {
  apiKey = loadApiKey();
  ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 240_000 } });
}
const redact = (text) => (apiKey ? String(text).split(apiKey).join("***") : String(text));

if (opts.listModels) {
  const rows = [];
  for await (const m of await ai.models.list()) {
    if (!m.supportedActions?.includes("generateContent")) continue;
    rows.push({ id: (m.name || "").replace(/^models\//, ""), name: m.displayName || "", inputTokens: m.inputTokenLimit ?? "" });
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  console.log(`\n${rows.length} models support generateContent on this key:\n`);
  for (const r of rows) console.log(`  ${r.id.padEnd(42)} ${String(r.inputTokens).padStart(9)}  ${r.name}`);
  console.log("\nRun:  npm run poc -- --model <id>\n");
}

if (!opts.listModels && !opts.model && !opts.selfTest) fail("Choose a model: npm run models, then npm run poc -- --model <id>");

for (const imagePath of opts.listModels ? [] : opts.images) {
  const { buf, mimeType, width, height } = readImage(imagePath);
  const imageName = path.basename(imagePath);
  //  --truth iplan scores an edited copy of the screenshot (e.g. with masked labels) against the same ground truth.
  const hasTruth = (imageName === TRUTH_IMAGE.name || opts.truth === "iplan") && width === TRUTH_IMAGE.width && height === TRUTH_IMAGE.height;
  const model = opts.selfTest ? "self-test" : opts.model;
  console.log(`\n▶ ${imageName} (${width}×${height}) · model ${model} · thinking ${opts.thinking}`);

  let parsed, rawText = "", usage = null, finishReason = null, thinkingUsed = opts.selfTest ? "n/a (self-test)" : null;
  const t0 = Date.now();
  if (opts.selfTest) {
    if (!hasTruth) fail("--self-test only works with the default iPlan screenshot");
    parsed = fabricatePerfectAnswer();
    rawText = JSON.stringify(parsed);
  } else {
    const base = { responseMimeType: "application/json", responseSchema: SCHEMA };
    if (opts.mediaResolution) base.mediaResolution = MediaResolution[`MEDIA_RESOLUTION_${opts.mediaResolution}`];
    //  Not every model accepts thinkingLevel: fall back to a dynamic budget, then to the model default, and record which one ran.
    const attempts = [
      { label: `thinkingLevel ${opts.thinking}`, thinkingConfig: { thinkingLevel: ThinkingLevel[opts.thinking] } },
      { label: "thinkingBudget -1 (dynamic)", thinkingConfig: { thinkingBudget: -1 } },
      { label: "model default (no thinkingConfig)", thinkingConfig: null },
    ];
    for (const attempt of attempts) {
      const config = attempt.thinkingConfig ? { ...base, thinkingConfig: attempt.thinkingConfig } : base;
      try {
        const response = await ai.models.generateContent({
          model: opts.model,
          contents: [{ role: "user", parts: [{ inlineData: { mimeType, data: buf.toString("base64") } }, { text: PROMPT }] }],
          config,
        });
        rawText = response.text ?? "";
        usage = response.usageMetadata ?? null;
        finishReason = response.candidates?.[0]?.finishReason ?? null;
        thinkingUsed = attempt.label;
        break;
      } catch (err) {
        const message = redact(err?.message || err);
        if (/thinking/i.test(message) && attempt !== attempts.at(-1)) {
          console.log(`  ${attempt.label} rejected by the model → trying the next setting (${message.slice(0, 160)})`);
          continue;
        }
        fail(`Gemini request failed: ${message}`);
      }
    }
  }
  const ms = Date.now() - t0;

  const outDir = path.join(OUT_ROOT, `${new Date().toISOString().replace(/[:.]/g, "-")}-${model.replace(/[^\w.-]+/g, "_")}-${path.parse(imageName).name}`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "raw-response.json"), JSON.stringify({ model, finishReason, usage, ms, text: rawText }, null, 2));
  if (!parsed) {
    try { parsed = JSON.parse(rawText); }
    catch { fail(`The response is not valid JSON (finishReason: ${finishReason}). Raw text saved in ${outDir}`); }
  }

  const result = postProcess(parsed, width, height);
  const scoring = hasTruth ? score(result) : null;
  const meta = { model, thinking: thinkingUsed, image: imageName, mimeType, ms, usage, selfTest: opts.selfTest };
  fs.writeFileSync(path.join(outDir, "result.json"), JSON.stringify({ meta, result, scoring }, null, 2));
  fs.writeFileSync(path.join(outDir, "report.html"), reportHtml({ image: buf, width, height, result, scoring, meta }));

  console.log(`  thinking used: ${thinkingUsed}`);
  console.log(`  time ${(ms / 1000).toFixed(1)}s · tokens in ${usage?.promptTokenCount ?? "-"} / out ${usage?.candidatesTokenCount ?? "-"} / thinking ${usage?.thoughtsTokenCount ?? "-"} · finish ${finishReason ?? "-"}`);
  console.log(`  tables returned ${result.tables.length} · elements ${result.elements.length} · needs review ${result.needsReview.length}`);
  if (scoring) {
    const s = scoring.summary;
    const mark = (ok) => (ok ? "PASS" : "FAIL");
    console.log(`  labels          ${s.labelsFound}/${s.labelsTotal}   target ≥ ${TARGETS.labels}   ${mark(s.pass.labels)}`);
    console.log(`  shape + seats   ${pct(s.shapeAndSeatsRate)}   target ≥ ${pct(TARGETS.shapeAndSeats)}   ${mark(s.pass.shapeAndSeats)}`);
    console.log(`  position        ${s.withinTolerance}/${s.labelsFound} within ${TARGETS.positionTolerancePx}px · mean ${s.meanErrorPx?.toFixed(1) ?? "-"}px · max ${s.maxErrorPx?.toFixed(1) ?? "-"}px   ${mark(s.pass.position)}`);
    console.log(`  elements        ${s.elementsFound.join(", ") || "-"}   ${mark(s.pass.elements)}`);
    console.log(`  chairs counted  ${s.chairs.correct}/${s.chairs.counted} correct${s.chairs.wrong.length ? ` · wrong: ${s.chairs.wrong.join("; ")}` : ""}`);
    console.log(`  seats source    ${Object.entries(s.chairs.bySource).map(([k, v]) => `${k} ${v.length}${k === "shape_default" ? ` [${v.join(",")}]` : ""}`).join(" · ")}`);
  }
  if (result.issues.length) console.log(`  issues:\n    - ${result.issues.slice(0, 12).join("\n    - ")}${result.issues.length > 12 ? `\n    … ${result.issues.length - 12} more in report` : ""}`);
  console.log(`  report: ${path.join(outDir, "report.html")}`);
}
