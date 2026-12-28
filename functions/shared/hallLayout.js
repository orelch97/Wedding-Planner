// GENERATED from src/lib by scripts/sync-functions-shared.mjs — edit the source, not this copy.
/* =========================================================================
 *  hallLayout.js — Pure hall map model, geometry, normalization & iPlan
 *  sketch seed planner. Zero DOM / Firebase dependencies so it is 100%
 *  unit-testable in Node via:
 *    npm run test:hall
 * ====================================================================== */

import { extractTableNumber } from "./iplanSeatingPush.js";

export const HALL_WORLD = { width: 813, height: 768 };
export const HALL_BOUNDS = { x: 100, y: 176, w: 666, h: 516 };

export const TABLE_SHAPES = {
  round: { label: "עגול", w: 36, h: 36 },
  square: { label: "מרובע", w: 32, h: 32 },
  rect: { label: "מלבני", w: 50, h: 22 },
  knight: { label: "אבירים", w: 86, h: 20 },
};

export const TABLE_FINISHES = {
  linen: "מפה לבנה",
  wood: "עץ",
};

export const DECOR_KINDS = {
  bar: { label: "בר", w: 88, h: 62 },
  stage: { label: "במה", w: 120, h: 50 },
  dance: { label: "רחבת ריקודים", w: 140, h: 110 },
  dj: { label: "עמדת DJ", w: 64, h: 36 },
  chuppah: { label: "חופה", w: 72, h: 72 },
  stand: { label: "עמדה", w: 70, h: 44 },
};

export const GROUP_COLORS = [
  "#e9c46a",
  "#7fb8e6",
  "#9cc58a",
  "#5fc7b8",
  "#f29bb1",
  "#b9a3e8",
  "#f2a46b",
  "#d9d4ca",
  "#94a3b8",
  "#f6bd60",
];

// Exact 36 tables (5-40) matching the verified iPlan sketch (813x768) & Step 0 ground truth.
export const IPLAN_SEED_TABLES = [
  { num: 19, x: 178, y: 225, shape: "square", finish: "wood", rotation: 0 },
  { num: 18, x: 242, y: 225, shape: "round", finish: "wood", rotation: 0 },
  { num: 32, x: 312, y: 225, shape: "square", finish: "linen", rotation: 0 },
  { num: 17, x: 178, y: 290, shape: "round", finish: "wood", rotation: 0 },
  { num: 15, x: 242, y: 290, shape: "square", finish: "wood", rotation: 0 },
  { num: 38, x: 312, y: 290, shape: "square", finish: "linen", rotation: 0 },
  { num: 14, x: 178, y: 350, shape: "square", finish: "wood", rotation: 0 },
  { num: 16, x: 242, y: 350, shape: "square", finish: "linen", rotation: 0 },
  { num: 35, x: 315, y: 387, shape: "knight", finish: "wood", rotation: 90 },
  { num: 9, x: 178, y: 418, shape: "square", finish: "linen", rotation: 0 },
  { num: 10, x: 242, y: 418, shape: "square", finish: "linen", rotation: 0 },
  { num: 39, x: 178, y: 483, shape: "square", finish: "linen", rotation: 0 },
  { num: 7, x: 262, y: 483, shape: "rect", finish: "wood", rotation: 0 },
  { num: 40, x: 178, y: 545, shape: "square", finish: "linen", rotation: 0 },
  { num: 8, x: 262, y: 545, shape: "rect", finish: "wood", rotation: 0 },
  { num: 23, x: 510, y: 225, shape: "round", finish: "wood", rotation: 0 },
  { num: 26, x: 575, y: 225, shape: "square", finish: "wood", rotation: 0 },
  { num: 37, x: 510, y: 290, shape: "square", finish: "linen", rotation: 0 },
  { num: 27, x: 575, y: 290, shape: "round", finish: "wood", rotation: 0 },
  { num: 36, x: 510, y: 387, shape: "knight", finish: "wood", rotation: 90 },
  { num: 25, x: 575, y: 350, shape: "square", finish: "wood", rotation: 0 },
  { num: 12, x: 575, y: 418, shape: "square", finish: "linen", rotation: 0 },
  { num: 6, x: 560, y: 483, shape: "rect", finish: "wood", rotation: 0 },
  { num: 5, x: 560, y: 545, shape: "rect", finish: "wood", rotation: 0 },
  { num: 20, x: 640, y: 225, shape: "square", finish: "linen", rotation: 0 },
  { num: 28, x: 705, y: 225, shape: "square", finish: "linen", rotation: 0 },
  { num: 24, x: 640, y: 290, shape: "square", finish: "wood", rotation: 0 },
  { num: 30, x: 705, y: 290, shape: "square", finish: "linen", rotation: 0 },
  { num: 22, x: 640, y: 350, shape: "square", finish: "linen", rotation: 0 },
  { num: 21, x: 705, y: 350, shape: "square", finish: "linen", rotation: 0 },
  { num: 11, x: 640, y: 418, shape: "square", finish: "linen", rotation: 0 },
  { num: 13, x: 705, y: 418, shape: "square", finish: "linen", rotation: 0 },
  { num: 29, x: 640, y: 483, shape: "square", finish: "linen", rotation: 0 },
  { num: 34, x: 705, y: 483, shape: "square", finish: "linen", rotation: 0 },
  { num: 33, x: 640, y: 545, shape: "square", finish: "linen", rotation: 0 },
  { num: 31, x: 705, y: 545, shape: "square", finish: "linen", rotation: 0 },
];

