import assert from "node:assert/strict";
import { IPLAN_SEED_TABLES, HALL_WORLD } from "../src/lib/hallLayout.js";
import {
  HALL_SKETCH_MODEL,
  analyzeDraftTables,
  boxToPx,
  computeSmartBackgroundCrop,
  fitImageToHallWorld,
  planAiSketchApply,
  postProcessAiSketch,
} from "../src/lib/hallSketchAi.js";

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

function toBox(cx, cy, shape, w = HALL_WORLD.width, h = HALL_WORLD.height) {
  const dims =
    shape === "knight"
      ? [20, 86]
      : shape === "rect"
      ? [50, 22]
      : shape === "round"
      ? [36, 36]
      : [32, 32];
  return [
    Math.round(((cy - dims[1] / 2) / h) * 1000),
    Math.round(((cx - dims[0] / 2) / w) * 1000),
    Math.round(((cy + dims[1] / 2) / h) * 1000),
    Math.round(((cx + dims[0] / 2) / w) * 1000),
  ];
}

console.log("\nAI Hall Sketch Post-Processing & Diff Planner Tests\n");

check("model constant is gemini-4-hydrogen", () => {
  assert.equal(HALL_SKETCH_MODEL, "gemini-4-hydrogen");
});

check("fitImageToHallWorld maps 813x768 1:1 and preserves aspect ratio for widescreen images", () => {
  const exact = fitImageToHallWorld(813, 768);
  assert.equal(exact.x, 0);
  assert.equal(exact.y, 0);
  assert.equal(exact.w, 813);
  assert.equal(exact.h, 768);
  assert.equal(exact.scale, 1);

  const wide = fitImageToHallWorld(1626, 768);
  assert.equal(wide.scale, 0.5);
  assert.equal(wide.w, 813);
  assert.equal(wide.h, 384);
  assert.equal(wide.x, 0);
  assert.equal(wide.y, 192);
});

check("boxToPx handles normal, flipped, and out-of-range boxes safely", () => {
  const ok = boxToPx([100, 200, 300, 400], 1000, 1000);
  assert.equal(ok.cx, 300);
  assert.equal(ok.cy, 200);
  assert.equal(ok.flipped, false);
  assert.equal(ok.outOfRange, false);

  const flipped = boxToPx([300, 400, 100, 200], 1000, 1000);
  assert.equal(flipped.flipped, true);
  assert.equal(flipped.cx, 300);
  assert.equal(flipped.cy, 200);

  const bad = boxToPx([10, 20], 1000, 1000);
  assert.equal(bad, null);
});

check("postProcessAiSketch processes 36/36 iPlan tables accurately and maps bar element only", () => {
  const parsed = {
    hall: { box_2d: [233, 133, 884, 932] },
    tables: IPLAN_SEED_TABLES.map((t) => ({
      label: String(t.num),
      shape: t.shape,
      box_2d: toBox(t.x, t.y, t.shape),
      rotation: t.rotation,
      seats: t.shape === "knight" ? 24 : 12,
      seatsSource: "text",
      chairsCounted: t.shape === "knight" ? 24 : 12,
      finish: t.finish,
      confidence: "high",
    })),
    elements: [
      { kind: "bar", label: "בר", box_2d: [469, 452, 550, 561], rotation: 0 },
      { kind: "deck", label: "דק עץ", box_2d: [255, 735, 859, 925], rotation: 0 },
      { kind: "stairs", label: "כניסה", box_2d: [862, 863, 1000, 930], rotation: 0 },
    ],
    notes: [],
  };

  const result = postProcessAiSketch(parsed, 813, 768);
  assert.equal(result.tables.length, 36);
  assert.equal(result.duplicates.length, 0);
  assert.equal(result.missingInSequence.length, 0);
  assert.equal(result.needsReviewIds.length, 0);
  assert.equal(result.decor.length, 1);
  assert.equal(result.decor[0].kind, "bar");
});

