// GENERATED from src/lib by scripts/sync-functions-shared.mjs — edit the source, not this copy.
/* =========================================================================
 *  iplanSeatingPush.js — Pure diff, reconciliation & exact parity audit
 *  engine for Wedding Planner <-> iPlan seating assignments.
 * -------------------------------------------------------------------------
 *  No DOM, no Firebase, no Node crypto — runs identically in browser &
 *  Cloud Functions, unit-testable via:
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
  dangling_guest_id: "רשומה מחוקה או חסרה עדיין משובצת בשולחן",
};

export const DISCREPANCY_KIND_LABELS = {
  missing_in_iplan: "חסר ב־iPlan",
  wrong_table: "שולחן שונה",
  extra_in_iplan: "עודף ב־iPlan",
  seat_mismatch: "הפרש כיסאות",
  unconfirmed_seated: "ללא אישור הגעה",
  duplicate_our_seating: "שיבוץ כפול אצלנו",
  duplicate_table_number: "מספר שולחן כפול",
  table_capacity_mismatch: "אי־התאמה בקיבולת שולחן",
  table_total_mismatch: "פער בסך כיסאות השולחן",
  reserve_mismatch: "אי־התאמה בסימון רזרבה",
  unverifiable: "דורש בדיקה ידנית",
};

function parseSeatCount(value, fallback = 1) {
  if (value !== null && value !== undefined && value !== "") {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) return Math.round(n);
  }
  return fallback;
}

function effectiveGuestSeats(guest) {
  const base = Math.max(1, Math.round(Number(guest?.seats) || 1));
  if (guest?.rsvp === "confirmed" && guest.attendingCount != null && Number(guest.attendingCount) > 0) {
    return Math.round(Number(guest.attendingCount));
  }
  return base;
}

function ourTableCapacity(table) {
  const raw = table?.capacity;
  if (raw != null && raw !== "") {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 2 && n <= 48) return n;
  }
  return table?.type === "knight" || table?.shape === "knight" ? 24 : 12;
}

/**
 * Extracts a single positive integer table number from labels like
 * "5", "שולחן 5", "#35", or "שולחן 36 (אבירים)".
 * Returns null if there are zero or multiple distinct numbers.
 */
export function extractTableNumber(name) {
  const str = String(name ?? "").trim();
  if (!str) return null;
  const nums = Array.from(
    new Set((str.match(/\d+/g) || []).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))
  );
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