export const IPLAN_SEED_DECOR = [
  { id: "d1", kind: "bar", label: "בר", x: 412, y: 391, w: 88, h: 62, rot: 0 },
  { id: "d2", kind: "stand", label: "עמדה", x: 419, y: 646, w: 70, h: 44, rot: 0 },
];

const clampNum = (v, min, max) => Math.max(min, Math.min(max, v));

export function normalizeTableShape(shape, type) {
  if (type === "knight" || shape === "knight") return "knight";
  return ["round", "square", "rect"].includes(shape) ? shape : "square";
}

export function normalizeTableFinish(finish) {
  return finish === "wood" ? "wood" : "linen";
}

export function normalizeTableRotation(rot) {
  const n = Number(rot);
  if (!Number.isFinite(n)) return 0;
  return ((Math.round(n) % 360) + 360) % 360;
}

export function normalizeDecorItem(item, fallbackId = "d1") {
  if (!item || typeof item !== "object") return null;
  const kind = Object.hasOwn(DECOR_KINDS, item.kind) ? item.kind : "stand";
  const def = DECOR_KINDS[kind];
  const x = Number.isFinite(Number(item.x)) ? Math.round(Number(item.x)) : 410;
  const y = Number.isFinite(Number(item.y)) ? Math.round(Number(item.y)) : 420;
  const w = Number.isFinite(Number(item.w)) ? clampNum(Math.round(Number(item.w)), 24, 320) : def.w;
  const h = Number.isFinite(Number(item.h)) ? clampNum(Math.round(Number(item.h)), 20, 260) : def.h;
  return {
    id: String(item.id || fallbackId).slice(0, 40),
    kind,
    label: String(item.label ?? def.label).trim().slice(0, 40) || def.label,
    x,
    y,
    w,
    h,
    rot: normalizeTableRotation(item.rot),
  };
}

export function normalizeBackgroundCrop(raw) {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const parseEdge = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? clampNum(Math.round(n), 0, 35) : 0;
  };
  let top = parseEdge(raw.top);
  let right = parseEdge(raw.right);
  let bottom = parseEdge(raw.bottom);
  let left = parseEdge(raw.left);
  if (left + right > 60) {
    right = Math.max(0, 60 - left);
  }
  if (top + bottom > 60) {
    bottom = Math.max(0, 60 - top);
  }
  return { top, right, bottom, left };
}

export function computeBackgroundClipRect(crop, world = HALL_WORLD) {
  const safeWorld = world && Number.isFinite(world.width) && Number.isFinite(world.height) ? world : HALL_WORLD;
  const norm = normalizeBackgroundCrop(crop);
  const leftPct = norm?.left || 0;
  const rightPct = norm?.right || 0;
  const topPct = norm?.top || 0;
  const bottomPct = norm?.bottom || 0;
  const x = (leftPct / 100) * safeWorld.width;
  const y = (topPct / 100) * safeWorld.height;
  const w = Math.max(80, safeWorld.width * (1 - (leftPct + rightPct) / 100));
  const h = Math.max(80, safeWorld.height * (1 - (topPct + bottomPct) / 100));
  return {
    x,
    y,
    w,
    h,
    hasCrop: topPct > 0 || rightPct > 0 || bottomPct > 0 || leftPct > 0,
  };
}

