import assert from "node:assert/strict";
import { ENTITIES } from "../src/lib/entityMap.js";
import {
  HALL_WORLD,
  IPLAN_SEED_TABLES,
  compareTablesByOrder,
  computeBackgroundClipRect,
  computeFallbackAutoCrop,
  getChairSlots,
  getTableCapacity,
  normalizeBackgroundCrop,
  normalizeHallLayout,
  normalizeTableFinish,
  normalizeTableRotation,
  normalizeTableShape,
  planIplanHallSeed,
  planTableSwap,
} from "../src/lib/hallLayout.js";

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

console.log("\nHall Layout & Table Geometry Tests\n");

check("IPLAN_SEED_TABLES contains all 36 unique tables numbered 5-40", () => {
  assert.equal(IPLAN_SEED_TABLES.length, 36);
  const nums = IPLAN_SEED_TABLES.map((t) => t.num).sort((a, b) => a - b);
  for (let n = 5; n <= 40; n++) {
    assert.ok(nums.includes(n), `missing table ${n}`);
  }
  const knights = IPLAN_SEED_TABLES.filter((t) => t.shape === "knight").map((t) => t.num).sort((a, b) => a - b);
  assert.deepEqual(knights, [35, 36]);
});

check("normalizeTableShape enforces invariant shape === 'knight' <=> type === 'knight'", () => {
  assert.equal(normalizeTableShape("round", "knight"), "knight");
  assert.equal(normalizeTableShape("knight", "standard"), "knight");
  assert.equal(normalizeTableShape("rect", "standard"), "rect");
  assert.equal(normalizeTableShape("unknown", "standard"), "square");
  assert.equal(normalizeTableFinish("wood"), "wood");
  assert.equal(normalizeTableFinish("other"), "linen");
  assert.equal(normalizeTableRotation(450), 90);
  assert.equal(normalizeTableRotation(-90), 270);
  assert.equal(normalizeTableRotation("bad"), 0);
});

check("normalizeHallLayout applies safe defaults and clamps opacity/world bounds", () => {
  const def = normalizeHallLayout(null);
  assert.equal(def.enabled, false);
  assert.deepEqual(def.world, HALL_WORLD);
  assert.equal(def.backgroundOpacity, 0.55);
  assert.deepEqual(def.decor, []);

  const custom = normalizeHallLayout({
    enabled: true,
    backgroundOpacity: 5,
    backgroundUrl: "https://example.com/sketch.png",
    decor: [{ id: "d1", kind: "bar", label: "בר", x: 400, y: 380, w: 90, h: 60, rot: 90 }],
  });
  assert.equal(custom.enabled, true);
  assert.equal(custom.backgroundOpacity, 1);
  assert.equal(custom.decor.length, 1);
  assert.equal(custom.decor[0].rot, 90);
});

check("getChairSlots generates exact seat counts for all 4 shapes and custom capacities", () => {
  assert.equal(getChairSlots("round", 12).length, 12);
  assert.equal(getChairSlots("round", 10).length, 10);
  assert.equal(getChairSlots("square", 12).length, 12);
  assert.equal(getChairSlots("square", 10).length, 10);
  assert.equal(getChairSlots("square", 14).length, 14);
  assert.equal(getChairSlots("rect", 12).length, 12);
  assert.equal(getChairSlots("rect", 16).length, 16);
  assert.equal(getChairSlots("knight", 24).length, 24);
  assert.equal(getChairSlots("knight", 20).length, 20);
  assert.equal(getChairSlots("knight", 18).length, 18);
  assert.equal(getTableCapacity({ type: "standard", capacity: 10 }), 10);
  assert.equal(getTableCapacity({ type: "standard", capacity: null }), 12);
  assert.equal(getTableCapacity({ type: "knight", capacity: null }), 24);
  assert.equal(getTableCapacity({ type: "knight", capacity: 20 }), 20);
  assert.equal(getTableCapacity("knight"), 24);
  assert.equal(getTableCapacity("standard"), 12);
  assert.equal(getTableCapacity({ type: "standard", capacity: 99 }), 12);
});