function fnv1a32(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Pure deterministic 64-bit fingerprint ("v1:<hex16>") over canonical sorted
 * tables & seated guests (including seat count, phone keys and normalized name).
 * Order-independent across tables and guestIds arrays.
 */
export function computeSeatingSignature(guests = [], tables = []) {
  const guestById = new Map();
  for (const g of Array.isArray(guests) ? guests : []) {
    if (g && g.id != null) guestById.set(String(g.id), g);
  }

  const sortedTables = [...(Array.isArray(tables) ? tables : [])].sort((a, b) => {
    const na = extractTableNumber(a?.name) ?? 999999;
    const nb = extractTableNumber(b?.name) ?? 999999;
    if (na !== nb) return na - nb;
    const byName = String(a?.name || "").trim().localeCompare(String(b?.name || "").trim(), "he");
    if (byName !== 0) return byName;
    return (Number(a?.id) || 0) - (Number(b?.id) || 0);
  });

  const parts = [];
  for (const t of sortedTables) {
    const num = extractTableNumber(t?.name);
    const tableKey = num != null ? `#${num}` : `name:${String(t?.name || "").trim()}`;
    const cap = ourTableCapacity(t);
    const reserveSet = new Set(
      (Array.isArray(t?.reserveGuestIds) ? t.reserveGuestIds : []).map((id) => String(id))
    );
    const guestTokens = [];
    const seenGids = new Set();
    for (const rawId of t?.guestIds || []) {
      const key = String(rawId);
      if (seenGids.has(key)) continue;
      seenGids.add(key);
      const g = guestById.get(key);
      if (!g) {
        guestTokens.push(`${key}:DANGLING`);
        continue;
      }
      const seats = effectiveGuestSeats(g);
      const phones = phoneKeys(g?.phone).sort().join(",");
      const name = normalizeGuestName(g?.name);
      const resFlag = reserveSet.has(key) ? "R" : "N";
      guestTokens.push(`${key}:${seats}:${phones}:${name}:${resFlag}`);
    }
    guestTokens.sort();
    parts.push(`${tableKey}:cap=${cap}=[${guestTokens.join("|")}]`);
  }

  const canonical = parts.join(";");
  return `v1:${fnv1a32(canonical, 0x811c9dc5)}${fnv1a32(canonical, 0x9e3779b9 ^ 0x811c9dc5)}`;
}

function compareOps(a, b) {
  const order = { remove: 0, move: 1, assign: 2, set_reserve: 3 };
  const byKind = (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
  if (byKind !== 0) return byKind;
  const ta = a.toTableNum ?? a.fromTableNum ?? 0;
  const tb = b.toTableNum ?? b.fromTableNum ?? 0;
  if (ta !== tb) return ta - tb;
  return String(a.guestName || a.iplanName || "").localeCompare(String(b.guestName || b.iplanName || ""), "he");
}

function compareDiscrepancies(a, b) {
  const order = {
    wrong_table: 0,
    missing_in_iplan: 1,
    extra_in_iplan: 2,
    reserve_mismatch: 3,
    seat_mismatch: 4,
    duplicate_our_seating: 5,
    unconfirmed_seated: 6,
    duplicate_table_number: 7,
    table_capacity_mismatch: 8,
    table_total_mismatch: 9,
    unverifiable: 10,
  };
  const byKind = (order[a.kind] ?? 99) - (order[b.kind] ?? 99);
  if (byKind !== 0) return byKind;
  const ta = a.ourTableNum ?? a.iplanTableNum ?? 999999;
  const tb = b.ourTableNum ?? b.iplanTableNum ?? 999999;
  if (ta !== tb) return ta - tb;
  return String(a.guestName || a.iplanName || a.ourTableName || "").localeCompare(
    String(b.guestName || b.iplanName || b.ourTableName || ""),
    "he"
  );
}

export function formatSeatingOpLabel(op) {
  if (!op) return "";
  const who = op.guestName || op.iplanName || `הזמנה ${op.invitationId}`;
  if (op.kind === "assign") {
    return `שיבוץ ${who} ← שולחן ${op.toTableNum}${op.isReserve ? " (רזרבה)" : ""}`;
  }
  if (op.kind === "move") {
    return `העברה ${who}: שולחן ${op.fromTableNum} ← שולחן ${op.toTableNum}${op.isReserve ? " (רזרבה)" : ""}`;
  }
  if (op.kind === "remove") return `הסרה ${who} משולחן ${op.fromTableNum}`;
  if (op.kind === "set_reserve") {
    return op.toOptionedSeats > 0
      ? `סימון ${who} כרזרבה בשולחן ${op.toTableNum}`
      : `ביטול סימון רזרבה עבור ${who} בשולחן ${op.toTableNum}`;
  }
  return who;
}

/**
 * Shared matching & indexing pipeline used by BOTH `reconcileSeatingPush` and
 * `auditSeatingParity` so push logic and parity verification can never drift.
 */
function prepareSeatingContext({ guests = [], tables = [], iplanState } = {}) {
  const iplanTables = Array.isArray(iplanState?.tables) ? iplanState.tables : [];
  const gridInvitations = Array.isArray(iplanState?.gridInvitations) ? iplanState.gridInvitations : [];
  const seatings = Array.isArray(iplanState?.seatings) ? iplanState.seatings : [];
  const tablePopups = Array.isArray(iplanState?.tablePopups) ? iplanState.tablePopups : [];

  const iplanTableByNum = new Map();
  const iplanTableById = new Map();
  for (const t of iplanTables) {
    const num = Number(t.num);
    if (!Number.isFinite(num)) continue;
    const normalized = {
      num,
      tableId: String(t.tableId),
      shapeId: String(t.shapeId),
      seatsCount: parseSeatCount(t.seatsCount, 12),
      seatedCount: parseSeatCount(t.seatedCount, 0),
      seatedOptionedCount: parseSeatCount(t.seatedOptionedCount, 0),
      name: String(t.name || ""),
    };
    iplanTableByNum.set(num, normalized);
    iplanTableById.set(normalized.tableId, normalized);
  }

  // 1. Merge grid invitations (ID + phone) with seating status from filter_invitations.
  const invById = new Map();
  for (const g of gridInvitations) {
    const id = String(g.invitationId || "");
    if (!id) continue;
    const invited = parseSeatCount(g.invited, 1);
    invById.set(id, {
      invitationId: id,
      name: String(g.name || ""),
      invited,
      phones: Array.isArray(g.phones) ? g.phones : [],
      neededSeats: invited,
      optionedSeats: 0,
      seated: false,
      splitted: false,
      syntheticFromPopup: false,
      entries: [],
    });
  }
  for (const s of seatings) {
    const id = String(s.invitationId || "");
    if (!id) continue;
    const rawNeeded = parseSeatCount(s.neededSeats, null);
    const prev = invById.get(id) || {
      invitationId: id,
      name: String(s.name || ""),
      invited: rawNeeded != null ? rawNeeded : 1,
      phones: [],
      neededSeats: rawNeeded != null ? rawNeeded : 1,
      optionedSeats: 0,
      seated: false,
      splitted: false,
      syntheticFromPopup: false,
      entries: [],
    };
    const nextEntries = Array.isArray(s.entries)
      ? s.entries.map((e) => ({ ...e, optionedSeats: parseSeatCount(e.optionedSeats, 0) }))
      : [];
    const entryOptSum = nextEntries.reduce((sum, e) => sum + (Number(e.optionedSeats) || 0), 0);
    const invOpt = Math.max(parseSeatCount(s.optionedSeats, 0), entryOptSum);
    invById.set(id, {
      ...prev,
      name: prev.name || String(s.name || ""),
      neededSeats: rawNeeded != null ? rawNeeded : prev.neededSeats,
      optionedSeats: invOpt,
      seated: Boolean(s.seated),
      splitted: Boolean(s.splitted),
      entries: nextEntries,
    });
  }

  // 2. Merge ground-truth `table_popup` rows so NO seated guest in iPlan can hide
  //    even if `filter_invitations` missed them (pagination, zero-seat row, attribute order, etc.).
  for (const popup of tablePopups) {
    const tableNum = Number(popup?.tableNum);
    if (!Number.isFinite(tableNum) || tableNum <= 0) continue;
    const seatedGuests = Array.isArray(popup?.seatedGuests) ? popup.seatedGuests : [];
    for (const pg of seatedGuests) {
      const rawInvId = pg?.invitationId != null ? String(pg.invitationId).trim() : "";
      const tsId = pg?.tableSeatingId != null ? String(pg.tableSeatingId).trim() : "";
      const pgName = String(pg?.name || "").trim();
      const pgSeats = parseSeatCount(pg?.seats, null);
      const synthetic = !rawInvId;
      const id = rawInvId || `popup:${tableNum}:${tsId || normalizeGuestName(pgName) || "unknown"}`;

      let inv = invById.get(id);
      if (!inv) {
        inv = {
          invitationId: id,
          name: pgName,
          invited: pgSeats != null ? pgSeats : 1,
          phones: [],
          neededSeats: pgSeats != null ? pgSeats : 1,
          seated: true,
          splitted: false,
          syntheticFromPopup: synthetic,
          entries: [],
        };
        invById.set(id, inv);
      } else {
        if (!inv.name && pgName) inv.name = pgName;
        inv.seated = true;
      }

      const alreadyRecorded = inv.entries.some((e) => {
        if (!e.seated) return false;
        if (tsId && e.tableSeatingId && String(e.tableSeatingId) === tsId) return true;
        if (Number(e.tableNum) === tableNum && (!tsId || !e.tableSeatingId)) return true;
        return false;
      });
      if (!alreadyRecorded) {
        const hadNonPopupSeated = inv.entries.some((e) => !e.fromPopup && e.seated);
        inv.entries.push({
          tableSeatingId: tsId || null,
          seated: true,
          neededSeats: pgSeats != null ? pgSeats : inv.neededSeats,
          tableNum,
          fromPopup: true,
        });
        if (pgSeats != null && !hadNonPopupSeated) {
          inv.neededSeats = pgSeats;
        }
      }

      const distinctSeatedTables = new Set(
        inv.entries.filter((e) => e.seated && e.tableNum != null).map((e) => Number(e.tableNum))
      );
      if (distinctSeatedTables.size > 1) {
        inv.splitted = true;
      }
    }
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

  const guestById = new Map();
  for (const g of guests) {
    if (g && g.id != null) guestById.set(String(g.id), g);
  }

  const ourTableByGuestId = new Map();
  const ourTablesByGuestId = new Map();
  const ourTablesByNum = new Map();
  const ourReserveGuestKeys = new Set();
  const danglingGuestEntries = [];

  for (const t of tables) {
    const num = extractTableNumber(t?.name);
    if (num != null) {
      let arr = ourTablesByNum.get(num);
      if (!arr) {
        arr = [];
        ourTablesByNum.set(num, arr);
      }
      arr.push(t);
    }

    const reserveSet = new Set(
      (Array.isArray(t?.reserveGuestIds) ? t.reserveGuestIds : []).map((id) => String(id))
    );
    const seenInThisTable = new Set();
    for (const gid of t.guestIds || []) {
      const gKey = String(gid);
      if (!guestById.has(gKey)) {
        danglingGuestEntries.push({ guestId: gid, table: t });
        continue;
      }
      if (!ourTableByGuestId.has(gid)) {
        ourTableByGuestId.set(gid, t);
        if (reserveSet.has(gKey)) ourReserveGuestKeys.add(gKey);
      }
      if (!seenInThisTable.has(gKey)) {
        seenInThisTable.add(gKey);
        let list = ourTablesByGuestId.get(gKey);
        if (!list) {
          list = [];
          ourTablesByGuestId.set(gKey, list);
        }
        list.push(t);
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

  const matchedGuestsByInvId = new Map();
  const guestMatchInfo = new Map();
  const unmatchedSeatedGuests = [];

  for (const guest of guests) {
    const ourTable = ourTableByGuestId.get(guest.id) || null;
    const match = resolveMatch(guest);
    guestMatchInfo.set(guest.id, { guest, ourTable, match });
    if (match.invitationId) {
      addToMultiMap(matchedGuestsByInvId, match.invitationId, guest.id);
    } else if (ourTable) {
      unmatchedSeatedGuests.push({ guest, ourTable, match });
    }
  }

  return {
    iplanTableByNum,
    iplanTableById,
    invById,
    guestById,
    ourTableByGuestId,
    ourTablesByGuestId,
    ourTablesByNum,
    ourReserveGuestKeys,
    danglingGuestEntries,
    matchedGuestsByInvId,
    guestMatchInfo,
    unmatchedSeatedGuests,
  };
}

/**
 * Computes the minimal, safe push plan from Wedding Planner state -> iPlan.
 *
 * Defaults:
 * - Primary match key: normalized 9-digit phone(s).
 * - Secondary match key: exact unique normalized name (only when phone gave no match).
 * - Split iPlan invitations (`splitted` or >1 seated entries) are never auto-pushed.
 * - Removals are OFF by default (`includeRemovals: false`); guests seated only
 *   in iPlan are listed in `keptInIplan` instead of being removed.
 */
export function reconcileSeatingPush({
  guests = [],
  tables = [],
  iplanState,
  includeRemovals = false,
} = {}) {
  const {
    iplanTableByNum,
    invById,
    ourTableByGuestId,
    ourReserveGuestKeys,
    matchedGuestsByInvId,
    guestMatchInfo,
    unmatchedSeatedGuests,
  } = prepareSeatingContext({ guests, tables, iplanState });

  const skipped = unmatchedSeatedGuests.map(({ guest, ourTable, match }) => ({
    guestId: guest.id,
    guestName: guest.name,
    ourTableName: ourTable.name,
    reason: match.reason,
    reasonLabel: SKIP_REASON_LABELS[match.reason] || match.reason,
  }));

  const assigns = [];
  const moves = [];
  const removes = [];
  const reserves = [];
  const unchanged = [];
  const keptInIplan = [];
  const handledInvIds = new Set();

  for (const [invId, gIds] of matchedGuestsByInvId.entries()) {
    const inv = invById.get(invId);
    if (!inv || inv.syntheticFromPopup) continue;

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

      const isReserve = ourReserveGuestKeys.has(String(guest.id));
      const desiredOptionedSeats = isReserve ? Math.min(guestSeats, inv.neededSeats || guestSeats) : 0;
      const currentOptionedSeats = parseSeatCount(
        currentEntry?.optionedSeats ?? inv.entries[0]?.optionedSeats ?? inv.optionedSeats,
        0
      );

      if (currentTableNum === targetTable.num) {
        if (currentOptionedSeats === desiredOptionedSeats) {
          unchanged.push({
            guestId: guest.id,
            guestName: guest.name,
            invitationId: invId,
            tableNum: targetTable.num,
            seats: guestSeats,
            isReserve,
          });
        } else if (currentEntry?.tableSeatingId) {
          reserves.push({
            kind: "set_reserve",
            guestId: guest.id,
            guestName: guest.name,
            invitationId: invId,
            iplanName: inv.name,
            tableSeatingId: currentEntry.tableSeatingId,
            tableNum: targetTable.num,
            fromTableNum: targetTable.num,
            toTableNum: targetTable.num,
            fromOptionedSeats: currentOptionedSeats,
            toOptionedSeats: desiredOptionedSeats,
            isReserve: desiredOptionedSeats > 0,
            seats: guestSeats,
            iplanNeededSeats: inv.neededSeats,
          });
        } else {
          skipped.push({
            guestId: guest.id,
            guestName: guest.name,
            invitationId: invId,
            iplanName: inv.name,
            ourTableName: ourTable.name,
            reason: "missing_iplan_table",
            reasonLabel: SKIP_REASON_LABELS.missing_iplan_table,
          });
        }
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
          isReserve,
          currentOptionedSeats,
          targetOptionedSeats: desiredOptionedSeats,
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
          isReserve,
          currentOptionedSeats,
          targetOptionedSeats: desiredOptionedSeats,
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
        currentOptionedSeats: parseSeatCount(currentEntry.optionedSeats ?? inv.optionedSeats, 0),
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
    if (handledInvIds.has(inv.invitationId) || !inv.seated || inv.syntheticFromPopup) continue;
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
      currentOptionedSeats: parseSeatCount(currentEntry.optionedSeats ?? inv.optionedSeats, 0),
      seats: inv.neededSeats,
      iplanNeededSeats: inv.neededSeats,
      matched: false,
    };
    if (includeRemovals && currentEntry.tableSeatingId) removes.push(record);
    else keptInIplan.push(record);
  }

  const operations = [...removes, ...moves, ...assigns, ...reserves].sort(compareOps);

  // Project final seat occupancy per table using iPlan's current seated counts.
  const projectedByNum = new Map();
  for (const t of iplanTableByNum.values()) {
    projectedByNum.set(t.num, t.seatedCount);
  }
  for (const op of operations) {
    const deltaSeats = Math.max(0, Number(op.iplanNeededSeats ?? op.seats) || 0);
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
    reserves,
    unchanged,
    keptInIplan,
    skipped,
    capacityWarnings,
    stats: {
      totalOperations: operations.length,
      assignCount: assigns.length,
      moveCount: moves.length,
      removeCount: removes.length,
      reserveCount: reserves.length,
      unchangedCount: unchanged.length,
      keptInIplanCount: keptInIplan.length,
      skippedCount: skipped.length,
      capacityWarningCount: capacityWarnings.length,
    },
  };
}

/**
 * Exact parity audit between Wedding Planner and iPlan with ZERO silent skips.
 * Covers all 10 discrepancy classes (missing, wrong table, extra in iPlan,
 * seat mismatch, unconfirmed seated, duplicate seating in WP, duplicate table
 * number in WP, table capacity mismatch/overflow, sketch total checksum
 * mismatch, and unverifiable/splitted/dangling records).
 */
export function auditSeatingParity({ guests = [], tables = [], iplanState } = {}) {
  const {
    iplanTableByNum,
    invById,
    guestById,
    ourTableByGuestId,
    ourTablesByGuestId,
    ourTablesByNum,
    ourReserveGuestKeys,
    danglingGuestEntries,
    matchedGuestsByInvId,
    guestMatchInfo,
    unmatchedSeatedGuests,
  } = prepareSeatingContext({ guests, tables, iplanState });

  const tableSummaryMap = new Map();
  const ensureTableSummary = (num) => {
    const n = Number(num);
    if (!Number.isFinite(n) || n <= 0) return null;
    let entry = tableSummaryMap.get(n);
    if (!entry) {
      entry = {
        tableNum: n,
        ourTableName: "",
        ourTableSubtitle: "",
        ourRecords: 0,
        iplanRecords: 0,
        ourSeats: 0,
        iplanSeats: 0,
        ourReserveSeats: 0,
        iplanReserveSeats: 0,
        issueCount: 0,
        exactMatch: true,
      };
      tableSummaryMap.set(n, entry);
    }
    return entry;
  };

  for (const t of tables) {
    const num = extractTableNumber(t?.name);
    if (num != null) {
      const s = ensureTableSummary(num);
      if (s && !s.ourTableName) {
        s.ourTableName = String(t.name || "");
        s.ourTableSubtitle = String(t.subtitle || "");
      }
    }
  }

  let ourSeatedRecords = 0;
  let ourSeatedSeats = 0;
  for (const guest of guests) {
    const ourTable = ourTableByGuestId.get(guest.id);
    if (!ourTable) continue;
    const seats = effectiveGuestSeats(guest);
    ourSeatedRecords++;
    ourSeatedSeats += seats;
    const num = extractTableNumber(ourTable.name);
    const s = num != null ? ensureTableSummary(num) : null;
    if (s) {
      s.ourRecords++;
      s.ourSeats += seats;
      if (ourReserveGuestKeys.has(String(guest.id))) {
        s.ourReserveSeats += seats;
      }
    }
  }

  let iplanSeatedRecords = 0;
  let iplanSeatedSeats = 0;
  for (const inv of invById.values()) {
    const seatedEntries = inv.entries.filter((e) => e.seated && e.tableNum != null);
    if (seatedEntries.length === 0) continue;
    iplanSeatedRecords++;
    const invSeats = parseSeatCount(inv.neededSeats, 1);
    iplanSeatedSeats += invSeats;
    for (const e of seatedEntries) {
      const s = ensureTableSummary(Number(e.tableNum));
      if (s) {
        s.iplanRecords++;
        s.iplanSeats += parseSeatCount(e.neededSeats, invSeats);
        s.iplanReserveSeats += parseSeatCount(e.optionedSeats, 0);
      }
    }
  }

  const discrepancies = [];
  const bumpTableIssues = (nums) => {
    const unique = new Set(nums.filter((n) => Number.isFinite(Number(n)) && Number(n) > 0).map(Number));
    for (const n of unique) {
      const s = ensureTableSummary(n);
      if (s) s.issueCount++;
    }
  };
  const pushDiscrepancy = (item, affectedTableNums = []) => {
    discrepancies.push({
      ...item,
      kindLabel: DISCREPANCY_KIND_LABELS[item.kind] || item.kind,
    });
    bumpTableIssues(affectedTableNums);
  };

  // 1. Dangling guestIds sitting inside Wedding Planner tables.
  for (const { guestId, table } of danglingGuestEntries) {
    const ourTableNum = extractTableNumber(table?.name);
    pushDiscrepancy(
      {
        kind: "unverifiable",
        reason: "dangling_guest_id",
        reasonLabel: `רשומה מחוקה או חסרה (מזהה ${guestId}) עדיין משובצת ב־${table?.name || "שולחן"}`,
        guestId,
        guestName: `רשומה חסרה (${guestId})`,
        invitationId: null,
        iplanName: "",
        ourTableNum,
        ourTableName: String(table?.name || ""),
        iplanTableNum: null,
        iplanTableNums: [],
        ourSeats: null,
        iplanSeats: null,
      },
      [ourTableNum]
    );
  }

  // 2. Duplicate seating of the same guest across multiple tables in Wedding Planner.
  for (const [gKey, tList] of ourTablesByGuestId.entries()) {
    if (tList.length <= 1) continue;
    const g = guestById.get(gKey);
    const nums = tList.map((t) => extractTableNumber(t?.name)).filter((n) => n != null);
    pushDiscrepancy(
      {
        kind: "duplicate_our_seating",
        reason: "seated_multiple_tables_wp",
        reasonLabel: `משובץ אצלנו ביותר משולחן אחד: ${tList.map((t) => t.name).join(", ")}`,
        guestId: g?.id ?? gKey,
        guestName: String(g?.name || ""),
        invitationId: null,
        iplanName: "",
        ourTableNum: nums[0] ?? null,
        ourTableName: tList.map((t) => t.name).join(", "),
        iplanTableNum: null,
        iplanTableNums: [],
        ourSeats: g ? effectiveGuestSeats(g) : null,
        iplanSeats: null,
      },
      nums
    );
  }

  // 3. Guests seated in Wedding Planner whose RSVP is NOT confirmed.
  for (const guest of guests) {
    const ourTable = ourTableByGuestId.get(guest.id);
    if (!ourTable) continue;
    if (guest.rsvp !== "confirmed") {
      const ourTableNum = extractTableNumber(ourTable.name);
      pushDiscrepancy(
        {
          kind: "unconfirmed_seated",
          reason: "not_confirmed_rsvp",
          reasonLabel: `יושב ב־${ourTable.name} אך סטטוס ההגעה שלו אינו ״אישרו הגעה״`,
          guestId: guest.id,
          guestName: String(guest.name || ""),
          invitationId: null,
          iplanName: "",
          ourTableNum,
          ourTableName: String(ourTable.name || ""),
          iplanTableNum: null,
          iplanTableNums: [],
          ourSeats: effectiveGuestSeats(guest),
          iplanSeats: null,
        },
        [ourTableNum]
      );
    }
  }

  // 4. Duplicate table numbers in Wedding Planner.
  for (const [num, tList] of ourTablesByNum.entries()) {
    if (tList.length <= 1) continue;
    pushDiscrepancy(
      {
        kind: "duplicate_table_number",
        reason: "duplicate_wp_table_num",
        reasonLabel: `כמה שולחנות אצלנו חולקים את מספר שולחן ${num}: ${tList.map((t) => t.name).join(", ")}`,
        guestId: null,
        guestName: "",
        invitationId: null,
        iplanName: "",
        ourTableNum: num,
        ourTableName: tList.map((t) => t.name).join(" / "),
        iplanTableNum: iplanTableByNum.has(num) ? num : null,
        iplanTableNums: iplanTableByNum.has(num) ? [num] : [],
        ourSeats: null,
        iplanSeats: null,
      },
      [num]
    );
  }

  // 5. Table capacity mismatch / overflow checks.
  for (const t of tables) {
    const num = extractTableNumber(t?.name);
    const ourCap = ourTableCapacity(t);
    const tSummary = num != null ? tableSummaryMap.get(num) : null;
    const iplanTable = num != null ? iplanTableByNum.get(num) : null;

    if (iplanTable && ourCap !== iplanTable.seatsCount) {
      pushDiscrepancy(
        {
          kind: "table_capacity_mismatch",
          reason: "capacity_differs",
          reasonLabel: `קיבולת שולחן ${num} אצלנו היא ${ourCap}, אך ב־iPlan היא ${iplanTable.seatsCount}`,
          guestId: null,
          guestName: "",
          invitationId: null,
          iplanName: "",
          ourTableNum: num,
          ourTableName: String(t.name || ""),
          iplanTableNum: num,
          iplanTableNums: [num],
          ourSeats: ourCap,
          iplanSeats: iplanTable.seatsCount,
        },
        [num]
      );
    }

    if (tSummary && tSummary.ourSeats > ourCap) {
      pushDiscrepancy(
        {
          kind: "table_capacity_mismatch",
          reason: "our_capacity_overflow",
          reasonLabel: `חריגת קיבולת אצלנו ב־${t.name}: ${tSummary.ourSeats}/${ourCap} כיסאות`,
          guestId: null,
          guestName: "",
          invitationId: null,
          iplanName: "",
          ourTableNum: num,
          ourTableName: String(t.name || ""),
          iplanTableNum: iplanTable ? num : null,
          iplanTableNums: iplanTable ? [num] : [],
          ourSeats: tSummary.ourSeats,
          iplanSeats: ourCap,
        },
        [num]
      );
    }
  }

  // 6. Independent sketch checksum: iPlan's sketch seatedCount vs sum of parsed seated entries.
  for (const iplanTable of iplanTableByNum.values()) {
    const tSummary = tableSummaryMap.get(iplanTable.num);
    const parsedSeats = tSummary ? tSummary.iplanSeats : 0;
    if (iplanTable.seatedCount !== parsedSeats) {
      pushDiscrepancy(
        {
          kind: "table_total_mismatch",
          reason: "sketch_count_mismatch",
          reasonLabel: `שולחן ${iplanTable.num}: בסקיצה של iPlan מדווחים ${iplanTable.seatedCount} כיסאות תפוסים אך זוהו ${parsedSeats} כיסאות ברשומות — ייתכן שיש אורח נסתר ב־iPlan`,
          guestId: null,
          guestName: "",
          invitationId: null,
          iplanName: "",
          ourTableNum: ourTablesByNum.has(iplanTable.num) ? iplanTable.num : null,
          ourTableName: ourTablesByNum.get(iplanTable.num)?.[0]?.name || "",
          iplanTableNum: iplanTable.num,
          iplanTableNums: [iplanTable.num],
          ourSeats: parsedSeats,
          iplanSeats: iplanTable.seatedCount,
        },
        [iplanTable.num]
      );
    }

    if (iplanTable.seatedCount > iplanTable.seatsCount) {
      pushDiscrepancy(
        {
          kind: "table_capacity_mismatch",
          reason: "iplan_capacity_overflow",
          reasonLabel: `חריגת קיבולת ב־iPlan בשולחן ${iplanTable.num}: ${iplanTable.seatedCount}/${iplanTable.seatsCount} כיסאות`,
          guestId: null,
          guestName: "",
          invitationId: null,
          iplanName: "",
          ourTableNum: ourTablesByNum.has(iplanTable.num) ? iplanTable.num : null,
          ourTableName: ourTablesByNum.get(iplanTable.num)?.[0]?.name || "",
          iplanTableNum: iplanTable.num,
          iplanTableNums: [iplanTable.num],
          ourSeats: tSummary ? tSummary.ourSeats : null,
          iplanSeats: iplanTable.seatedCount,
        },
        [iplanTable.num]
      );
    }
  }

  // 7. Guests seated in Wedding Planner that could not be uniquely matched in iPlan.
  for (const { guest, ourTable, match } of unmatchedSeatedGuests) {
    const ourTableNum = extractTableNumber(ourTable.name);
    pushDiscrepancy(
      {
        kind: "unverifiable",
        reason: match.reason,
        reasonLabel: SKIP_REASON_LABELS[match.reason] || match.reason,
        guestId: guest.id,
        guestName: String(guest.name || ""),
        invitationId: null,
        iplanName: "",
        ourTableNum,
        ourTableName: String(ourTable.name || ""),
        iplanTableNum: null,
        iplanTableNums: [],
        ourSeats: effectiveGuestSeats(guest),
        iplanSeats: null,
      },
      [ourTableNum]
    );
  }

  let matchedRecords = 0;
  const handledInvIds = new Set();

  // 8. Compare every matched invitation across both systems.
  for (const [invId, gIds] of matchedGuestsByInvId.entries()) {
    const inv = invById.get(invId);
    if (!inv) continue;

    const seatedEntries = inv.entries.filter((e) => e.seated && e.tableNum != null);
    const iplanTableNums = Array.from(new Set(seatedEntries.map((e) => Number(e.tableNum))));
    const isSplitted = inv.splitted || seatedEntries.length > 1;
    const primaryIplanNum = iplanTableNums.length > 0 ? iplanTableNums[0] : null;
    const iplanSeats = parseSeatCount(inv.neededSeats, 1);

    if (gIds.length > 1) {
      handledInvIds.add(invId);
      const anySeatedHere = gIds.some((gid) => ourTableByGuestId.has(gid));
      if (anySeatedHere || inv.seated || seatedEntries.length > 0) {
        for (const gid of gIds) {
          const info = guestMatchInfo.get(gid);
          const ourTableNum = info.ourTable ? extractTableNumber(info.ourTable.name) : null;
          pushDiscrepancy(
            {
              kind: "unverifiable",
              reason: "duplicate_our_guest",
              reasonLabel: SKIP_REASON_LABELS.duplicate_our_guest,
              guestId: gid,
              guestName: String(info.guest.name || ""),
              invitationId: invId,
              iplanName: String(inv.name || ""),
              ourTableNum,
              ourTableName: String(info.ourTable?.name || ""),
              iplanTableNum: primaryIplanNum,
              iplanTableNums,
              ourSeats: effectiveGuestSeats(info.guest),
              iplanSeats,
            },
            [ourTableNum, ...iplanTableNums]
          );
        }
      }
      continue;
    }

    const gid = gIds[0];
    const { guest, ourTable } = guestMatchInfo.get(gid);
    const ourSeats = effectiveGuestSeats(guest);

    if (ourTable) {
      handledInvIds.add(invId);
      const ourTableNum = extractTableNumber(ourTable.name);

      if (isSplitted) {
        pushDiscrepancy(
          {
            kind: "unverifiable",
            reason: "iplan_splitted",
            reasonLabel: SKIP_REASON_LABELS.iplan_splitted,
            guestId: guest.id,
            guestName: String(guest.name || ""),
            invitationId: invId,
            iplanName: String(inv.name || ""),
            ourTableNum,
            ourTableName: String(ourTable.name || ""),
            iplanTableNum: primaryIplanNum,
            iplanTableNums,
            ourSeats,
            iplanSeats,
          },
          [ourTableNum, ...iplanTableNums]
        );
        continue;
      }

      if (ourTableNum == null || !iplanTableByNum.has(ourTableNum)) {
        pushDiscrepancy(
          {
            kind: "unverifiable",
            reason: "missing_iplan_table",
            reasonLabel: SKIP_REASON_LABELS.missing_iplan_table,
            guestId: guest.id,
            guestName: String(guest.name || ""),
            invitationId: invId,
            iplanName: String(inv.name || ""),
            ourTableNum,
            ourTableName: String(ourTable.name || ""),
            iplanTableNum: primaryIplanNum,
            iplanTableNums,
            ourSeats,
            iplanSeats,
          },
          [ourTableNum, primaryIplanNum]
        );
        continue;
      }

      if (primaryIplanNum == null) {
        pushDiscrepancy(
          {
            kind: "missing_in_iplan",
            reason: "not_seated_in_iplan",
            reasonLabel: `משובץ אצלנו בשולחן ${ourTableNum} אך לא משובץ ב־iPlan`,
            guestId: guest.id,
            guestName: String(guest.name || ""),
            invitationId: invId,
            iplanName: String(inv.name || ""),
            ourTableNum,
            ourTableName: String(ourTable.name || ""),
            iplanTableNum: null,
            iplanTableNums: [],
            ourSeats,
            iplanSeats,
          },
          [ourTableNum]
        );
      } else if (primaryIplanNum !== ourTableNum) {
        pushDiscrepancy(
          {
            kind: "wrong_table",
            reason: "table_mismatch",
            reasonLabel: `אצלנו בשולחן ${ourTableNum}, ב־iPlan בשולחן ${primaryIplanNum}`,
            guestId: guest.id,
            guestName: String(guest.name || ""),
            invitationId: invId,
            iplanName: String(inv.name || ""),
            ourTableNum,
            ourTableName: String(ourTable.name || ""),
            iplanTableNum: primaryIplanNum,
            iplanTableNums,
            ourSeats,
            iplanSeats,
          },
          [ourTableNum, primaryIplanNum]
        );
      } else if (ourSeats !== iplanSeats) {
        pushDiscrepancy(
          {
            kind: "seat_mismatch",
            reason: "seats_differ",
            reasonLabel: `באותו שולחן (${ourTableNum}), אך אצלנו ${ourSeats} כיסאות וב־iPlan ${iplanSeats}`,
            guestId: guest.id,
            guestName: String(guest.name || ""),
            invitationId: invId,
            iplanName: String(inv.name || ""),
            ourTableNum,
            ourTableName: String(ourTable.name || ""),
            iplanTableNum: primaryIplanNum,
            iplanTableNums,
            ourSeats,
            iplanSeats,
          },
          [ourTableNum]
        );
      } else {
        const ourIsReserve = ourReserveGuestKeys.has(String(guest.id));
        const expectedOptioned = ourIsReserve ? Math.min(ourSeats, iplanSeats) : 0;
        const primaryEntry = seatedEntries[0] || null;
        const currentOptioned = parseSeatCount(
          primaryEntry?.optionedSeats ?? inv.optionedSeats,
          0
        );
        if (currentOptioned !== expectedOptioned) {
          pushDiscrepancy(
            {
              kind: "reserve_mismatch",
              reason: ourIsReserve ? "missing_reserve_in_iplan" : "extra_reserve_in_iplan",
              reasonLabel: ourIsReserve
                ? `בשולחן ${ourTableNum} מסומן אצלנו כרזרבה (${expectedOptioned}), אך ב־iPlan רזרבות=${currentOptioned}`
                : `בשולחן ${ourTableNum} אינו רזרבה אצלנו, אך ב־iPlan מסומן כרזרבה (${currentOptioned})`,
              guestId: guest.id,
              guestName: String(guest.name || ""),
              invitationId: invId,
              iplanName: String(inv.name || ""),
              ourTableNum,
              ourTableName: String(ourTable.name || ""),
              iplanTableNum: primaryIplanNum,
              iplanTableNums,
              ourSeats,
              iplanSeats,
              ourIsReserve,
              ourOptionedSeats: expectedOptioned,
              iplanOptionedSeats: currentOptioned,
            },
            [ourTableNum]
          );
        } else {
          matchedRecords++;
        }
      }
      continue;
    }

    // Not seated in Wedding Planner, but seated in iPlan.
    if (inv.seated && seatedEntries.length > 0) {
      handledInvIds.add(invId);
      if (isSplitted) {
        pushDiscrepancy(
          {
            kind: "unverifiable",
            reason: "iplan_splitted",
            reasonLabel: SKIP_REASON_LABELS.iplan_splitted,
            guestId: guest.id,
            guestName: String(guest.name || ""),
            invitationId: invId,
            iplanName: String(inv.name || ""),
            ourTableNum: null,
            ourTableName: "",
            iplanTableNum: primaryIplanNum,
            iplanTableNums,
            ourSeats,
            iplanSeats,
          },
          iplanTableNums
        );
      } else {
        pushDiscrepancy(
          {
            kind: "extra_in_iplan",
            reason: "seated_only_in_iplan",
            reasonLabel: `לא משובץ אצלנו, אך משובץ ב־iPlan בשולחן ${primaryIplanNum}`,
            guestId: guest.id,
            guestName: String(guest.name || ""),
            invitationId: invId,
            iplanName: String(inv.name || ""),
            ourTableNum: null,
            ourTableName: "",
            iplanTableNum: primaryIplanNum,
            iplanTableNums,
            ourSeats,
            iplanSeats,
          },
          [primaryIplanNum]
        );
      }
    }
  }

  // 9. Invitations seated ONLY in iPlan (never matched to any guest in Wedding Planner),
  //    including splitted invitations AND rows found solely via `table_popup`.
  for (const inv of invById.values()) {
    if (handledInvIds.has(inv.invitationId)) continue;
    const seatedEntries = inv.entries.filter((e) => e.seated && e.tableNum != null);
    if (seatedEntries.length === 0) continue;

    const iplanTableNums = Array.from(new Set(seatedEntries.map((e) => Number(e.tableNum))));
    const primaryIplanNum = iplanTableNums[0];
    const isSplitted = inv.splitted || seatedEntries.length > 1;
    const iplanSeats = parseSeatCount(inv.neededSeats, 1);

    if (isSplitted) {
      pushDiscrepancy(
        {
          kind: "unverifiable",
          reason: "iplan_splitted",
          reasonLabel: SKIP_REASON_LABELS.iplan_splitted,
          guestId: null,
          guestName: "",
          invitationId: inv.invitationId,
          iplanName: String(inv.name || ""),
          ourTableNum: null,
          ourTableName: "",
          iplanTableNum: primaryIplanNum,
          iplanTableNums,
          ourSeats: null,
          iplanSeats,
        },
        iplanTableNums
      );
    } else {
      pushDiscrepancy(
        {
          kind: "extra_in_iplan",
          reason: "unmatched_seated_in_iplan",
          reasonLabel: `קיים ומשובץ ב־iPlan בשולחן ${primaryIplanNum}, ללא התאמה אצלנו`,
          guestId: null,
          guestName: "",
          invitationId: inv.invitationId,
          iplanName: String(inv.name || ""),
          ourTableNum: null,
          ourTableName: "",
          iplanTableNum: primaryIplanNum,
          iplanTableNums,
          ourSeats: null,
          iplanSeats,
        },
        [primaryIplanNum]
      );
    }
  }

  discrepancies.sort(compareDiscrepancies);

  const tableSummaries = Array.from(tableSummaryMap.values())
    .map((s) => ({ ...s, exactMatch: s.issueCount === 0 }))
    .sort((a, b) => a.tableNum - b.tableNum);

  let totalCheckedTables = 0;
  let matchedTables = 0;
  for (const s of tableSummaries) {
    if (s.ourRecords > 0 || s.iplanRecords > 0 || s.issueCount > 0) {
      totalCheckedTables++;
      if (s.exactMatch) matchedTables++;
    }
  }

  let missingCount = 0;
  let wrongTableCount = 0;
  let extraCount = 0;
  let reserveMismatchCount = 0;
  let unverifiableCount = 0;
  let seatMismatchCount = 0;
  let otherIssueCount = 0;
  for (const d of discrepancies) {
    if (d.kind === "missing_in_iplan") missingCount++;
    else if (d.kind === "wrong_table") wrongTableCount++;
    else if (d.kind === "extra_in_iplan") extraCount++;
    else if (d.kind === "reserve_mismatch") reserveMismatchCount++;
    else if (d.kind === "seat_mismatch") seatMismatchCount++;
    else if (d.kind === "unverifiable") unverifiableCount++;
    else otherIssueCount++;
  }

  return {
    exactMatch: discrepancies.length === 0,
    status: discrepancies.length === 0 ? "exact_match" : "drift",
    tablesSignature: computeSeatingSignature(guests, tables),
    summary: {
      matchedRecords,
      matchedTables,
      totalCheckedTables,
      ourSeatedRecords,
      iplanSeatedRecords,
      ourSeatedSeats,
      iplanSeatedSeats,
      totalDiscrepancies: discrepancies.length,
      missingCount,
      wrongTableCount,
      extraCount,
      reserveMismatchCount,
      unverifiableCount,
      seatMismatchCount,
      otherIssueCount,
      fixableCount: missingCount + wrongTableCount + extraCount + reserveMismatchCount,
    },
    discrepancies,
    tableSummaries,
  };
}
