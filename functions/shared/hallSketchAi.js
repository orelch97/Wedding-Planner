// GENERATED from src/lib by scripts/sync-functions-shared.mjs — edit the source, not this copy.
/* =========================================================================
 *  hallSketchAi.js — Pure Gemini hall sketch post-processing, normalization,
 *  sanity checks, and apply/diff planner. Zero DOM / Firebase dependencies
 *  so both the browser and Cloud Functions share the exact same logic.
 *
 *  Unit tests:
 *    npm run test:hall-ai
 * ====================================================================== */

import { extractTableNumber } from "./iplanSeatingPush.js";
import {
  DECOR_KINDS,
  HALL_WORLD,
  TABLE_SHAPES,
  compareTablesByOrder,
  computeFallbackAutoCrop,
  normalizeTableFinish,
  normalizeTableRotation,
  normalizeTableShape,
} from "./hallLayout.js";

export const HALL_SKETCH_MODEL = "gemini-4-hydrogen";

export const HALL_SKETCH_PROMPT = `You are analyzing a top-down floor plan ("סקיצת אולם") of a wedding hall. The image may be a screenshot from a seating app, a PDF export, or a phone photo of a printed plan.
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

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

/**
 * Matches SVG <image preserveAspectRatio="xMidYMid meet" /> inside HALL_WORLD.
 * For an 813x768 screenshot, returns { x: 0, y: 0, w: 813, h: 768, scale: 1 }.
 */
export function fitImageToHallWorld(imgWidth, imgHeight, world = HALL_WORLD) {
  const iw = Number(imgWidth);
  const ih = Number(imgHeight);
  const ww = Number(world?.width) || HALL_WORLD.width;
  const wh = Number(world?.height) || HALL_WORLD.height;
  if (!Number.isFinite(iw) || !Number.isFinite(ih) || iw <= 0 || ih <= 0) {
    return { x: 0, y: 0, w: ww, h: wh, scale: 1 };
  }
  const scale = Math.min(ww / iw, wh / ih);
  const w = iw * scale;
  const h = ih * scale;
  return {
    x: (ww - w) / 2,
    y: (wh - h) / 2,
    w,
    h,
    scale,
  };
}

/**
 * Converts Gemini normalized box_2d [ymin, xmin, ymax, xmax] (0-1000) to pixel box.
 */
export function boxToPx(box, width, height) {
  if (!Array.isArray(box) || box.length !== 4 || box.some((v) => !Number.isFinite(Number(v)))) {
    return null;
  }
  let [ymin, xmin, ymax, xmax] = box.map(Number);
  const flipped = ymin > ymax || xmin > xmax;
  if (ymin > ymax) [ymin, ymax] = [ymax, ymin];
  if (xmin > xmax) [xmin, xmax] = [xmax, xmin];
  const outOfRange = [ymin, xmin, ymax, xmax].some((v) => v < 0 || v > 1000);
  ymin = clamp(ymin, 0, 1000);
  xmin = clamp(xmin, 0, 1000);
  ymax = clamp(ymax, 0, 1000);
  xmax = clamp(xmax, 0, 1000);

  const wPx = Number(width) || HALL_WORLD.width;
  const hPx = Number(height) || HALL_WORLD.height;
  const x0 = (xmin / 1000) * wPx;
  const x1 = (xmax / 1000) * wPx;
  const y0 = (ymin / 1000) * hPx;
  const y1 = (ymax / 1000) * hPx;
  return {
    x0,
    y0,
    x1,
    y1,
    w: x1 - x0,
    h: y1 - y0,
    cx: (x0 + x1) / 2,
    cy: (y0 + y1) / 2,
    flipped,
    outOfRange,
  };
}

function shapeDefaultSeats(shape) {
  return shape === "knight" ? 24 : 12;
}

function canonicalTableKey(label) {
  const num = extractTableNumber(label);
  if (num != null) return `n:${num}`;
  const clean = String(label || "").trim().replace(/\s+/g, " ").toLowerCase();
  return clean ? `s:${clean}` : "";
}

function mapElementKindToDecor(kind) {
  switch (kind) {
    case "bar":
      return "bar";
    case "stage":
      return "stage";
    case "dance_floor":
      return "dance";
    case "dj":
      return "dj";
    case "chuppah":
      return "chuppah";
    case "buffet":
    case "other":
      return "stand";
    // Skip architectural elements already drawn by HallMap or non-decor items.
    case "deck":
    case "stairs":
    case "entrance":
    case "pillar":
    default:
      return null;
  }
}

/**
 * Computes duplicate labels, overlaps, chair warnings, and review flags for draft tables.
 * Reusable live in the review UI as the user edits labels or drags tables!
 */
export function analyzeDraftTables(tables = []) {
  const list = Array.isArray(tables) ? tables : [];
  const labelCounts = new Map();
  for (const t of list) {
    const key = canonicalTableKey(t.label);
    if (!key) continue;
    labelCounts.set(key, (labelCounts.get(key) || 0) + 1);
  }

  const duplicateKeys = new Set(
    [...labelCounts.entries()].filter(([, c]) => c > 1).map(([k]) => k)
  );
  const duplicateLabels = [];
  const seenDup = new Set();
  for (const t of list) {
    const key = canonicalTableKey(t.label);
    if (duplicateKeys.has(key) && !seenDup.has(key)) {
      seenDup.add(key);
      duplicateLabels.push(String(t.label || "").trim());
    }
  }

  const overlapIds = new Set();
  const overlapPairs = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const dist = Math.hypot((Number(a.x) || 0) - (Number(b.x) || 0), (Number(a.y) || 0) - (Number(b.y) || 0));
      if (dist < 22) {
        overlapIds.add(a.draftId);
        overlapIds.add(b.draftId);
        overlapPairs.push([a.label || a.draftId, b.label || b.draftId]);
      }
    }
  }

  const numericSet = new Set();
  let minNum = Infinity;
  let maxNum = -Infinity;
  for (const t of list) {
    const num = extractTableNumber(t.label);
    if (num != null && Number.isInteger(num)) {
      numericSet.add(num);
      if (num < minNum) minNum = num;
      if (num > maxNum) maxNum = num;
    }
  }
  const missingInSequence = [];
  if (numericSet.size >= 2 && maxNum - minNum <= 150) {
    for (let n = minNum; n <= maxNum; n++) {
      if (!numericSet.has(n)) missingInSequence.push(String(n));
    }
  }

  const needsReviewIds = [];
  const lowConfidence = [];
  const flagsById = {};
  for (const t of list) {
    const flags = [];
    const key = canonicalTableKey(t.label);
    if (!key) flags.push("missing_label");
    if (key && duplicateKeys.has(key)) flags.push("duplicate");
    if (t.confidence === "low") {
      flags.push("low_confidence");
      lowConfidence.push(String(t.label || t.draftId));
    }
    if (t.chairMismatch) flags.push("chair_mismatch");
    if (overlapIds.has(t.draftId)) flags.push("overlap");
    if (t.invalidBox) flags.push("invalid_box");
    flagsById[t.draftId] = flags;
    if (flags.length > 0) needsReviewIds.push(t.draftId);
  }

  const issues = [];
  if (duplicateLabels.length > 0) {
    issues.push(`מספרי שולחן כפולים (חובה לתקן לפני שמירה): ${duplicateLabels.join(", ")}`);
  }
  if (missingInSequence.length > 0) {
    issues.push(`מספרים חסרים ברצף: ${missingInSequence.join(", ")}`);
  }
  if (lowConfidence.length > 0) {
    issues.push(`ביטחון זיהוי נמוך: ${lowConfidence.join(", ")}`);
  }
  if (overlapPairs.length > 0) {
    issues.push(`שולחנות קרובים מדי או חופפים: ${overlapPairs.slice(0, 5).map(([a, b]) => `${a}/${b}`).join(", ")}`);
  }
  const chairWarnings = list.filter((t) => t.chairMismatch).map((t) => `${t.label} (${t.chairsCounted}/${t.seats})`);
  if (chairWarnings.length > 0) {
    issues.push(`אי־התאמה בספירת כיסאות (אזהרה בלבד): ${chairWarnings.slice(0, 6).join(", ")}`);
  }

  return {
    duplicates: duplicateLabels,
    duplicateKeys: [...duplicateKeys],
    missingInSequence,
    lowConfidence,
    overlaps: overlapPairs,
    needsReviewIds,
    flagsById,
    issues,
  };
}

/**
 * Suggests a safe top-only background crop (percentage) to hide outer app toolbars
 * and zoom buttons without shifting table coordinates or clipping hall walls.
 */
export function computeSmartBackgroundCrop({
  hallBox = null,
  fit = null,
  tables = [],
  decor = [],
  world = HALL_WORLD,
} = {}) {
  const safeHeight = world && Number.isFinite(world.height) && world.height > 0 ? world.height : HALL_WORLD.height;
  let minContentTopY = Infinity;
  for (const t of Array.isArray(tables) ? tables : []) {
    if (!t) continue;
    const topY = t.boxPx && Number.isFinite(t.boxPx.y0) ? t.boxPx.y0 : Number.isFinite(Number(t.y)) ? Number(t.y) - 26 : Infinity;
    if (topY < minContentTopY) minContentTopY = topY;
  }
  for (const d of Array.isArray(decor) ? decor : []) {
    if (!d || !Number.isFinite(Number(d.y))) continue;
    const topY = Number(d.y) - Number(d.h || 40) / 2;
    if (topY < minContentTopY) minContentTopY = topY;
  }

  if (hallBox && Number.isFinite(hallBox.y)) {
    const safeTopY = Math.min(hallBox.y - 6, minContentTopY - 20);
    const imageTopY = fit && Number.isFinite(fit.y) ? fit.y : 0;
    if (safeTopY > imageTopY + 12) {
      return {
        top: clamp(Math.round((safeTopY / safeHeight) * 100), 0, 28),
        right: 0,
        bottom: 0,
        left: 0,
      };
    }
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }

  return computeFallbackAutoCrop({ placedTables: tables, decor, world });
}

/**
 * Deterministic post-processing of raw Gemini JSON into HALL_WORLD draft tables & decor.
 */
export function postProcessAiSketch(parsed, imgWidth, imgHeight) {
  const safeParsed = parsed && typeof parsed === "object" ? parsed : {};
  const fit = fitImageToHallWorld(imgWidth, imgHeight, HALL_WORLD);
  const rawTables = Array.isArray(safeParsed.tables) ? safeParsed.tables : [];

  const tables = rawTables.map((t, index) => {
    const label = String(t?.label ?? "").trim();
    const shape = normalizeTableShape(t?.shape, t?.shape === "knight" ? "knight" : "standard");
    const finish = normalizeTableFinish(t?.finish);
    const rotation = normalizeTableRotation(t?.rotation);
    const rawBox = boxToPx(t?.box_2d, imgWidth, imgHeight);
    const fromText =
      t?.seatsSource === "text" &&
      Number.isInteger(Number(t?.seats)) &&
      Number(t?.seats) > 0;
    const seats = fromText ? Math.round(Number(t.seats)) : shapeDefaultSeats(shape);
    const chairsCounted =
      t?.chairsCounted != null && Number.isInteger(Number(t.chairsCounted))
        ? Math.round(Number(t.chairsCounted))
        : null;
    const chairMismatch = chairsCounted != null && chairsCounted !== seats;

    const worldX = rawBox
      ? clamp(Math.round(fit.x + rawBox.cx * fit.scale), 36, HALL_WORLD.width - 36)
      : Math.round(HALL_WORLD.width / 2);
    const worldY = rawBox
      ? clamp(Math.round(fit.y + rawBox.cy * fit.scale), 36, HALL_WORLD.height - 36)
      : Math.round(HALL_WORLD.height / 2);

    const worldBox = rawBox
      ? {
          x0: fit.x + rawBox.x0 * fit.scale,
          y0: fit.y + rawBox.y0 * fit.scale,
          x1: fit.x + rawBox.x1 * fit.scale,
          y1: fit.y + rawBox.y1 * fit.scale,
          w: rawBox.w * fit.scale,
          h: rawBox.h * fit.scale,
          cx: fit.x + rawBox.cx * fit.scale,
          cy: fit.y + rawBox.cy * fit.scale,
        }
      : null;

    const confidence = ["high", "medium", "low"].includes(t?.confidence) ? t.confidence : "medium";

    return {
      draftId: `ai-${index + 1}`,
      label,
      shape,
      finish,
      rotation,
      seats,
      seatsSource: fromText ? "text" : "shape_default",
      chairsCounted,
      chairMismatch,
      confidence,
      x: worldX,
      y: worldY,
      boxPx: worldBox,
      invalidBox: !rawBox,
      flags: [],
    };
  });

  const analysis = analyzeDraftTables(tables);
  for (const t of tables) {
    t.flags = analysis.flagsById[t.draftId] || [];
  }

  const rawElements = Array.isArray(safeParsed.elements) ? safeParsed.elements : [];
  const decor = [];
  let decorSeq = 1;
  for (const el of rawElements) {
    const mappedKind = mapElementKindToDecor(el?.kind);
    if (!mappedKind) continue;
    const def = DECOR_KINDS[mappedKind];
    const px = boxToPx(el?.box_2d, imgWidth, imgHeight);
    if (!px) continue;
    const label = String(el?.label ?? "").trim().slice(0, 40) || def.label;
    const rawRot = normalizeTableRotation(el?.rotation);
    // Gemini's box_2d is already axis-aligned to the rendered screen box,
    // so applying 90/180/270 deg rotation again would swap width & height!
    const rot = rawRot % 90 === 0 ? 0 : rawRot;
    decor.push({
      id: `ai-d${decorSeq++}`,
      kind: mappedKind,
      label,
      x: clamp(Math.round(fit.x + px.cx * fit.scale), 40, HALL_WORLD.width - 40),
      y: clamp(Math.round(fit.y + px.cy * fit.scale), 40, HALL_WORLD.height - 40),
      w: clamp(Math.round(px.w * fit.scale), 32, 280),
      h: clamp(Math.round(px.h * fit.scale), 24, 220),
      rot,
    });
  }

  const rawHallBox = boxToPx(safeParsed.hall?.box_2d, imgWidth, imgHeight);
  const hallBox = rawHallBox
    ? {
        x: fit.x + rawHallBox.x0 * fit.scale,
        y: fit.y + rawHallBox.y0 * fit.scale,
        w: rawHallBox.w * fit.scale,
        h: rawHallBox.h * fit.scale,
      }
    : null;

  const suggestedCrop = computeSmartBackgroundCrop({
    hallBox,
    fit,
    tables,
    decor,
    world: HALL_WORLD,
  });

  return {
    fit,
    hallBox,
    suggestedCrop,
    tables,
    decor,
    notes: Array.isArray(safeParsed.notes)
      ? safeParsed.notes.map((n) => String(n)).filter(Boolean).slice(0, 20)
      : [],
    issues: analysis.issues,
    duplicates: analysis.duplicates,
    missingInSequence: analysis.missingInSequence,
    lowConfidence: analysis.lowConfidence,
    overlaps: analysis.overlaps,
    needsReviewIds: analysis.needsReviewIds,
  };
}

function guestSeatsForPlan(guest) {
  const base = Math.max(1, Math.round(Number(guest?.seats) || 1));
  if (guest?.rsvp === "confirmed" && guest.attendingCount != null && Number(guest.attendingCount) > 0) {
    return Math.round(Number(guest.attendingCount));
  }
  return base;
}

/**
 * Pure diff & apply planner comparing reviewed AI draft tables against existing tables.
 * - Blocks apply when duplicate table labels exist.
 * - Preserves 100% of existing id, name, subtitle, and guestIds for matched tables.
 * - Creates missing tables with subtitle: "" and exact numeric label ("שולחן X").
 * - Refuses to shrink an occupied knight table with >12 seated people.
 * - Only removes tables absent from the sketch when removeMissingTables === true.
 */
export function planAiSketchApply({
  draftTables = [],
  draftDecor = [],
  existingTables = [],
  guests = [],
  removeMissingTables = false,
  nextIdFn = null,
} = {}) {
  const safeDraft = Array.isArray(draftTables) ? draftTables : [];
  const analysis = analyzeDraftTables(safeDraft);

  const guestById = new Map();
  for (const g of Array.isArray(guests) ? guests : []) {
    if (g && g.id != null) guestById.set(g.id, g);
  }

  const workingExisting = (Array.isArray(existingTables) ? existingTables : []).map((t) => ({
    ...t,
    guestIds: Array.isArray(t.guestIds) ? [...t.guestIds] : [],
  }));

  let maxId = workingExisting.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0);
  const allocId = () => {
    if (typeof nextIdFn === "function") return nextIdFn(workingExisting);
    maxId += 1;
    return maxId;
  };

  const existingIndexByKey = new Map();
  for (let i = 0; i < workingExisting.length; i++) {
    const key = canonicalTableKey(workingExisting[i].name);
    if (key && !existingIndexByKey.has(key)) {
      existingIndexByKey.set(key, i);
    }
  }

  const matchedExistingIndices = new Set();
  const nextTables = [];
  const warnings = [];
  let updatedCount = 0;
  let createdCount = 0;
  let unchangedCount = 0;

  for (const d of safeDraft) {
    const key = canonicalTableKey(d.label);
    const num = extractTableNumber(d.label);
    const shape = normalizeTableShape(d.shape, d.shape === "knight" ? "knight" : "standard");
    const finish = normalizeTableFinish(d.finish);
    const rotation = normalizeTableRotation(d.rotation);
    const draftType = shape === "knight" ? "knight" : "standard";
    const x = clamp(Math.round(Number(d.x) || HALL_WORLD.width / 2), 36, HALL_WORLD.width - 36);
    const y = clamp(Math.round(Number(d.y) || HALL_WORLD.height / 2), 36, HALL_WORLD.height - 36);

    const existingIdx = key ? existingIndexByKey.get(key) : undefined;
    if (existingIdx != null && !matchedExistingIndices.has(existingIdx)) {
      matchedExistingIndices.add(existingIdx);
      const existing = workingExisting[existingIdx];
      const usedSeats = existing.guestIds.reduce((sum, gid) => {
        const g = guestById.get(gid);
        return sum + (g ? guestSeatsForPlan(g) : 0);
      }, 0);

      let finalType = draftType;
      let finalShape = shape;
      if (existing.type === "knight" && draftType !== "knight" && usedSeats > 12) {
        finalType = "knight";
        finalShape = "knight";
        warnings.push(
          `${existing.name} נשאר כשולחן אבירים (24) כי יושבים בו כרגע ${usedSeats} מקומות.`
        );
      }

      const changed =
        existing.x !== x ||
        existing.y !== y ||
        existing.shape !== finalShape ||
        existing.finish !== finish ||
        normalizeTableRotation(existing.rotation) !== rotation ||
        existing.type !== finalType;

      nextTables.push({
        ...existing,
        type: finalType,
        x,
        y,
        shape: finalShape,
        finish,
        rotation,
      });
      if (changed) updatedCount += 1;
      else unchangedCount += 1;
    } else {
      const name = num != null ? `שולחן ${num}` : String(d.label || "").trim() || `שולחן ${maxId + 1}`;
      nextTables.push({
        id: allocId(),
        name,
        subtitle: "",
        type: draftType,
        guestIds: [],
        x,
        y,
        shape,
        finish,
        rotation,
      });
      createdCount += 1;
    }
  }

  const missingExistingTables = [];
  let displacedGuestsCount = 0;
  let removedCount = 0;
  for (let i = 0; i < workingExisting.length; i++) {
    if (matchedExistingIndices.has(i)) continue;
    const t = workingExisting[i];
    const seatedRecords = t.guestIds.length;
    const seatedSeats = t.guestIds.reduce((sum, gid) => {
      const g = guestById.get(gid);
      return sum + (g ? guestSeatsForPlan(g) : 0);
    }, 0);
    missingExistingTables.push({
      id: t.id,
      name: t.name,
      seatedRecords,
      seatedSeats,
    });
    if (removeMissingTables) {
      removedCount += 1;
      displacedGuestsCount += seatedRecords;
    } else {
      nextTables.push(t);
    }
  }

  nextTables.sort(compareTablesByOrder);

  const canApply = analysis.duplicates.length === 0 && safeDraft.length > 0;
  const blockedReason =
    safeDraft.length === 0
      ? "empty_draft"
      : analysis.duplicates.length > 0
      ? "duplicate_labels"
      : null;

  const nextDecor = Array.isArray(draftDecor)
    ? draftDecor.map((d, idx) => ({
        id: String(d.id || `ai-d${idx + 1}`),
        kind: Object.hasOwn(DECOR_KINDS, d.kind) ? d.kind : "stand",
        label: String(d.label || DECOR_KINDS[d.kind]?.label || "עמדה").trim().slice(0, 40),
        x: clamp(Math.round(Number(d.x) || 410), 40, HALL_WORLD.width - 40),
        y: clamp(Math.round(Number(d.y) || 420), 40, HALL_WORLD.height - 40),
        w: clamp(Math.round(Number(d.w) || 70), 24, 320),
        h: clamp(Math.round(Number(d.h) || 44), 20, 260),
        rot: normalizeTableRotation(d.rot),
      }))
    : [];

  return {
    canApply,
    blockedReason,
    nextTables,
    nextDecor,
    summary: {
      totalDraft: safeDraft.length,
      updatedCount,
      createdCount,
      unchangedCount,
      removedCount,
      displacedGuestsCount,
      duplicateLabels: analysis.duplicates,
      missingExistingTables,
      warnings,
    },
  };
}

export { TABLE_SHAPES };