check("ENTITIES.tables roundtrips all hall map, reserveGuestIds, and custom capacity fields safely", () => {
  const doc = ENTITIES.tables.toDoc({
    id: 5,
    name: "שולחן 5",
    subtitle: "חברים",
    type: "standard",
    guestIds: [1, 2, 2],
    reserveGuestIds: [2, 999, 2],
    capacity: 14,
    x: 560.4,
    y: 545.6,
    rotation: 45,
    shape: "rect",
    finish: "wood",
  });
  assert.deepEqual(doc.guestIds, [1, 2]);
  assert.deepEqual(doc.reserveGuestIds, [2]);
  assert.equal(doc.capacity, 14);
  assert.equal(doc.x, 560);
  assert.equal(doc.y, 546);
  assert.equal(doc.rotation, 45);
  assert.equal(doc.shape, "rect");
  assert.equal(doc.finish, "wood");
  assert.deepEqual(ENTITIES.tables.fromDoc(doc), doc);

  // Legacy table without map fields stays backward-compatible
  const legacy = ENTITIES.tables.fromDoc({ id: 1, name: "שולחן 1", type: "standard", guestIds: [] });
  assert.equal(legacy.x, null);
  assert.equal(legacy.y, null);
  assert.equal(legacy.rotation, 0);
  assert.equal(legacy.shape, "square");
  assert.equal(legacy.finish, "linen");

  // Knight shape promotes type to knight
  const promoted = ENTITIES.tables.toDoc({ id: 35, name: "35", type: "standard", shape: "knight", guestIds: [] });
  assert.equal(promoted.type, "knight");
  assert.equal(promoted.shape, "knight");
});

check("planIplanHallSeed is idempotent, matches flexibly, preserves guestIds/subtitle, and protects occupied knight tables", () => {
  const guests = [
    { id: 1, name: "אורח 1", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 2, name: "אורח 2", seats: 14, rsvp: "confirmed", attendingCount: 14 },
  ];
  const existingTables = [
    { id: 100, name: "5", subtitle: "שולחן משפחה", type: "standard", guestIds: [1] },
    { id: 101, name: "שולחן 12", subtitle: "אבירים זמני", type: "knight", guestIds: [2] }, // >12 seats -> must NOT shrink!
  ];

  const plan = planIplanHallSeed({ tables: existingTables, guests });
  assert.equal(plan.updatedCount, 2);
  assert.equal(plan.createdCount, 34);
  assert.equal(plan.preservedGuestsCount, 2);
  assert.equal(plan.nextTables.length, 36);
  assert.equal(plan.warnings.length, 1);

  const t5 = plan.nextTables.find((t) => t.id === 100);
  assert.equal(t5.name, "5");
  assert.equal(t5.subtitle, "שולחן משפחה");
  assert.deepEqual(t5.guestIds, [1]);
  assert.equal(t5.shape, "rect");
  assert.equal(t5.finish, "wood");
  assert.equal(t5.x, 560);
  assert.equal(t5.y, 545);

  const t12 = plan.nextTables.find((t) => t.id === 101);
  assert.equal(t12.type, "knight");
  assert.equal(t12.shape, "knight");
  assert.deepEqual(t12.guestIds, [2]);

  // Running again is idempotent (0 created, 36 updated)
  const second = planIplanHallSeed({ tables: plan.nextTables, guests });
  assert.equal(second.createdCount, 0);
  assert.equal(second.updatedCount, 36);
  assert.equal(second.nextTables.length, 36);

  // Tables returned by planIplanHallSeed are strictly sorted 5..40
  const nums = plan.nextTables.map((t) => Number(String(t.name).match(/\d+/)?.[0]));
  assert.deepEqual(
    nums,
    Array.from({ length: 36 }, (_, i) => i + 5)
  );
});

check("compareTablesByOrder sorts numbered tables numerically ascending before named tables", () => {
  const input = [
    { id: 1, name: "שולחן 19" },
    { id: 2, name: "שולחן אבירים" },
    { id: 3, name: "שולחן 5" },
    { id: 4, name: "שולחן 10" },
    { id: 5, name: "שולחן VIP" },
    { id: 6, name: "שולחן 6" },
  ];
  const sorted = [...input].sort(compareTablesByOrder).map((t) => t.name);
  assert.deepEqual(sorted, [
    "שולחן 5",
    "שולחן 6",
    "שולחן 10",
    "שולחן 19",
    "שולחן אבירים",
    "שולחן VIP",
  ]);
});

