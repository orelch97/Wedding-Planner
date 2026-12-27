// GENERATED from src/lib by scripts/sync-functions-shared.mjs — edit the source, not this copy.
/* =========================================================================
 *  iplanSeatingPush.js — Pure diff & reconciliation engine for pushing
 *  Wedding Planner seating assignments to iPlan via the Chrome extension.
 * -------------------------------------------------------------------------
 *  No DOM, no Firebase — fully unit-testable in Node via:
 *    npm run test:iplan-seating
 * ====================================================================== */

import {
  phoneKeys,
  normalizeGuestName,
  normalizeGuestNameWithoutParens,
} from "./iplanSync.js";

export const SKIP_REASON_LABELS = {
  duplicate_iplan_phone: "טלפון כפול ב־iPlan",
  duplicate_our_guest: "כמה רשומות אצלנו מתאימות לאותה הזמנה ב־iPlan",
  ambiguous_name: "שם זהה מופיע יותר מפעם אחת ב־iPlan",
  unmatched_in_iplan: "לא נמצאה התאמה ב־iPlan",
  iplan_splitted: "הזמנה מפוצלת לכמה שולחנות ב־iPlan (דורש טיפול ידני)",
  missing_iplan_table: "מספר השולחן לא נמצא בסקיצה של iPlan",
};

function effectiveGuestSeats(guest) {
  const base = Math.max(1, Math.round(Number(guest?.seats) || 1));
  if (guest?.rsvp === "confirmed" && guest.attendingCount != null && Number(guest.attendingCount) > 0) {
    return Math.round(Number(guest.attendingCount));
  }
  return base;
}

/**
 * Extracts a single positive integer table number from labels like
 * "5", "שולחן 5", "#35", or "שולחן 36 (אבירים)".
 * Returns null if there are zero or multiple distinct numbers.
 */
export function extractTableNumber(name) {
  const str = String(name ?? "").trim();
  if (!str) return null;
  const nums = Array.from(new Set((str.match(/\d+/g) || []).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)));
  return nums.length === 1 ? nums[0] : null;
}

function addToMultiMap(map, key, value) {
  if (!key) return;
  let arr = map.get(key);
  if (!arr) {
    arr = [];
    map.set(key, arr);
  }
  if (!arr.includes(value)) arr.push(value);
}

