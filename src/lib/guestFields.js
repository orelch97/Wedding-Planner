/* Guest fields: four built-in suggestions plus couple-defined custom fields.
 * Definitions are shared per wedding (settings/guests.guestFields); custom values live on each guest under `custom`. */

export const BUILTIN_GUEST_FIELDS = [
  { key: "glatt", label: "גלאט", type: "bool", builtin: true },
  { key: "drinkers", label: "שותים", type: "number", builtin: true },
  { key: "probablyComing", label: "כנראה יבוא", type: "bool", builtin: true },
  { key: "considering", label: "לשקול", type: "bool", builtin: true },
];
const BUILTIN_KEYS = new Set(BUILTIN_GUEST_FIELDS.map((f) => f.key));
export const MAX_CUSTOM_GUEST_FIELDS = 12;
export const FIELD_LABEL_MAX = 30;

const cleanLabel = (value) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, FIELD_LABEL_MAX);

/** Always returns every built-in (in order, possibly marked deleted) followed by valid custom fields; unknown shapes are dropped. */
export function normalizeGuestFields(stored) {
  const list = Array.isArray(stored?.fields) ? stored.fields : Array.isArray(stored) ? stored : [];
  const byKey = new Map();
  for (const raw of list) {
    if (!raw || typeof raw !== "object" || typeof raw.key !== "string") continue;
    if (byKey.has(raw.key)) continue;
    byKey.set(raw.key, raw);
  }
  const builtins = BUILTIN_GUEST_FIELDS.map((def) => {
    const saved = byKey.get(def.key);
    return { ...def, label: cleanLabel(saved?.label) || def.label, hidden: saved?.hidden === true, deleted: saved?.deleted === true };
  });
  const custom = [];
  for (const raw of byKey.values()) {
    if (BUILTIN_KEYS.has(raw.key) || !/^c_[a-z0-9]{4,16}$/.test(raw.key)) continue;
    const label = cleanLabel(raw.label);
    if (!label || (raw.type !== "bool" && raw.type !== "number")) continue;
    custom.push({ key: raw.key, label, type: raw.type, builtin: false, hidden: raw.hidden === true, deleted: raw.deleted === true });
  }
  //  Every live field is kept; only the oldest deleted ones are trimmed so a long history can't crowd out new fields.
  const live = custom.filter((f) => !f.deleted);
  const deleted = custom.filter((f) => f.deleted).slice(-MAX_CUSTOM_GUEST_FIELDS * 2);
  return { v: 1, fields: [...builtins, ...live, ...deleted] };
}

export const activeGuestFields = (config) => config.fields.filter((f) => !f.hidden && !f.deleted);
export const isFieldActive = (config, key) => activeGuestFields(config).some((f) => f.key === key);

export function newCustomFieldKey(existing = []) {
  const taken = new Set(existing.map((f) => f.key));
  let key;
  do key = `c_${Math.random().toString(36).slice(2, 10)}`; while (taken.has(key) || key.length < 6);
  return key;
}

export function guestFieldValue(guest, field) {
  if (field.builtin) return field.type === "number" ? Math.max(0, Number(guest?.[field.key]) || 0) : !!guest?.[field.key];
  const raw = guest?.custom?.[field.key];
  return field.type === "number" ? Math.max(0, Number(raw) || 0) : raw === true;
}

export function withGuestFieldValue(guest, field, value) {
  if (field.builtin) return { ...guest, [field.key]: value };
  const custom = { ...(guest.custom || {}) };
  const clean = field.type === "number" ? Math.max(0, Math.round(Number(value) || 0)) : value === true;
  if (clean === false || clean === 0) delete custom[field.key];
  else custom[field.key] = clean;
  return { ...guest, custom };
}

/** Keeps only `c_…` keys holding booleans or non-negative finite numbers. */
export function sanitizeCustomValues(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!/^c_[a-z0-9]{4,16}$/.test(key)) continue;
    if (value === true) out[key] = true;
    else if (typeof value === "number" && Number.isFinite(value) && value > 0) out[key] = Math.round(value);
  }
  return out;
}

/** True when a guest "has" the field: a checked yes/no or a number above zero. */
export const guestHasField = (guest, field) => {
  const value = guestFieldValue(guest, field);
  return field.type === "number" ? value > 0 : value;
};