check("normalizeBackgroundCrop, computeBackgroundClipRect, and computeFallbackAutoCrop behave deterministically", () => {
  assert.equal(normalizeBackgroundCrop(null), null);
  assert.equal(normalizeBackgroundCrop("bad"), null);
  assert.equal(normalizeBackgroundCrop([1, 2]), null);
  assert.deepEqual(normalizeBackgroundCrop({ top: 14.4, right: -5, bottom: 80, left: 40 }), {
    top: 14,
    right: 0,
    bottom: 35,
    left: 35,
  });
  // Verify sum cap left+right<=60 and top+bottom<=60
  assert.deepEqual(normalizeBackgroundCrop({ top: 35, bottom: 35, left: 35, right: 35 }), {
    top: 35,
    right: 25,
    bottom: 25,
    left: 35,
  });

  const noCrop = computeBackgroundClipRect(null, HALL_WORLD);
  assert.equal(noCrop.hasCrop, false);
  assert.equal(noCrop.x, 0);
  assert.equal(noCrop.y, 0);
  assert.equal(noCrop.w, HALL_WORLD.width);
  assert.equal(noCrop.h, HALL_WORLD.height);

  const topCrop = computeBackgroundClipRect({ top: 17, right: 0, bottom: 0, left: 0 }, HALL_WORLD);
  assert.equal(topCrop.hasCrop, true);
  assert.equal(Math.round(topCrop.y), Math.round(0.17 * HALL_WORLD.height));
  assert.equal(topCrop.w, HALL_WORLD.width);

  // Fallback requires >=4 tables
  assert.deepEqual(computeFallbackAutoCrop({ placedTables: [{ x: 100, y: 200 }] }), {
    top: 0, right: 0, bottom: 0, left: 0,
  });
  // 4 tables starting at y=180 -> safeTopY = 180-26-26 = 128 -> ~17%
  const fallback = computeFallbackAutoCrop({
    placedTables: [
      { x: 100, y: 180, shape: "square", rotation: 0 },
      { x: 200, y: 180, shape: "square", rotation: 0 },
      { x: 300, y: 180, shape: "square", rotation: 0 },
      { x: 400, y: 180, shape: "square", rotation: 0 },
    ],
    world: HALL_WORLD,
  });
  assert.equal(fallback.top, 17);
  assert.equal(fallback.left, 0);
  assert.equal(fallback.right, 0);
  assert.equal(fallback.bottom, 0);

  // Tightly cropped top -> 0
  assert.deepEqual(
    computeFallbackAutoCrop({
      placedTables: [
        { x: 100, y: 80, shape: "square", rotation: 0 },
        { x: 200, y: 80, shape: "square", rotation: 0 },
        { x: 300, y: 80, shape: "square", rotation: 0 },
        { x: 400, y: 80, shape: "square", rotation: 0 },
      ],
      world: HALL_WORLD,
    }),
    { top: 0, right: 0, bottom: 0, left: 0 }
  );

  // normalizeHallLayout preserves null vs explicit crop object
  assert.equal(normalizeHallLayout({}).backgroundCrop, null);
  assert.deepEqual(
    normalizeHallLayout({ backgroundCrop: { top: 14, right: 0, bottom: 0, left: 0 } }).backgroundCrop,
    { top: 14, right: 0, bottom: 0, left: 0 }
  );
  assert.deepEqual(
    normalizeHallLayout({ backgroundCrop: { top: 0, right: 0, bottom: 0, left: 0 } }).backgroundCrop,
    { top: 0, right: 0, bottom: 0, left: 0 }
  );
});

check("planTableSwap swaps guestIds, reserveGuestIds, and optionally subtitles while checking capacity", () => {
  const guests = [
    { id: 1, name: "משפחה א", seats: 6, rsvp: "confirmed", attendingCount: 6 },
    { id: 2, name: "זוג רזרבה", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 3, name: "קבוצה גדולה", seats: 12, rsvp: "confirmed", attendingCount: 12 },
  ];
  const tables = [
    { id: 1, name: "שולחן 1", subtitle: "כלה", type: "standard", capacity: 10, guestIds: [1, 2], reserveGuestIds: [2], x: 100, y: 200 },
    { id: 2, name: "שולחן 2", subtitle: "חתן", type: "standard", capacity: 12, guestIds: [3], reserveGuestIds: [], x: 300, y: 200 },
  ];

  // Overflow detected when moving 12 seats into cap 10
  const overflow = planTableSwap({ tables, guests, sourceId: 1, targetId: 2, swapSubtitles: true });
  assert.equal(overflow.ok, true);
  assert.equal(overflow.hasOverflow, true);
  assert.equal(overflow.warnings.length, 1);
  const t1 = overflow.nextTables.find((t) => t.id === 1);
  const t2 = overflow.nextTables.find((t) => t.id === 2);
  assert.deepEqual(t1.guestIds, [3]);
  assert.deepEqual(t1.reserveGuestIds, []);
  assert.equal(t1.subtitle, "חתן");
  assert.equal(t1.x, 100); // geometry untouched
  assert.equal(t1.capacity, 10);
  assert.deepEqual(t2.guestIds, [1, 2]);
  assert.deepEqual(t2.reserveGuestIds, [2]);
  assert.equal(t2.subtitle, "כלה");

  // Without swapping subtitles
  const keepSub = planTableSwap({ tables, guests, sourceId: 1, targetId: 2, swapSubtitles: false });
  assert.equal(keepSub.nextTables.find((t) => t.id === 1).subtitle, "כלה");
  assert.equal(keepSub.nextTables.find((t) => t.id === 2).subtitle, "חתן");

  // Invalid same-table swap rejected
  assert.equal(planTableSwap({ tables, guests, sourceId: 1, targetId: 1 }).ok, false);
});

console.log(`\nHall layout checks: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
