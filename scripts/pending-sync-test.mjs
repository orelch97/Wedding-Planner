import { computePending, isPendingEmpty, mergeRow, reapplyPending } from "../src/lib/pendingSync.js";

let passed = 0;
let failed = 0;
function check(label, ok) {
  if (ok) passed += 1;
  else {
    failed += 1;
    console.error(`FAIL: ${label}`);
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const guest = (id, patch = {}) => ({ id, name: `g${id}`, phone: "", category: "", seats: 1, rsvp: "pending", _version: 1, ...patch });

// computePending
{
  const base = new Map([[1, guest(1)], [2, guest(2)], [3, guest(3)]]);
  const rows = [guest(1), guest(2, { name: "renamed" }), guest(4, { _version: 0 })];
  const pending = computePending("guests", rows, new Set([1, 2, 3]), base);
  check("edited row is pending", pending.upserts.some((u) => u.row.id === 2 && u.base.name === "g2"));
  check("new row is pending with no base", pending.upserts.some((u) => u.row.id === 4 && u.base === null));
  check("unchanged row is not pending", !pending.upserts.some((u) => u.row.id === 1));
  check("removed row is pending", eq(pending.removes.map((r) => r.id), [3]));
  check("clean dataset is empty", isPendingEmpty(computePending("guests", [guest(1)], new Set([1]), new Map([[1, guest(1)]]))));
  check("_version alone is not a change", isPendingEmpty(computePending("guests", [guest(1, { _version: 9 })], new Set([1]), new Map([[1, guest(1)]]))));
  check("vendor ids compare as strings", isPendingEmpty(computePending("vendors", [{ id: "a", name: "x" }], new Set(["a"]), new Map([["a", { id: "a", name: "x" }]]))));
}

// mergeRow
{
  const base = guest(1, { _version: 3 });
  const local = guest(1, { name: "local name", _version: 3 });
  const remoteOther = guest(1, { phone: "050", _version: 4 });
  const merged = mergeRow("guests", local, base, remoteOther);
  check("disjoint edits merge", merged && merged.name === "local name" && merged.phone === "050" && merged._version === 4);
  const remoteSame = guest(1, { name: "other name", _version: 4 });
  check("same field changed both ways conflicts", mergeRow("guests", local, base, remoteSame) === null);
  const remoteEqual = guest(1, { name: "local name", _version: 4 });
  check("same value on both sides is not a conflict", mergeRow("guests", local, base, remoteEqual)?.name === "local name");
}

// reapplyPending
{
  const remote = [guest(1, { _version: 2 }), guest(2, { _version: 5 }), guest(3, { _version: 1 }), guest(5, { _version: 2 })];
  const pending = {
    upserts: [
      { row: guest(1, { name: "edit while offline", _version: 2 }), base: guest(1, { _version: 2 }) },
      { row: guest(2, { name: "late edit", _version: 4 }), base: guest(2, { _version: 4 }) },
      { row: guest(9, { name: "never uploaded", _version: 0 }), base: null },
      { row: guest(5, { phone: "052", _version: 1 }), base: guest(5, { _version: 1 }) },
    ],
    removes: [{ id: 3, base: guest(3, { _version: 1 }) }],
  };
  remote[1] = guest(2, { name: "changed elsewhere", _version: 5 });
  remote[3] = guest(5, { category: "family", _version: 2 });
  const result = reapplyPending("guests", remote, pending);
  const byId = new Map(result.rows.map((row) => [row.id, row]));
  check("unchanged-remotely edit is re-applied", byId.get(1).name === "edit while offline");
  check("conflicting edit keeps the cloud value", byId.get(2).name === "changed elsewhere");
  check("conflict is reported", result.conflicts.length === 1 && result.conflicts[0].row.id === 2);
  check("never-uploaded row comes back", byId.get(9)?.name === "never uploaded");
  check("disjoint edit merges on reload", byId.get(5).phone === "052" && byId.get(5).category === "family");
  check("pending delete is re-applied", !byId.has(3));
  check("applied count", result.applied === 4);
  check("input rows untouched", remote.length === 4 && remote[0].name === "g1");
  const already = reapplyPending("guests", [guest(1, { name: "x", _version: 3 })], { upserts: [{ row: guest(1, { name: "x" }), base: guest(1) }], removes: [] });
  check("change that already reached the cloud is a no-op", already.applied === 0 && !already.conflicts.length);
  const gone = reapplyPending("guests", [], { upserts: [{ row: guest(1, { name: "x" }), base: guest(1) }], removes: [] });
  check("edit to a record deleted elsewhere is a conflict", gone.conflicts[0]?.reason === "deleted" && !gone.rows.length);
  const editedThenDeleted = reapplyPending("guests", [guest(3, { name: "edited elsewhere", _version: 2 })], { upserts: [], removes: [{ id: 3, base: guest(3) }] });
  check("delete of a record edited elsewhere is kept as a conflict", editedThenDeleted.rows.length === 1 && editedThenDeleted.conflicts.length === 1);
  check("empty journal is a no-op", eq(reapplyPending("guests", remote, null).rows, remote));
}

// tables 3-way set merge
{
  const table = (id, patch = {}) => ({
    id,
    name: `שולחן ${id}`,
    subtitle: "",
    type: "standard",
    guestIds: [],
    reserveGuestIds: [],
    capacity: null,
    x: 100,
    y: 100,
    rotation: 0,
    shape: "square",
    finish: "linen",
    _version: 1,
    ...patch,
  });

  const base = table(21, { guestIds: [10, 11], reserveGuestIds: [10], _version: 5 });
  const localRemoved = table(21, { guestIds: [11], reserveGuestIds: [], _version: 5 });
  const remoteAdded = table(21, { guestIds: [10, 11, 20], reserveGuestIds: [10], _version: 6 });
  const mergedRemoveAdd = mergeRow("tables", localRemoved, base, remoteAdded);
  check(
    "tables 3-way merge keeps remote addition and applies local removal",
    mergedRemoveAdd && eq(mergedRemoveAdd.guestIds, [11, 20]) && eq(mergedRemoveAdd.reserveGuestIds, []) && mergedRemoveAdd._version === 6
  );

  const localAdded = table(21, { guestIds: [10, 11, 30], reserveGuestIds: [10, 30], _version: 5 });
  const remoteRemoved = table(21, { guestIds: [11], reserveGuestIds: [], _version: 6 });
  const mergedAddRemove = mergeRow("tables", localAdded, base, remoteRemoved);
  check(
    "tables 3-way merge keeps local addition and applies remote removal",
    mergedAddRemove && eq(mergedAddRemove.guestIds, [11, 30]) && eq(mergedAddRemove.reserveGuestIds, [30])
  );

  const localRes = table(21, { guestIds: [10, 11, 12], reserveGuestIds: [11], _version: 5 });
  const remoteRes = table(21, { guestIds: [11, 12], reserveGuestIds: [12], _version: 6 });
  const mergedRes = mergeRow("tables", localRes, table(21, { guestIds: [10, 11, 12], reserveGuestIds: [], _version: 5 }), remoteRes);
  check(
    "tables 3-way merge merges reserveGuestIds concurrently and drops removed guests",
    mergedRes && eq(mergedRes.guestIds, [11, 12]) && eq(mergedRes.reserveGuestIds, [12, 11])
  );

  const localRenamed = table(21, { name: "שולחן א", _version: 5 });
  const remoteRenamed = table(21, { name: "שולחן ב", _version: 6 });
  check("tables scalar field conflict still returns null", mergeRow("tables", localRenamed, base, remoteRenamed) === null);

  const reloaded = reapplyPending("tables", [remoteAdded], {
    upserts: [{ row: localRemoved, base }],
    removes: [],
  });
  check(
    "reapplyPending merges concurrent tables guestIds without conflicts",
    reloaded.applied === 1 && reloaded.conflicts.length === 0 && eq(reloaded.rows[0].guestIds, [11, 20])
  );
}

console.log(`Pending sync checks: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