export function computeFallbackAutoCrop({ placedTables = [], decor = [], world = HALL_WORLD } = {}) {
  const tables = Array.isArray(placedTables)
    ? placedTables.filter((t) => t && t.x != null && t.y != null && Number.isFinite(Number(t.y)))
    : [];
  if (tables.length < 4) return { top: 0, right: 0, bottom: 0, left: 0 };

  let minTableTopY = Infinity;
  for (const t of tables) {
    const isVertKnight = t.shape === "knight" && normalizeTableRotation(t.rotation) % 180 === 90;
    const topY = Number(t.y) - (isVertKnight ? 50 : 26);
    if (topY < minTableTopY) minTableTopY = topY;
  }
  let minDecorTopY = Infinity;
  for (const d of Array.isArray(decor) ? decor : []) {
    if (!d || !Number.isFinite(Number(d.y))) continue;
    const topY = Number(d.y) - Number(d.h || 40) / 2;
    if (topY < minDecorTopY) minDecorTopY = topY;
  }

  const minContentTopY = Math.min(minTableTopY, minDecorTopY);
  const safeTopY = minContentTopY - 26;
  if (!Number.isFinite(safeTopY) || safeTopY < 54) {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const safeHeight = world && Number.isFinite(world.height) && world.height > 0 ? world.height : HALL_WORLD.height;
  return {
    top: clampNum(Math.round((safeTopY / safeHeight) * 100), 0, 28),
    right: 0,
    bottom: 0,
    left: 0,
  };
}

export function normalizeHallLayout(raw) {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const world = obj.world && typeof obj.world === "object" ? obj.world : {};
  const width = Number.isFinite(Number(world.width)) ? clampNum(Math.round(Number(world.width)), 300, 3000) : HALL_WORLD.width;
  const height = Number.isFinite(Number(world.height)) ? clampNum(Math.round(Number(world.height)), 300, 3000) : HALL_WORLD.height;
  const opacityRaw = Number(obj.backgroundOpacity);
  const backgroundOpacity = Number.isFinite(opacityRaw) ? clampNum(opacityRaw, 0.1, 1) : 0.55;
  const decor = Array.isArray(obj.decor)
    ? obj.decor.map((d, i) => normalizeDecorItem(d, `d${i + 1}`)).filter(Boolean)
    : [];
  const meta = obj.meta && typeof obj.meta === "object" ? obj.meta : {};
  return {
    enabled: Boolean(obj.enabled),
    world: { width, height },
    backgroundUrl: typeof obj.backgroundUrl === "string" ? obj.backgroundUrl : "",
    backgroundOpacity,
    backgroundCrop: normalizeBackgroundCrop(obj.backgroundCrop),
    decor,
    meta: {
      seededFrom: typeof meta.seededFrom === "string" ? meta.seededFrom : "",
      updatedAt: typeof meta.updatedAt === "string" ? meta.updatedAt : null,
    },
  };
}

export function getTableCapacity(tableOrType) {
  if (tableOrType && typeof tableOrType === "object") {
    const raw = tableOrType.capacity;
    if (raw != null && raw !== "") {
      const n = Number(raw);
      if (Number.isInteger(n) && n >= 2 && n <= 48) return n;
    }
    return tableOrType.type === "knight" || tableOrType.shape === "knight" ? 24 : 12;
  }
  return tableOrType === "knight" ? 24 : 12;
}

function spread(n, len) {
  if (n <= 0) return [];
  if (n === 1) return [0];
  return Array.from({ length: n }, (_, i) => -len / 2 + (i * len) / (n - 1));
}

/**
 * Clockwise chair coordinates [x, y, angleDeg] around an unrotated table.
 * Generates EXACTLY `cap` slots for any integer capacity (2..48).
 */
export function getChairSlots(shape = "square", cap = 12) {
  const safeShape = TABLE_SHAPES[shape] ? shape : "square";
  const { w, h } = TABLE_SHAPES[safeShape];
  const off = 6.2;
  const count = clampNum(Math.round(Number(cap) || (safeShape === "knight" ? 24 : 12)), 2, 48);

  if (safeShape === "round") {
    return Array.from({ length: count }, (_, i) => {
      const a = (-90 + (i * 360) / count) * (Math.PI / 180);
      const r = w / 2 + off;
      return [Math.cos(a) * r, Math.sin(a) * r, (i * 360) / count];
    });
  }

  let nTop;
  let nBottom;
  let nRight;
  let nLeft;
  if (safeShape === "square") {
    const base = Math.floor(count / 4);
    const rem = count % 4;
    nTop = base + (rem >= 1 ? 1 : 0);
    nBottom = base + (rem >= 2 ? 1 : 0);
    nRight = base + (rem >= 3 ? 1 : 0);
    nLeft = base;
  } else {
    const endCount = count >= 8 ? 2 : count >= 4 ? 1 : 0;
    const remLong = Math.max(0, count - endCount * 2);
    nTop = Math.ceil(remLong / 2);
    nBottom = Math.floor(remLong / 2);
    nRight = endCount;
    nLeft = endCount;
  }

  const lenX = w * (safeShape === "square" ? 0.7 : 0.82);
  const lenY = h * (safeShape === "square" ? 0.7 : 0.5);
  const top = spread(nTop, lenX).map((x) => [x, -(h / 2 + off), 0]);
  const right = spread(nRight, lenY).map((y) => [w / 2 + off, y, 90]);
  const bottom = [...spread(nBottom, lenX)].reverse().map((x) => [x, h / 2 + off, 180]);
  const left = [...spread(nLeft, lenY)].reverse().map((y) => [-(w / 2 + off), y, 270]);
  return [...top, ...right, ...bottom, ...left];
}

function guestSeatsForSeed(guest) {
  const base = Math.max(1, Math.round(Number(guest?.seats) || 1));
  if (guest?.rsvp === "confirmed" && guest.attendingCount != null && Number(guest.attendingCount) > 0) {
    return Math.round(Number(guest.attendingCount));
  }
  return base;
}

export function compareTablesByOrder(a, b) {
  const numA = extractTableNumber(a?.name);
  const numB = extractTableNumber(b?.name);
  if (numA != null && numB != null && numA !== numB) {
    return numA - numB;
  }
  if (numA != null && numB == null) return -1;
  if (numA == null && numB != null) return 1;
  const cmp = String(a?.name || "").localeCompare(String(b?.name || ""), "he", {
    numeric: true,
    sensitivity: "base",
  });
  if (cmp !== 0) return cmp;
  return (Number(a?.id) || 0) - (Number(b?.id) || 0);
}

/**
 * Pure idempotent planner for loading the verified 36-table iPlan hall layout.
 * - Matches existing tables flexibly by extracted table number ("5", "שולחן 5", "#5").
 * - Preserves 100% of existing `id`, `name`, `subtitle`, and `guestIds`.
 * - Warns and refuses to shrink a knight table if it currently seats > 12 people.
 * - Creates missing tables empty.
 */
export function planIplanHallSeed({ tables = [], guests = [], nextIdFn = null } = {}) {
  const guestById = new Map();
  for (const g of Array.isArray(guests) ? guests : []) {
    if (g && g.id != null) guestById.set(g.id, g);
  }

  const nextTables = (Array.isArray(tables) ? tables : []).map((t) => ({
    ...t,
    guestIds: Array.isArray(t.guestIds) ? [...t.guestIds] : [],
  }));

  let maxId = nextTables.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0);
  const allocId = () => {
    if (typeof nextIdFn === "function") return nextIdFn(nextTables);
    maxId += 1;
    return maxId;
  };

  const indexByNum = new Map();
  for (let i = 0; i < nextTables.length; i++) {
    const num = extractTableNumber(nextTables[i].name);
    if (num != null && !indexByNum.has(num)) {
      indexByNum.set(num, i);
    }
  }

  let updatedCount = 0;
  let createdCount = 0;
  let preservedGuestsCount = 0;
  const warnings = [];

  for (const seed of IPLAN_SEED_TABLES) {
    const existingIdx = indexByNum.get(seed.num);
    const seedType = seed.shape === "knight" ? "knight" : "standard";

    if (existingIdx != null) {
      const existing = nextTables[existingIdx];
      const usedSeats = existing.guestIds.reduce((sum, gid) => {
        const g = guestById.get(gid);
        return sum + (g ? guestSeatsForSeed(g) : 0);
      }, 0);
      preservedGuestsCount += existing.guestIds.length;

      let finalType = seedType;
      let finalShape = seed.shape;
      if (existing.type === "knight" && seedType !== "knight" && usedSeats > 12) {
        finalType = "knight";
        finalShape = "knight";
        warnings.push(
          `שולחן ${seed.num} (${existing.name}) נשאר כשולחן אבירים (24) כי יושבים בו כרגע ${usedSeats} מקומות.`
        );
      }

      nextTables[existingIdx] = {
        ...existing,
        type: finalType,
        x: seed.x,
        y: seed.y,
        rotation: normalizeTableRotation(seed.rotation),
        shape: finalShape,
        finish: normalizeTableFinish(seed.finish),
      };
      updatedCount += 1;
    } else {
      const created = {
        id: allocId(),
        name: `שולחן ${seed.num}`,
        subtitle: "",
        type: seedType,
        guestIds: [],
        x: seed.x,
        y: seed.y,
        rotation: normalizeTableRotation(seed.rotation),
        shape: seed.shape,
        finish: normalizeTableFinish(seed.finish),
      };
      nextTables.push(created);
      indexByNum.set(seed.num, nextTables.length - 1);
      createdCount += 1;
    }
  }

  nextTables.sort(compareTablesByOrder);

  return {
    nextTables,
    nextDecor: IPLAN_SEED_DECOR.map((d) => ({ ...d })),
    updatedCount,
    createdCount,
    preservedGuestsCount,
    warnings,
  };
}

