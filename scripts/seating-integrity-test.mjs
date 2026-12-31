import assert from "node:assert/strict";
import {
  applyAssignGuest,
  applyMoveGuest,
  findDuplicateSeatings,
  formatGuestDisambiguator,
  getDuplicateGuestNameSet,
  mergeTableGuestIds3Way,
  normalizeGuestNameKey,
} from "../src/lib/seatingIntegrity.js";

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

const makeTables = () => [
  { id: 21, name: "שולחן 21", guestIds: [101, 102], reserveGuestIds: [102] },
  { id: 29, name: "שולחן 29", guestIds: [201], reserveGuestIds: [] },
  { id: 30, name: "שולחן 30", guestIds: [301], reserveGuestIds: [] },
];

// findDuplicateSeatings
check("clean tables report zero duplicate seatings", () => {
  assert.deepEqual(findDuplicateSeatings(makeTables()), []);
});

check("duplicate guest across two or three tables is reported with matching tables", () => {
  const tables = [
    { id: 21, name: "שולחן 21", guestIds: [101, 999] },
    { id: 29, name: "שולחן 29", guestIds: [201, 999] },
    { id: 30, name: "שולחן 30", guestIds: [999] },
  ];
  const dups = findDuplicateSeatings(tables);
  assert.equal(dups.length, 1);
  assert.equal(dups[0].guestId, 999);
  assert.deepEqual(dups[0].tableIds, [21, 29, 30]);
});

check("duplicate entry inside the same table is not misreported as multi-table duplication", () => {
  const tables = [{ id: 21, name: "שולחן 21", guestIds: [101, 101] }];
  assert.deepEqual(findDuplicateSeatings(tables), []);
});

// applyAssignGuest
check("assign adds guest to target table when unseated", () => {
  const res = applyAssignGuest(makeTables(), 29, 555);
  assert.equal(res.ok, true);
  assert.deepEqual(res.tables.find((t) => t.id === 29).guestIds, [201, 555]);
});

check("assign refuses duplicate on the same table", () => {
  const tables = makeTables();
  const res = applyAssignGuest(tables, 21, 101);
  assert.equal(res.ok, false);
  assert.equal(res.reason, "already_seated");
  assert.equal(res.existingTable.id, 21);
});

check("assign refuses guest already seated on another table", () => {
  const tables = makeTables();
  const res = applyAssignGuest(tables, 29, 101);
  assert.equal(res.ok, false);
  assert.equal(res.reason, "already_seated");
  assert.equal(res.existingTable.id, 21);
});

check("assign rejects invalid guest or table id", () => {
  assert.equal(applyAssignGuest(makeTables(), 21, NaN).ok, false);
  assert.equal(applyAssignGuest(makeTables(), 999, 555).reason, "invalid_table");
});

// applyMoveGuest
check("move transfers guest from source to target", () => {
  const res = applyMoveGuest(makeTables(), 21, 29, 101);
  assert.equal(res.ok, true);
  assert.equal(res.wasReserve, false);
  assert.deepEqual(res.tables.find((t) => t.id === 21).guestIds, [102]);
  assert.deepEqual(res.tables.find((t) => t.id === 29).guestIds, [201, 101]);
});

check("move preserves reserve status and clears it from source", () => {
  const res = applyMoveGuest(makeTables(), 21, 29, 102);
  assert.equal(res.ok, true);
  assert.equal(res.wasReserve, true);
  assert.deepEqual(res.tables.find((t) => t.id === 21).reserveGuestIds, []);
  assert.deepEqual(res.tables.find((t) => t.id === 29).reserveGuestIds, [102]);
});

check("move removes guest from ALL other tables if a ghost duplicate existed", () => {
  const tables = [
    { id: 21, name: "שולחן 21", guestIds: [101, 102], reserveGuestIds: [] },
    { id: 29, name: "שולחן 29", guestIds: [201], reserveGuestIds: [] },
    { id: 30, name: "שולחן 30", guestIds: [101, 301], reserveGuestIds: [101] },
  ];
  const res = applyMoveGuest(tables, 21, 29, 101);
  assert.equal(res.ok, true);
  assert.deepEqual(res.tables.find((t) => t.id === 21).guestIds, [102]);
  assert.deepEqual(res.tables.find((t) => t.id === 29).guestIds, [201, 101]);
  assert.deepEqual(res.tables.find((t) => t.id === 30).guestIds, [301]);
  assert.deepEqual(res.tables.find((t) => t.id === 30).reserveGuestIds, []);
  assert.deepEqual(findDuplicateSeatings(res.tables), []);
});

check("move refuses when guest is not in source table", () => {
  const res = applyMoveGuest(makeTables(), 21, 29, 777);
  assert.equal(res.ok, false);
  assert.equal(res.reason, "not_in_source");
});

check("move refuses when fromId === toId or guest already in target", () => {
  assert.equal(applyMoveGuest(makeTables(), 21, 21, 101).reason, "invalid_table");
  const dupTables = [
    { id: 21, name: "שולחן 21", guestIds: [101] },
    { id: 29, name: "שולחן 29", guestIds: [101] },
  ];
  assert.equal(applyMoveGuest(dupTables, 21, 29, 101).reason, "already_in_target");
});

// mergeTableGuestIds3Way
check("3-way merge keeps remote addition and applies local removal", () => {
  assert.deepEqual(mergeTableGuestIds3Way([10, 11], [11], [10, 11, 20]), [11, 20]);
});

check("3-way merge combines concurrent additions preserving remote order", () => {
  assert.deepEqual(mergeTableGuestIds3Way([10], [10, 30], [10, 20]), [10, 20, 30]);
});

check("3-way merge is idempotent on concurrent removals", () => {
  assert.deepEqual(mergeTableGuestIds3Way([10, 11, 12], [11, 12], [11]), [11]);
});

check("3-way merge deduplicates repeated IDs", () => {
  assert.deepEqual(mergeTableGuestIds3Way([10, 10], [10, 30, 30], [10, 20, 20]), [10, 20, 30]);
});

// getDuplicateGuestNameSet & formatGuestDisambiguator
check("detects duplicate guest names regardless of extra whitespace/case", () => {
  assert.equal(normalizeGuestNameKey("  בת   חן פוקס "), "בת חן פוקס");
  const guests = [
    { id: 1797784638456, name: "בת חן פוקס", category: "צד חתן - צבא", phone: "0587804788" },
    { id: 42, name: "בת חן  פוקס", category: "צד חתן - משפחה צד אבא", phone: "054-6644807" },
    { id: 99, name: "ישראל ישראלי", category: "חברים", phone: "050-1112222" },
  ];
  const dupSet = getDuplicateGuestNameSet(guests);
  assert.equal(dupSet.size, 1);
  assert.equal(dupSet.has("בת חן פוקס"), true);
  assert.equal(
    formatGuestDisambiguator(guests[0], dupSet),
    "צד חתן - צבא · טל׳ 4788"
  );
  assert.equal(
    formatGuestDisambiguator(guests[1], dupSet, { includeCategory: false }),
    "טל׳ 4807"
  );
  assert.equal(formatGuestDisambiguator(guests[2], dupSet), "");
});

console.log(`\nSeating integrity checks: ${passed} passed, 0 failed`);