check("postProcessAiSketch strips axis-aligned 90/180/270 decor rotation so vertical box_2d is never double-rotated", () => {
  const result = postProcessAiSketch({
    tables: [],
    elements: [
      { kind: "buffet", label: "עמדה", box_2d: [300, 100, 600, 140], rotation: 90 },
      { kind: "stage", label: "במה", box_2d: [700, 400, 760, 520], rotation: 180 },
      { kind: "chuppah", label: "חופה", box_2d: [100, 400, 180, 480], rotation: 45 },
    ],
    notes: [],
  }, 813, 768);
  assert.equal(result.decor[0].rot, 0);
  assert.equal(result.decor[1].rot, 0);
  assert.equal(result.decor[2].rot, 45);
});

check("postProcessAiSketch flags duplicates, gaps, overlaps, low confidence, and chair mismatch without overriding seats", () => {
  const parsed = {
    tables: [
      { label: "5", shape: "rect", box_2d: toBox(200, 200, "rect"), rotation: 0, seats: 12, seatsSource: "shape_default", chairsCounted: 10, finish: "wood", confidence: "medium" },
      { label: "5", shape: "rect", box_2d: toBox(205, 205, "rect"), rotation: 0, seats: 99, seatsSource: "shape_default", chairsCounted: 12, finish: "wood", confidence: "low" },
      { label: "8", shape: "square", box_2d: toBox(400, 200, "square"), rotation: 0, seats: 14, seatsSource: "text", chairsCounted: 14, finish: "linen", confidence: "high" },
    ],
    elements: [],
    notes: ["blurred label"],
  };

  const result = postProcessAiSketch(parsed, 813, 768);
  assert.deepEqual(result.duplicates, ["5"]);
  assert.deepEqual(result.missingInSequence, ["6", "7"]);
  assert.equal(result.overlaps.length, 1);
  assert.equal(result.lowConfidence.length, 1);
  // Chair mismatch warns but keeps seats=12
  assert.equal(result.tables[0].seats, 12);
  assert.equal(result.tables[0].chairMismatch, true);
  // Without seatsSource="text", seats=99 falls back to shape default 12
  assert.equal(result.tables[1].seats, 12);
  // With seatsSource="text", seats=14 is preserved
  assert.equal(result.tables[2].seats, 14);
});

check("planAiSketchApply blocks duplicates, preserves guests/subtitle, protects occupied knight tables, and handles removeMissingTables", () => {
  const guests = [
    { id: 1, name: "אורח 1", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 2, name: "אורח 2", seats: 14, rsvp: "confirmed", attendingCount: 14 },
    { id: 3, name: "אורח 3", seats: 3, rsvp: "confirmed", attendingCount: 3 },
  ];
  const existingTables = [
    { id: 1, name: "שולחן 5", subtitle: "משפחה", type: "standard", guestIds: [1], x: 100, y: 100, shape: "square", finish: "linen", rotation: 0 },
    { id: 2, name: "שולחן 10", subtitle: "אבירים", type: "knight", guestIds: [2], x: 200, y: 200, shape: "knight", finish: "wood", rotation: 90 },
    { id: 3, name: "שולחן 99", subtitle: "ישן", type: "standard", guestIds: [3], x: 300, y: 300, shape: "square", finish: "linen", rotation: 0 },
  ];

  // Duplicate blocks apply
  const blocked = planAiSketchApply({
    draftTables: [
      { draftId: "a", label: "5", shape: "rect", finish: "wood", rotation: 0, x: 560, y: 545 },
      { draftId: "b", label: "שולחן 5", shape: "rect", finish: "wood", rotation: 0, x: 600, y: 545 },
    ],
    existingTables,
    guests,
  });
  assert.equal(blocked.canApply, false);
  assert.equal(blocked.blockedReason, "duplicate_labels");

  // Valid apply with removeMissingTables=false keeps table 99
  const safeDraft = [
    { draftId: "a", label: "5", shape: "rect", finish: "wood", rotation: 0, x: 560, y: 545 },
    { draftId: "b", label: "10", shape: "square", finish: "linen", rotation: 0, x: 242, y: 418 }, // >12 seated -> MUST stay knight!
    { draftId: "c", label: "6", shape: "round", finish: "wood", rotation: 0, x: 400, y: 300 },
  ];
  const kept = planAiSketchApply({ draftTables: safeDraft, existingTables, guests, removeMissingTables: false });
  assert.equal(kept.canApply, true);
  assert.equal(kept.summary.updatedCount, 2);
  assert.equal(kept.summary.createdCount, 1);
  assert.equal(kept.summary.removedCount, 0);
  assert.equal(kept.summary.displacedGuestsCount, 0);
  assert.equal(kept.summary.missingExistingTables.length, 1);
  assert.equal(kept.summary.warnings.length, 1);
  assert.deepEqual(kept.nextTables.map((t) => t.name), ["שולחן 5", "שולחן 6", "שולחן 10", "שולחן 99"]);

  const t5 = kept.nextTables.find((t) => t.id === 1);
  assert.equal(t5.subtitle, "משפחה");
  assert.deepEqual(t5.guestIds, [1]);
  assert.equal(t5.shape, "rect");

  const t6 = kept.nextTables.find((t) => t.name === "שולחן 6");
  assert.equal(t6.subtitle, "");
  assert.deepEqual(t6.guestIds, []);

  const t10 = kept.nextTables.find((t) => t.id === 2);
  assert.equal(t10.type, "knight");
  assert.equal(t10.shape, "knight");

  // With removeMissingTables=true, table 99 is removed and displaced count is reported
  const pruned = planAiSketchApply({ draftTables: safeDraft, existingTables, guests, removeMissingTables: true });
  assert.equal(pruned.summary.removedCount, 1);
  assert.equal(pruned.summary.displacedGuestsCount, 1);
  assert.deepEqual(pruned.nextTables.map((t) => t.name), ["שולחן 5", "שולחן 6", "שולחן 10"]);
});

