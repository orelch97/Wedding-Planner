// GENERATED from src/lib by scripts/sync-functions-shared.mjs — edit the source, not this copy.
/* =========================================================================
 *  entityMap.js — המרה בין מסמכי Firestore לאובייקטים של האפליקציה
 *  ------------------------------------------------------------------------
 *  מודול טהור, בלי שום import. זה מכוון: אלה הפונקציות שקובעות מה המשתמש
 *  רואה בכל שדה בכל מסך, והן חייבות להיות ניתנות לבדיקה בלי דפדפן ובלי
 *  חיבור ל-Firebase. scripts/entity-map-test.mjs מריץ אותן מול הנתונים
 *  האמיתיים שיוצאו מ-CockroachDB.
 * ====================================================================== */

export const CHECKLIST_ASSIGNEES = ["both", "bride", "groom"];

/** Custom guest field values: only `c_…` keys with `true` or a positive whole number survive. */
function customGuestValues(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!/^c_[a-z0-9]{4,16}$/.test(key)) continue;
    if (value === true) out[key] = true;
    else if (typeof value === "number" && Number.isFinite(value) && value > 0) out[key] = Math.round(value);
  }
  return out;
}

/** A real calendar date in YYYY-MM-DD form (rejects e.g. 2026-02-31). */
export function isValidIsoDate(value) {
  const text = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

export const ENTITIES = {
  guests: {
    col: "guests",
    toDoc: (g) => ({
      id: Number(g.id),
      name: String(g.name ?? ""),
      phone: g.phone ?? "",
      category: g.category ?? "",
      seats: Number(g.seats) || 1,
      mention: g.mention ?? "",
      source: g.source ?? "",
      probablyComing: !!g.probablyComing,
      considering: !!g.considering,
      glatt: !!g.glatt,
      drinkers: Math.max(0, Number(g.drinkers) || 0),
      rsvp: g.rsvp ?? "pending",
      gift: Number(g.gift) || 0,
      giftMethod: String(g.giftMethod ?? ""),
      attendingCount: g.attendingCount == null ? null : Number(g.attendingCount),
      iplanNotes: String(g.iplanNotes ?? ""),
      custom: customGuestValues(g.custom),
    }),
    fromDoc: (r) => ({
      id: Number(r.id),
      name: r.name ?? "",
      phone: r.phone ?? "",
      category: r.category ?? "",
      seats: Number(r.seats) || 1,
      mention: r.mention ?? "",
      source: r.source ?? "",
      probablyComing: !!r.probablyComing,
      considering: !!r.considering,
      glatt: !!r.glatt,
      drinkers: Math.max(0, Number(r.drinkers) || 0),
      rsvp: r.rsvp ?? "pending",
      gift: Number(r.gift) || 0,
      giftMethod: String(r.giftMethod ?? ""),
      attendingCount: r.attendingCount == null ? null : Number(r.attendingCount),
      iplanNotes: String(r.iplanNotes ?? ""),
      custom: customGuestValues(r.custom),
    }),
  },
  tables: {
    col: "tables",
    toDoc: (t) => {
      const isKnight = t.type === "knight" || t.shape === "knight";
      const type = isKnight ? "knight" : "standard";
      const shape = isKnight
        ? "knight"
        : ["round", "square", "rect"].includes(t.shape)
        ? t.shape
        : "square";
      const rotation = Number.isFinite(Number(t.rotation))
        ? ((Math.round(Number(t.rotation)) % 360) + 360) % 360
        : 0;
      const x = t.x != null && Number.isFinite(Number(t.x)) ? Math.round(Number(t.x)) : null;
      const y = t.y != null && Number.isFinite(Number(t.y)) ? Math.round(Number(t.y)) : null;
      const finish = t.finish === "wood" ? "wood" : "linen";
      const uniqueGuestIds = Array.isArray(t.guestIds)
        ? Array.from(new Set(t.guestIds.map(Number).filter((n) => Number.isFinite(n))))
        : [];
      const guestSet = new Set(uniqueGuestIds);
      const reserveGuestIds = Array.isArray(t.reserveGuestIds)
        ? Array.from(new Set(t.reserveGuestIds.map(Number).filter((n) => Number.isFinite(n) && guestSet.has(n))))
        : [];
      const capNum = Number(t.capacity);
      const capacity =
        t.capacity != null && t.capacity !== "" && Number.isInteger(capNum) && capNum >= 2 && capNum <= 48
          ? capNum
          : null;
      return {
        id: Number(t.id),
        name: String(t.name ?? ""),
        subtitle: String(t.subtitle ?? ""),
        type,
        guestIds: uniqueGuestIds,
        reserveGuestIds,
        capacity,
        x,
        y,
        rotation,
        shape,
        finish,
      };
    },
    fromDoc: (r) => {
      const isKnight = r.type === "knight" || r.shape === "knight";
      const type = isKnight ? "knight" : "standard";
      const shape = isKnight
        ? "knight"
        : ["round", "square", "rect"].includes(r.shape)
        ? r.shape
        : "square";
      const rotation = Number.isFinite(Number(r.rotation))
        ? ((Math.round(Number(r.rotation)) % 360) + 360) % 360
        : 0;
      const x = r.x != null && Number.isFinite(Number(r.x)) ? Math.round(Number(r.x)) : null;
      const y = r.y != null && Number.isFinite(Number(r.y)) ? Math.round(Number(r.y)) : null;
      const finish = r.finish === "wood" ? "wood" : "linen";
      const uniqueGuestIds = Array.isArray(r.guestIds)
        ? Array.from(new Set(r.guestIds.map(Number).filter((n) => Number.isFinite(n))))
        : [];
      const guestSet = new Set(uniqueGuestIds);
      const reserveGuestIds = Array.isArray(r.reserveGuestIds)
        ? Array.from(new Set(r.reserveGuestIds.map(Number).filter((n) => Number.isFinite(n) && guestSet.has(n))))
        : [];
      const capNum = Number(r.capacity);
      const capacity =
        r.capacity != null && r.capacity !== "" && Number.isInteger(capNum) && capNum >= 2 && capNum <= 48
          ? capNum
          : null;
      return {
        id: Number(r.id),
        name: r.name ?? "",
        subtitle: String(r.subtitle ?? ""),
        type,
        guestIds: uniqueGuestIds,
        reserveGuestIds,
        capacity,
        x,
        y,
        rotation,
        shape,
        finish,
      };
    },
  },
  vendors: {
    col: "vendors",
    toDoc: (v) => ({
      id: String(v.id ?? ""),
      ...(v.legacyId == null ? {} : { legacyId: String(v.legacyId) }),
      name: String(v.name ?? ""),
      type: v.type ?? "",
      phone: v.phone ?? "",
      email: v.email ?? "",
      contractCost: Number(v.contractCost) || 0,
      deposit: Number(v.deposit) || 0,
      notes: v.notes ?? "",
      tasks: Array.isArray(v.tasks) ? v.tasks : [],
    }),
    fromDoc: (r) => ({
      id: String(r.id ?? ""),
      ...(r.legacyId == null ? {} : { legacyId: String(r.legacyId) }),
      name: r.name ?? "",
      type: r.type ?? "",
      phone: r.phone ?? "",
      email: r.email ?? "",
      contractCost: Number(r.contractCost) || 0,
      deposit: Number(r.deposit) || 0,
      notes: r.notes ?? "",
      tasks: Array.isArray(r.tasks) ? r.tasks : [],
    }),
  },
  budget: {
    col: "budget",
    toDoc: (b) => ({
      id: Number(b.id),
      category: String(b.category ?? ""),
      expected: Number(b.expected) || 0,
      actual: Number(b.actual) || 0,
      paid: Number(b.paid) || 0,
      paymentMethod: String(b.paymentMethod ?? ""),
      notes: String(b.notes ?? ""),
      //  Number(null) הוא 0, ולכן ריקנות נבדקת במפורש: סעיף ידני שומר null.
      vendorId: b.vendorId == null ? null : String(b.vendorId),
    }),
    fromDoc: (r) => ({
      id: Number(r.id),
      category: r.category ?? "",
      expected: Number(r.expected) || 0,
      actual: Number(r.actual) || 0,
      paid: Number(r.paid) || 0,
      paymentMethod: String(r.paymentMethod ?? ""),
      notes: String(r.notes ?? ""),
      vendorId: r.vendorId == null ? null : String(r.vendorId),
    }),
  },
  checklist: {
    col: "checklist",
    toDoc: (c) => ({
      id: Number(c.id),
      title: String(c.title ?? ""),
      category: String(c.category ?? ""),
      assignee: String(c.assignee || "both"),
      notes: String(c.notes ?? ""),
      dueDate: isValidIsoDate(c.dueDate) ? String(c.dueDate) : "",
      done: !!c.done,
      position: Number(c.position) || 0,
    }),
    fromDoc: (r) => ({
      id: Number(r.id),
      title: r.title ?? "",
      category: r.category ?? "",
      assignee: String(r.assignee || "both"),
      notes: String(r.notes ?? ""),
      dueDate: isValidIsoDate(r.dueDate) ? String(r.dueDate) : "",
      done: !!r.done,
      position: Number(r.position) || 0,
    }),
  },
};

export const ENTITY_KEYS = Object.keys(ENTITIES);
