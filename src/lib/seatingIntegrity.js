/* =========================================================================
 *  seatingIntegrity.js — Pure single-table seating invariants, duplicate
 *  detection, 3-way guestIds set merge, and duplicate-name disambiguation.
 *  Zero DOM / Firebase dependencies so it is 100% unit-testable in Node via:
 *    npm run test:seating
 * ====================================================================== */

export function normalizeGuestNameKey(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function uniqueFiniteIds(ids) {
  if (!Array.isArray(ids)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of ids) {
    const n = Number(raw);
    if (!Number.isFinite(n) || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

/**
 * Returns every guestId currently present in more than one table.
 */
export function findDuplicateSeatings(tables) {
  const list = Array.isArray(tables) ? tables : [];
  const tablesByGuest = new Map();

  for (const table of list) {
    if (!table || !Array.isArray(table.guestIds)) continue;
    const seenInTable = new Set();
    for (const raw of table.guestIds) {
      const gid = Number(raw);
      if (!Number.isFinite(gid) || seenInTable.has(gid)) continue;
      seenInTable.add(gid);
      let matched = tablesByGuest.get(gid);
      if (!matched) {
        matched = [];
        tablesByGuest.set(gid, matched);
      }
      matched.push(table);
    }
  }

  const duplicates = [];
  for (const [guestId, matchedTables] of tablesByGuest.entries()) {
    if (matchedTables.length > 1) {
      duplicates.push({
        guestId,
        tableIds: matchedTables.map((t) => t.id),
        tables: matchedTables,
      });
    }
  }
  return duplicates;
}

/**
 * Pure assign enforcing the invariant: one guest can sit in at most one table.
 */
export function applyAssignGuest(tables, tableId, guestId) {
  const list = Array.isArray(tables) ? tables : [];
  const gid = Number(guestId);
  if (!Number.isFinite(gid)) {
    return { ok: false, reason: "invalid_guest", tables: list };
  }

  const existingTable = list.find(
    (t) => t && Array.isArray(t.guestIds) && t.guestIds.some((id) => Number(id) === gid)
  );
  if (existingTable) {
    return { ok: false, reason: "already_seated", existingTable, tables: list };
  }

  const target = list.find((t) => t && t.id === tableId);
  if (!target) {
    return { ok: false, reason: "invalid_table", tables: list };
  }

  const nextTables = list.map((t) =>
    t && t.id === tableId
      ? { ...t, guestIds: [...uniqueFiniteIds(t.guestIds), gid] }
      : t
  );
  return { ok: true, tables: nextTables };
}

/**
 * Pure move enforcing the invariant: removes guestId from EVERY table !== toId
 * and appends it to toId while preserving reserve status from fromId.
 */
export function applyMoveGuest(tables, fromId, toId, guestId) {
  const list = Array.isArray(tables) ? tables : [];
  const gid = Number(guestId);
  const fromTable = list.find((t) => t && t.id === fromId);
  const target = list.find((t) => t && t.id === toId);

  if (!fromTable || !target || fromId === toId || !Number.isFinite(gid)) {
    return { ok: false, reason: "invalid_table", tables: list };
  }

  const sourceIds = Array.isArray(fromTable.guestIds) ? fromTable.guestIds : [];
  if (!sourceIds.some((id) => Number(id) === gid)) {
    return { ok: false, reason: "not_in_source", tables: list };
  }

  const targetIds = Array.isArray(target.guestIds) ? target.guestIds : [];
  if (targetIds.some((id) => Number(id) === gid)) {
    return { ok: false, reason: "already_in_target", tables: list };
  }

  const wasReserve =
    Array.isArray(fromTable.reserveGuestIds) &&
    fromTable.reserveGuestIds.some((id) => Number(id) === gid);

  const nextTables = list.map((t) => {
    if (!t) return t;
    if (t.id === toId) {
      const prevGuestIds = uniqueFiniteIds(t.guestIds);
      const prevResIds = uniqueFiniteIds(t.reserveGuestIds);
      return {
        ...t,
        guestIds: prevGuestIds.includes(gid) ? prevGuestIds : [...prevGuestIds, gid],
        reserveGuestIds:
          wasReserve && !prevResIds.includes(gid) ? [...prevResIds, gid] : prevResIds,
      };
    }
    const prevGuestIds = Array.isArray(t.guestIds) ? t.guestIds : [];
    const prevResIds = Array.isArray(t.reserveGuestIds) ? t.reserveGuestIds : [];
    const hasGuest = prevGuestIds.some((id) => Number(id) === gid);
    const hasRes = prevResIds.some((id) => Number(id) === gid);
    if (!hasGuest && !hasRes) return t;
    return {
      ...t,
      guestIds: prevGuestIds.filter((id) => Number(id) !== gid),
      reserveGuestIds: prevResIds.filter((id) => Number(id) !== gid),
    };
  });

  return { ok: true, wasReserve, tables: nextTables };
}

/**
 * 3-way set merge for table guestIds / reserveGuestIds.
 * Preserves remote order, applies local removals, and appends local additions.
 */
export function mergeTableGuestIds3Way(baseIds, localIds, remoteIds) {
  const base = uniqueFiniteIds(baseIds);
  const local = uniqueFiniteIds(localIds);
  const remote = uniqueFiniteIds(remoteIds);

  const baseSet = new Set(base);
  const localSet = new Set(local);
  const localAdded = local.filter((id) => !baseSet.has(id));
  const localRemoved = new Set(base.filter((id) => !localSet.has(id)));

  const merged = remote.filter((id) => !localRemoved.has(id));
  const mergedSet = new Set(merged);
  for (const id of localAdded) {
    if (!mergedSet.has(id)) {
      mergedSet.add(id);
      merged.push(id);
    }
  }
  return merged;
}

/**
 * Returns a Set of normalized guest names that appear 2+ times in `guests`.
 */
export function getDuplicateGuestNameSet(guests) {
  const counts = new Map();
  for (const g of Array.isArray(guests) ? guests : []) {
    const key = normalizeGuestNameKey(g?.name);
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const dupSet = new Set();
  for (const [key, count] of counts.entries()) {
    if (count >= 2) dupSet.add(key);
  }
  return dupSet;
}

/**
 * Formats a concise disambiguation label (category and/or last 4 phone digits)
 * only when the guest's normalized name appears in `duplicateNameSet`.
 */
export function formatGuestDisambiguator(guest, duplicateNameSet, { includeCategory = true } = {}) {
  if (!guest || !duplicateNameSet?.has(normalizeGuestNameKey(guest.name))) return "";
  const cat = includeCategory ? String(guest.category || "").trim() : "";
  const digits = String(guest.phone || "").replace(/\D/g, "");
  const last4 = digits.length >= 4 ? digits.slice(-4) : "";
  return [cat, last4 ? `טל׳ ${last4}` : ""].filter(Boolean).join(" · ");
}