/**
 * Pure planner to swap all seated guests (and their reserve flags, plus
 * optionally subtitles) between two tables while keeping each table's
 * geometry, id, name, type, and custom capacity untouched.
 */
export function planTableSwap({
  tables = [],
  guests = [],
  sourceId,
  targetId,
  swapSubtitles = true,
} = {}) {
  const list = Array.isArray(tables) ? tables : [];
  const srcIdx = list.findIndex((t) => t && t.id === sourceId);
  const dstIdx = list.findIndex((t) => t && t.id === targetId);
  if (srcIdx < 0 || dstIdx < 0 || sourceId === targetId) {
    return { ok: false, reason: "invalid_tables", nextTables: list, warnings: [] };
  }

  const guestById = new Map();
  for (const g of Array.isArray(guests) ? guests : []) {
    if (g && g.id != null) guestById.set(g.id, g);
  }

  const src = list[srcIdx];
  const dst = list[dstIdx];
  const srcGuests = Array.isArray(src.guestIds) ? [...src.guestIds] : [];
  const dstGuests = Array.isArray(dst.guestIds) ? [...dst.guestIds] : [];
  const srcReserves = Array.isArray(src.reserveGuestIds)
    ? src.reserveGuestIds.filter((id) => srcGuests.includes(id))
    : [];
  const dstReserves = Array.isArray(dst.reserveGuestIds)
    ? dst.reserveGuestIds.filter((id) => dstGuests.includes(id))
    : [];

  const sumSeats = (ids) =>
    ids.reduce((sum, gid) => {
      const g = guestById.get(gid);
      return sum + (g ? guestSeatsForSeed(g) : 0);
    }, 0);

  const sourceSeats = sumSeats(srcGuests);
  const targetSeats = sumSeats(dstGuests);
  const sourceCap = getTableCapacity(src);
  const targetCap = getTableCapacity(dst);

  const warnings = [];
  if (sourceSeats > targetCap) {
    warnings.push(
      `העברת ${sourceSeats} מקומות מ־${src.name} ל־${dst.name} חורגת מהקיבולת (${targetCap}).`
    );
  }
  if (targetSeats > sourceCap) {
    warnings.push(
      `העברת ${targetSeats} מקומות מ־${dst.name} ל־${src.name} חורגת מהקיבולת (${sourceCap}).`
    );
  }

  const nextTables = list.map((t, i) => {
    if (i === srcIdx) {
      return {
        ...t,
        guestIds: dstGuests,
        reserveGuestIds: dstReserves,
        ...(swapSubtitles ? { subtitle: String(dst.subtitle ?? "") } : {}),
      };
    }
    if (i === dstIdx) {
      return {
        ...t,
        guestIds: srcGuests,
        reserveGuestIds: srcReserves,
        ...(swapSubtitles ? { subtitle: String(src.subtitle ?? "") } : {}),
      };
    }
    return t;
  });

  return {
    ok: true,
    nextTables,
    sourceSeats,
    targetSeats,
    sourceCap,
    targetCap,
    hasOverflow: warnings.length > 0,
    warnings,
  };
}