check("analyzeDraftTables clears duplicate flag as soon as label is edited", () => {
  const res = analyzeDraftTables([
    { draftId: "1", label: "5", x: 100, y: 100, confidence: "high", chairMismatch: false },
    { draftId: "2", label: "6", x: 200, y: 100, confidence: "high", chairMismatch: false },
  ]);
  assert.equal(res.duplicates.length, 0);
  assert.equal(res.needsReviewIds.length, 0);
});

check("computeSmartBackgroundCrop and postProcessAiSketch suggest top crop only when outer toolbar margin exists", () => {
  // Sketch with top iPlan toolbar margin (hallBox.y = 136, fit.y = 51 -> safeTopY = 130 -> 17%)
  const withMargin = computeSmartBackgroundCrop({
    hallBox: { x: 101, y: 136, w: 650, h: 498 },
    fit: { x: 0, y: 51, w: 813, h: 666, scale: 0.997 },
    tables: [{ x: 707, y: 180, boxPx: { y0: 162 } }],
    decor: [],
    world: HALL_WORLD,
  });
  assert.deepEqual(withMargin, { top: 17, right: 0, bottom: 0, left: 0 });

  // Tightly cropped sketch (hallBox.y = 55, fit.y = 51 -> top === 0)
  const tight = computeSmartBackgroundCrop({
    hallBox: { x: 20, y: 55, w: 770, h: 650 },
    fit: { x: 0, y: 51, w: 813, h: 666, scale: 1 },
    tables: [{ x: 100, y: 100, boxPx: { y0: 82 } }],
    decor: [],
    world: HALL_WORLD,
  });
  assert.deepEqual(tight, { top: 0, right: 0, bottom: 0, left: 0 });

  // postProcessAiSketch exposes suggestedCrop
  const processed = postProcessAiSketch(
    {
      hall: { box_2d: [128, 125, 873, 923] },
      tables: [
        {
          label: "1",
          shape: "square",
          finish: "linen",
          rotation: 0,
          seats: 12,
          seatsSource: "text",
          chairsCounted: 12,
          confidence: "high",
          box_2d: [167, 845, 222, 890],
        },
      ],
      elements: [],
    },
    815,
    668
  );
  assert.equal(processed.suggestedCrop.top, 17);
  assert.equal(processed.suggestedCrop.left, 0);
  assert.equal(processed.suggestedCrop.right, 0);
  assert.equal(processed.suggestedCrop.bottom, 0);
});

console.log(`\nAI Hall Sketch checks: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
