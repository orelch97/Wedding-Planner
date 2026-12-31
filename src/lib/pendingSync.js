/* Unsynced-change journal: rows that differ from the last confirmed cloud copy survive a reload
 * and are re-applied on the next load instead of being overwritten by the cloud snapshot. */
import { ENTITIES } from "./entityMap.js";
import { mergeTableGuestIds3Way } from "./seatingIntegrity.js";

const normalizeId = (key, id) => (key === "vendors" ? String(id) : Number(id));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Rows edited/added locally and ids removed locally, relative to the synced baseline. */
export function computePending(key, rows, prevIds, baseline) {
  const cfg = ENTITIES[key];
  const upserts = [];
  for (const row of rows) {
    const base = baseline.get(normalizeId(key, row.id));
    if (!base || !same(cfg.toDoc(row), cfg.toDoc(base))) upserts.push({ row, base: base ?? null });
  }
  const current = new Set(rows.map((row) => normalizeId(key, row.id)));
  const removes = [...prevIds]
    .filter((id) => !current.has(normalizeId(key, id)))
    .map((id) => ({ id, base: baseline.get(normalizeId(key, id)) ?? null }));
  return { upserts, removes };
}

export const isPendingEmpty = (pending) => !pending || (!pending.upserts?.length && !pending.removes?.length);

/**
 * Three-way merge of one record. Returns the remote row with the local edits applied,
 * or null when both sides changed the same field to different values.
 */
export function mergeRow(key, local, base, remote) {
  const cfg = ENTITIES[key];
  const localDoc = cfg.toDoc(local);
  const baseDoc = cfg.toDoc(base);
  const remoteDoc = cfg.toDoc(remote);
  const merged = { ...remoteDoc };
  for (const field of Object.keys(localDoc)) {
    if (same(localDoc[field], baseDoc[field])) continue;
    if (!same(remoteDoc[field], baseDoc[field]) && !same(remoteDoc[field], localDoc[field])) {
      if (key === "tables" && (field === "guestIds" || field === "reserveGuestIds")) {
        merged[field] = mergeTableGuestIds3Way(baseDoc[field], localDoc[field], remoteDoc[field]);
        continue;
      }
      return null;
    }
    merged[field] = localDoc[field];
  }
  return { ...cfg.fromDoc(merged), _version: remote._version };
}

/**
 * Re-applies a saved journal on top of freshly loaded cloud rows.
 * `applied` counts local changes put back on screen (they sync from there); `conflicts` lists
 * local edits that could not be applied because the same fields changed elsewhere.
 */
export function reapplyPending(key, remoteRows, pending) {
  const cfg = ENTITIES[key];
  const rows = remoteRows.map((row) => row);
  const indexById = new Map(rows.map((row, index) => [normalizeId(key, row.id), index]));
  const conflicts = [];
  let applied = 0;

  for (const { row, base } of pending?.upserts || []) {
    const id = normalizeId(key, row.id);
    const index = indexById.get(id);
    const remote = index == null ? null : rows[index];
    if (!base) {
      if (!remote) {
        indexById.set(id, rows.push(row) - 1);
        applied += 1;
      } else if (!same(cfg.toDoc(row), cfg.toDoc(remote))) {
        conflicts.push({ row, reason: "exists" });
      }
      continue;
    }
    if (!remote) {
      conflicts.push({ row, reason: "deleted" });
      continue;
    }
    if (same(cfg.toDoc(row), cfg.toDoc(remote))) continue;
    const merged = mergeRow(key, row, base, remote);
    if (merged) {
      rows[index] = merged;
      applied += 1;
    } else {
      conflicts.push({ row, reason: "changed" });
    }
  }

  const removed = new Set();
  for (const { id: rawId, base } of pending?.removes || []) {
    const id = normalizeId(key, rawId);
    const index = indexById.get(id);
    if (index == null) continue;
    if (base && Number(rows[index]._version) === Number(base._version)) {
      removed.add(id);
      applied += 1;
    } else {
      conflicts.push({ row: rows[index], reason: "removed-changed" });
    }
  }

  return {
    rows: removed.size ? rows.filter((row) => !removed.has(normalizeId(key, row.id))) : rows,
    applied,
    conflicts,
  };
}