function compareOps(a, b) {
  const order = { remove: 0, move: 1, assign: 2 };
  const byKind = (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
  if (byKind !== 0) return byKind;
  const ta = a.toTableNum ?? a.fromTableNum ?? 0;
  const tb = b.toTableNum ?? b.fromTableNum ?? 0;
  if (ta !== tb) return ta - tb;
  return String(a.guestName || a.iplanName || "").localeCompare(String(b.guestName || b.iplanName || ""), "he");
}

export function formatSeatingOpLabel(op) {
  if (!op) return "";
  const who = op.guestName || op.iplanName || `הזמנה ${op.invitationId}`;
  if (op.kind === "assign") return `שיבוץ ${who} ← שולחן ${op.toTableNum}`;
  if (op.kind === "move") return `העברה ${who}: שולחן ${op.fromTableNum} ← שולחן ${op.toTableNum}`;
  if (op.kind === "remove") return `הסרה ${who} משולחן ${op.fromTableNum}`;
  return who;
}

/**
 * Computes the minimal, safe push plan from Wedding Planner state -> iPlan.
 *
 * Defaults:
 * - Primary match key: normalized 9-digit phone(s).
 * - Secondary match key: exact unique normalized name (only when phone gave no match).
 * - Split iPlan invitations (`splitted` or >1 entries) are never auto-pushed.
 * - Removals are OFF by default (`includeRemovals: false`); guests seated only
 *   in iPlan are listed in `keptInIplan` instead of being removed.
 */
export function reconcileSeatingPush({
  guests = [],
  tables = [],
  iplanState,
  includeRemovals = false,
} = {}) {
  const iplanTables = Array.isArray(iplanState?.tables) ? iplanState.tables : [];
  const gridInvitations = Array.isArray(iplanState?.gridInvitations) ? iplanState.gridInvitations : [];
  const seatings = Array.isArray(iplanState?.seatings) ? iplanState.seatings : [];

  const iplanTableByNum = new Map();
  const iplanTableById = new Map();
  for (const t of iplanTables) {
    const num = Number(t.num);
    if (!Number.isFinite(num)) continue;
    const normalized = {
      num,
      tableId: String(t.tableId),
      shapeId: String(t.shapeId),
      seatsCount: Number(t.seatsCount) || 12,
      seatedCount: Number(t.seatedCount) || 0,
      name: String(t.name || ""),
    };
    iplanTableByNum.set(num, normalized);
    iplanTableById.set(normalized.tableId, normalized);
  }

  // Merge grid invitations (ID + phone) with seating status from filter_invitations.
  const invById = new Map();
  for (const g of gridInvitations) {
    const id = String(g.invitationId || "");
    if (!id) continue;
    invById.set(id, {
      invitationId: id,
      name: String(g.name || ""),
      invited: Number(g.invited) || 1,
      phones: Array.isArray(g.phones) ? g.phones : [],
      neededSeats: Number(g.invited) || 1,
      seated: false,
      splitted: false,
      entries: [],
    });
  }
  for (const s of seatings) {
    const id = String(s.invitationId || "");
    if (!id) continue;
    const prev = invById.get(id) || {
      invitationId: id,
      name: String(s.name || ""),
      invited: Number(s.neededSeats) || 1,
      phones: [],
      neededSeats: Number(s.neededSeats) || 1,
      seated: false,
      splitted: false,
      entries: [],
    };
    invById.set(id, {
      ...prev,
      name: prev.name || String(s.name || ""),
      neededSeats: Number(s.neededSeats) || prev.neededSeats || 1,
      seated: Boolean(s.seated),
      splitted: Boolean(s.splitted),
      entries: Array.isArray(s.entries) ? s.entries : [],
    });
  }

  const invByPhone = new Map();
  const invByName = new Map();
  const invByNameNoParens = new Map();

  for (const inv of invById.values()) {
    const seenPhones = new Set();
    for (const rawPhone of inv.phones) {
      for (const pk of phoneKeys(rawPhone)) {
        if (!seenPhones.has(pk)) {
          seenPhones.add(pk);
          addToMultiMap(invByPhone, pk, inv.invitationId);
        }
      }
    }
    addToMultiMap(invByName, normalizeGuestName(inv.name), inv.invitationId);
    addToMultiMap(invByNameNoParens, normalizeGuestNameWithoutParens(inv.name), inv.invitationId);
  }

  const ourTableByGuestId = new Map();
  for (const t of tables) {
    for (const gid of t.guestIds || []) {
      if (!ourTableByGuestId.has(gid)) {
        ourTableByGuestId.set(gid, t);
      }
    }
  }

  // Track uniqueness of Wedding Planner names for fallback matching.
  const ourNameCount = new Map();
  const ourNameNoParensCount = new Map();
  for (const g of guests) {
    const n1 = normalizeGuestName(g.name);
    const n2 = normalizeGuestNameWithoutParens(g.name);
    if (n1) ourNameCount.set(n1, (ourNameCount.get(n1) || 0) + 1);
    if (n2) ourNameNoParensCount.set(n2, (ourNameNoParensCount.get(n2) || 0) + 1);
  }

  function resolveMatch(guest) {
    const pks = phoneKeys(guest.phone);
    if (pks.length > 0) {
      const candidateIds = new Set();
      let hadDuplicatePhone = false;
      for (const pk of pks) {
        const ids = invByPhone.get(pk) || [];
        if (ids.length > 1) hadDuplicatePhone = true;
        for (const id of ids) candidateIds.add(id);
      }
      if (hadDuplicatePhone) return { reason: "duplicate_iplan_phone" };
      if (candidateIds.size > 1) return { reason: "duplicate_iplan_phone" };
      if (candidateIds.size === 1) {
        return { invitationId: Array.from(candidateIds)[0], matchedBy: "phone" };
      }
    }

    const n1 = normalizeGuestName(guest.name);
    if (n1 && ourNameCount.get(n1) === 1) {
      const ids = invByName.get(n1) || [];
      if (ids.length === 1) return { invitationId: ids[0], matchedBy: "name" };
      if (ids.length > 1) return { reason: "ambiguous_name" };
    }

    const n2 = normalizeGuestNameWithoutParens(guest.name);
    if (n2 && n2 !== n1 && ourNameNoParensCount.get(n2) === 1) {
      const ids = invByNameNoParens.get(n2) || [];
      if (ids.length === 1) return { invitationId: ids[0], matchedBy: "name_no_parens" };
      if (ids.length > 1) return { reason: "ambiguous_name" };
    }

    return { reason: "unmatched_in_iplan" };
  }

  // First pass: resolve matches for all Wedding Planner guests and detect duplicates.
  const matchedGuestsByInvId = new Map();
  const guestMatchInfo = new Map();
  const skipped = [];

  for (const guest of guests) {
    const ourTable = ourTableByGuestId.get(guest.id) || null;
    const match = resolveMatch(guest);
    guestMatchInfo.set(guest.id, { guest, ourTable, match });
    if (match.invitationId) {
      addToMultiMap(matchedGuestsByInvId, match.invitationId, guest.id);
    } else if (ourTable) {
      skipped.push({
        guestId: guest.id,
        guestName: guest.name,
        ourTableName: ourTable.name,
        reason: match.reason,
        reasonLabel: SKIP_REASON_LABELS[match.reason] || match.reason,
      });
    }
  }

  const assigns = [];
  const moves = [];
  const removes = [];
  const unchanged = [];
  const keptInIplan = [];
  const handledInvIds = new Set();

  for (const [invId, gIds] of matchedGuestsByInvId.entries()) {
    const inv = invById.get(invId);
    if (!inv) continue;

    if (gIds.length > 1) {
      handledInvIds.add(invId);
      const anySeatedHere = gIds.some((gid) => ourTableByGuestId.has(gid));
      if (anySeatedHere || inv.seated) {
        for (const gid of gIds) {
          const info = guestMatchInfo.get(gid);
          skipped.push({
            guestId: gid,
            guestName: info.guest.name,
            invitationId: invId,
            iplanName: inv.name,
            ourTableName: info.ourTable?.name || "",
            reason: "duplicate_our_guest",
            reasonLabel: SKIP_REASON_LABELS.duplicate_our_guest,
          });
        }
      }
      continue;
    }

    const gid = gIds[0];
    const { guest, ourTable } = guestMatchInfo.get(gid);
    const seatedEntries = inv.entries.filter((e) => e.seated && e.tableNum != null);
    const isSplitted = inv.splitted || seatedEntries.length > 1;
    const currentEntry = seatedEntries[0] || null;
    const currentTableNum = currentEntry ? Number(currentEntry.tableNum) : null;
    const currentTable = currentTableNum != null ? iplanTableByNum.get(currentTableNum) : null;
    const guestSeats = effectiveGuestSeats(guest);

    if (ourTable) {
      handledInvIds.add(invId);
      if (isSplitted) {
        skipped.push({
          guestId: guest.id,
          guestName: guest.name,
          invitationId: invId,
          iplanName: inv.name,
          ourTableName: ourTable.name,
          reason: "iplan_splitted",
          reasonLabel: SKIP_REASON_LABELS.iplan_splitted,
        });
        continue;
      }

      const targetNum = extractTableNumber(ourTable.name);
      const targetTable = targetNum != null ? iplanTableByNum.get(targetNum) : null;
      if (!targetTable) {
        skipped.push({
          guestId: guest.id,
          guestName: guest.name,
          invitationId: invId,
          iplanName: inv.name,
          ourTableName: ourTable.name,
          reason: "missing_iplan_table",
          reasonLabel: SKIP_REASON_LABELS.missing_iplan_table,
        });
        continue;
      }

      if (currentTableNum === targetTable.num) {
        unchanged.push({
          guestId: guest.id,
          guestName: guest.name,
          invitationId: invId,
          tableNum: targetTable.num,
          seats: guestSeats,
        });
      } else if (currentTableNum == null) {
        const reusableSeatingId = inv.entries.find((e) => e.tableSeatingId)?.tableSeatingId || null;
        assigns.push({
          kind: "assign",
          guestId: guest.id,
          guestName: guest.name,
          invitationId: invId,
          iplanName: inv.name,
          toTableNum: targetTable.num,
          toTableId: targetTable.tableId,
          toShapeId: targetTable.shapeId,
          seats: guestSeats,
          iplanNeededSeats: inv.neededSeats,
          existingTableSeatingId: reusableSeatingId,
        });
      } else {
        if (!currentEntry?.tableSeatingId || !currentTable) {
          skipped.push({
            guestId: guest.id,
            guestName: guest.name,
            invitationId: invId,
            iplanName: inv.name,
            ourTableName: ourTable.name,
            reason: "missing_iplan_table",
            reasonLabel: SKIP_REASON_LABELS.missing_iplan_table,
          });
          continue;
        }
        moves.push({
          kind: "move",
          guestId: guest.id,
          guestName: guest.name,
          invitationId: invId,
          iplanName: inv.name,
          fromTableNum: currentTable.num,
          fromTableId: currentTable.tableId,
          fromTableSeatingId: currentEntry.tableSeatingId,
          toTableNum: targetTable.num,
          toTableId: targetTable.tableId,
          toShapeId: targetTable.shapeId,
          seats: guestSeats,
          iplanNeededSeats: inv.neededSeats,
        });
      }
      continue;
    }

    // Guest is NOT seated in Wedding Planner, but IS seated in iPlan.
    if (inv.seated && currentEntry && currentTable) {
      handledInvIds.add(invId);
      if (isSplitted) {
        skipped.push({
          guestId: guest.id,
          guestName: guest.name,
          invitationId: invId,
          iplanName: inv.name,
          ourTableName: "",
          reason: "iplan_splitted",
          reasonLabel: SKIP_REASON_LABELS.iplan_splitted,
        });
        continue;
      }
      const record = {
        kind: "remove",
        guestId: guest.id,
        guestName: guest.name,
        invitationId: invId,
        iplanName: inv.name,
        fromTableNum: currentTable.num,
        fromTableId: currentTable.tableId,
        fromTableSeatingId: currentEntry.tableSeatingId,
        seats: inv.neededSeats,
        iplanNeededSeats: inv.neededSeats,
        matched: true,
      };
      if (includeRemovals && currentEntry.tableSeatingId) removes.push(record);
      else keptInIplan.push(record);
    }
  }

  // Also capture invitations seated ONLY in iPlan (not matched to any guest in Wedding Planner).
  for (const inv of invById.values()) {
    if (handledInvIds.has(inv.invitationId) || !inv.seated) continue;
    const seatedEntries = inv.entries.filter((e) => e.seated && e.tableNum != null);
    if (seatedEntries.length === 0) continue;
    const isSplitted = inv.splitted || seatedEntries.length > 1;
    if (isSplitted) continue;
    const currentEntry = seatedEntries[0];
    const currentTable = iplanTableByNum.get(Number(currentEntry.tableNum));
    if (!currentTable) continue;
    const record = {
      kind: "remove",
      guestId: null,
      guestName: "",
      invitationId: inv.invitationId,
      iplanName: inv.name,
      fromTableNum: currentTable.num,
      fromTableId: currentTable.tableId,
      fromTableSeatingId: currentEntry.tableSeatingId,
      seats: inv.neededSeats,
      iplanNeededSeats: inv.neededSeats,
      matched: false,
    };
    if (includeRemovals && currentEntry.tableSeatingId) removes.push(record);
    else keptInIplan.push(record);
  }

  const operations = [...removes, ...moves, ...assigns].sort(compareOps);

  // Project final seat occupancy per table using iPlan's current seated counts.
  const projectedByNum = new Map();
  for (const t of iplanTableByNum.values()) {
    projectedByNum.set(t.num, t.seatedCount);
  }
  for (const op of operations) {
    const deltaSeats = Math.max(1, Number(op.iplanNeededSeats || op.seats) || 1);
    if (op.kind === "remove" || op.kind === "move") {
      projectedByNum.set(op.fromTableNum, Math.max(0, (projectedByNum.get(op.fromTableNum) || 0) - deltaSeats));
    }
    if (op.kind === "assign" || op.kind === "move") {
      projectedByNum.set(op.toTableNum, (projectedByNum.get(op.toTableNum) || 0) + deltaSeats);
    }
  }

  const capacityWarnings = [];
  for (const t of iplanTableByNum.values()) {
    const projectedSeats = projectedByNum.get(t.num) || 0;
    if (projectedSeats > t.seatsCount) {
      capacityWarnings.push({
        tableNum: t.num,
        seatsCount: t.seatsCount,
        currentSeats: t.seatedCount,
        projectedSeats,
        overflow: projectedSeats - t.seatsCount,
      });
    }
  }
  capacityWarnings.sort((a, b) => a.tableNum - b.tableNum);

  return {
    operations,
    assigns,
    moves,
    removes,
    unchanged,
    keptInIplan,
    skipped,
    capacityWarnings,
    stats: {
      totalOperations: operations.length,
      assignCount: assigns.length,
      moveCount: moves.length,
      removeCount: removes.length,
      unchangedCount: unchanged.length,
      keptInIplanCount: keptInIplan.length,
      skippedCount: skipped.length,
      capacityWarningCount: capacityWarnings.length,
    },
  };
}
