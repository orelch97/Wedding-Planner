import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Armchair,
  ArrowLeftRight,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  MapPin,
  Maximize,
  Minimize,
  Minus,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Printer,
  RotateCw,
  Scan,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Undo2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import SeatingMoveMenu from "./SeatingMoveMenu.jsx";
import { HallMapSeedModal } from "./HallMapSeedModal.jsx";
import { HallSketchAiModal } from "./HallSketchAiModal.jsx";
import { SwapTableModal } from "./SwapTableModal.jsx";
import { extractTableNumber } from "../lib/iplanSeatingPush.js";
import {
  formatGuestDisambiguator,
  getDuplicateGuestNameSet,
} from "../lib/seatingIntegrity.js";
import {
  DECOR_KINDS,
  GROUP_COLORS,
  HALL_BOUNDS,
  HALL_WORLD,
  TABLE_FINISHES,
  TABLE_SHAPES,
  compareTablesByOrder,
  computeBackgroundClipRect,
  computeFallbackAutoCrop,
  getChairSlots,
  normalizeBackgroundCrop,
  normalizeTableFinish,
  normalizeTableRotation,
  normalizeTableShape,
  planIplanHallSeed,
} from "../lib/hallLayout.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const snap4 = (v) => Math.round(v / 4) * 4;

const STATUS_STYLE = {
  empty: { label: "ריק", ring: "#cbd5e1", text: "#64748b", chip: "bg-slate-100 text-slate-600" },
  partial: { label: "חלקי", ring: "#cca85e", text: "#8f7136", chip: "bg-gold-100 text-gold-700" },
  full: { label: "מלא", ring: "#8a9a6f", text: "#586843", chip: "bg-sage-100 text-sage-600" },
  over: { label: "חריגה", ring: "#e11d48", text: "#be123c", chip: "bg-rose-100 text-rose-700" },
};

function Palm({ x, y, s = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} filter="url(#hm-softShadow)">
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <ellipse
          key={a}
          cx="0"
          cy="-11"
          rx="4.2"
          ry="12"
          transform={`rotate(${a + (x % 20)})`}
          fill="url(#hm-leaf)"
        />
      ))}
      <circle r="3" fill="#3f6b2f" />
    </g>
  );
}

function Steps({ x, y, w, h, n, fill, line }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} fill={fill} />
      {Array.from({ length: n - 1 }, (_, i) => (
        <line
          key={i}
          x1={x}
          x2={x + w}
          y1={y + (h / n) * (i + 1)}
          y2={y + (h / n) * (i + 1)}
          stroke={line}
          strokeWidth="1"
        />
      ))}
    </g>
  );
}

function tableSvgShape(shape, pad, props = {}) {
  const def = TABLE_SHAPES[shape] || TABLE_SHAPES.square;
  if (shape === "round") {
    return <circle r={def.w / 2 + pad} {...props} />;
  }
  return (
    <rect
      x={-def.w / 2 - pad}
      y={-def.h / 2 - pad}
      width={def.w + pad * 2}
      height={def.h + pad * 2}
      rx={3 + pad}
      {...props}
    />
  );
}

function formatTableShortLabel(t) {
  const num = extractTableNumber(t?.name);
  if (num != null) return String(num);
  const raw = String(t?.name || "").trim();
  const stripped = raw.replace(/^שולחן\s+/u, "").trim();
  return (stripped || raw).slice(0, 8);
}

const PALM_COORDS = [
  [62, 205, 1.15], [80, 300, 1], [58, 395, 1.2], [84, 470, 0.95], [60, 560, 1.1],
  [80, 660, 1.2], [55, 740, 1], [786, 215, 1.1], [792, 305, 1], [781, 395, 1.2],
  [793, 485, 1], [782, 575, 1.15], [790, 665, 1.05], [785, 745, 1],
];

const COLUMNS_X = [122, 215, 342, 428, 535, 612, 700];

export default function HallMap({
  guests = [],
  tables = [],
  setTables,
  categories = [],
  canEdit = false,
  isAdmin = false,
  isOwner = false,
  hallLayout,
  onUpdateHallLayout,
  onUploadBackground,
  onAnalyzeSketch = null,
  assign,
  unassign,
  moveGuest,
  swapTables,
  toggleReserve,
  seatsUsed,
  guestSeats,
  tableCapacity,
  summary = null,
  seatingParityView = null,
  onOpenAuditForTable = null,
  notify,
  confirmDialog,
}) {
  const mapWrapRef = useRef(null);
  const svgRef = useRef(null);
  const fileInputRef = useRef(null);

  const [isMobileViewport, setIsMobileViewport] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches
  );
  const [expanded, setExpanded] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [justAssignedTableId, setJustAssignedTableId] = useState(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("waiting"); // "waiting" | "table"
  const [editMode, setEditMode] = useState(false);
  const [editSubTab, setEditSubTab] = useState("select"); // "select" | "elements" | "sketch"
  const [selectedTableId, setSelectedTableId] = useState(null);
  const [selectedDecorId, setSelectedDecorId] = useState(null);
  const [assignGuestId, setAssignGuestId] = useState(null);
  const [movingState, setMovingState] = useState(null); // { fromTableId, guestId }
  const [colorBy, setColorBy] = useState("occupancy"); // "occupancy" | "group"
  const [showSubtitles, setShowSubtitles] = useState(() => {
    try {
      const saved = localStorage.getItem("wp:hallMap:showSubtitles");
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const [activeGroupFilter, setActiveGroupFilter] = useState(null);
  const [tilt, setTilt] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [waitQuery, setWaitQuery] = useState("");
  const [waitCat, setWaitCat] = useState("all");
  const [waitSort, setWaitSort] = useState("default"); // "default" | "seats_desc" | "name"
  const [vb, setVb] = useState({ x: 84, y: 162, w: 698, h: 544 });
  const [hoverTip, setHoverTip] = useState(null);
  const [dragState, setDragState] = useState(null); // guest drag { guestId, x, y, overTableId }
  const [editDragOffset, setEditDragOffset] = useState(null); // { kind, id, x, y }
  const [uploadingBg, setUploadingBg] = useState(false);
  const [seedOpen, setSeedOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [highlightTableId, setHighlightTableId] = useState(null);
  const [addToTableOpen, setAddToTableOpen] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [addCat, setAddCat] = useState("all");
  const [addOnlyFits, setAddOnlyFits] = useState(true);
  const [quickEditingSub, setQuickEditingSub] = useState(false);
  const [quickSubDraft, setQuickSubDraft] = useState("");
  const [editUndoCount, setEditUndoCount] = useState(0);
  const [hostessMode, setHostessMode] = useState(false);
  const [hostessMatch, setHostessMatch] = useState(null); // { guest, table, isReserve }
  const [hostessQuery, setHostessQuery] = useState("");

  const effectiveCanEdit = canEdit && !hostessMode;

  const editUndoRef = useRef([]);
  const lastNudgeAtRef = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem("wp:hallMap:showSubtitles", showSubtitles ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [showSubtitles]);

  const layoutDecor = hallLayout?.decor;
  const layoutBgCrop = hallLayout?.backgroundCrop;
  const captureLayoutSnapshot = useCallback(
    () => ({
      tableLayouts: tables.map((t) => ({
        id: t.id,
        name: t.name,
        subtitle: String(t.subtitle ?? ""),
        type: t.type,
        capacity: t.capacity ?? null,
        x: t.x ?? null,
        y: t.y ?? null,
        rotation: t.rotation ?? 0,
        shape: normalizeTableShape(t.shape, t.type),
        finish: normalizeTableFinish(t.finish),
      })),
      decor: (layoutDecor || []).map((d) => ({ ...d })),
      backgroundCrop: layoutBgCrop ? { ...layoutBgCrop } : null,
    }),
    [tables, layoutDecor, layoutBgCrop]
  );

  const pushUndoSnapshot = useCallback(
    (snap = null) => {
      const nextSnap = snap || captureLayoutSnapshot();
      const stack = editUndoRef.current;
      stack.push(nextSnap);
      if (stack.length > 25) stack.shift();
      setEditUndoCount(stack.length);
    },
    [captureLayoutSnapshot]
  );

  const handleUndoEdit = useCallback(() => {
    const stack = editUndoRef.current;
    if (!stack.length) return;
    const snap = stack.pop();
    setEditUndoCount(stack.length);
    const snapById = new Map(snap.tableLayouts.map((l) => [l.id, l]));
    setTables((prev) => {
      const currentIds = new Set(prev.map((t) => t.id));
      // Restore geometry/metadata onto live tables WITHOUT touching guestIds or reserveGuestIds!
      const next = [];
      for (const t of prev) {
        const saved = snapById.get(t.id);
        if (saved) {
          next.push({
            ...t,
            name: saved.name,
            subtitle: saved.subtitle,
            type: saved.type,
            capacity: saved.capacity,
            x: saved.x,
            y: saved.y,
            rotation: saved.rotation,
            shape: saved.shape,
            finish: saved.finish,
          });
        } else if ((t.guestIds || []).length > 0) {
          // Never drop a table that gained seated guests on another device.
          next.push(t);
        }
      }
      // Restore tables that were deleted during edit mode as empty (guests remain safely unassigned or live).
      for (const saved of snap.tableLayouts) {
        if (!currentIds.has(saved.id)) {
          next.push({ ...saved, guestIds: [], reserveGuestIds: [] });
        }
      }
      return next;
    });
    onUpdateHallLayout?.((prev) => ({
      ...prev,
      decor: snap.decor.map((d) => ({ ...d })),
      backgroundCrop: snap.backgroundCrop ? { ...snap.backgroundCrop } : null,
    }));
    notify?.("הפעולה האחרונה בסקיצה בוטלה ✓", { tone: "info" });
  }, [setTables, onUpdateHallLayout, notify]);

  const panRef = useRef(null);
  const pinchRef = useRef(null);
  const pointersRef = useRef(new Map());
  const dragMoveRef = useRef(null);
  const guestDragRef = useRef(null);
  const decorSeqRef = useRef(1);
  const vbRef = useRef(vb);
  const [fitWidth, setFitWidth] = useState(698);
  const fitWidthRef = useRef(698);
  const hasInitialFitRef = useRef(false);
  const hadPlacedTablesRef = useRef(false);
  const lastMapRectRef = useRef({ width: 0, height: 0 });
  const enteredFullscreenRef = useRef(false);
  const modalOpenRef = useRef(false);
  const placedTablesRef = useRef([]);
  const bgClipRectRef = useRef({ x: 0, y: 0, w: HALL_WORLD.width, h: HALL_WORLD.height, hasCrop: false });
  const bgUrlRef = useRef("");
  const expandedRef = useRef(expanded);
  const isMobileRef = useRef(isMobileViewport);

  useEffect(() => {
    vbRef.current = vb;
  }, [vb]);

  useEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);

  useEffect(() => {
    isMobileRef.current = isMobileViewport;
  }, [isMobileViewport]);

  useEffect(() => {
    if (justAssignedTableId == null) return undefined;
    const timer = setTimeout(() => setJustAssignedTableId(null), 1200);
    return () => clearTimeout(timer);
  }, [justAssignedTableId]);

  const triggerAssignedPulse = useCallback((tableId) => {
    setJustAssignedTableId(tableId);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const onChange = () => setIsMobileViewport(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const guestById = useMemo(
    () => Object.fromEntries(guests.map((g) => [g.id, g])),
    [guests]
  );

  const allCategories = useMemo(() => {
    const out = [];
    const seen = new Set();
    for (const c of categories) {
      if (c && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    for (const g of guests) {
      if (g?.category && !seen.has(g.category)) {
        seen.add(g.category);
        out.push(g.category);
      }
    }
    return out;
  }, [categories, guests]);

  const categoryColorMap = useMemo(() => {
    const map = {};
    allCategories.forEach((cat, idx) => {
      map[cat] = GROUP_COLORS[idx % GROUP_COLORS.length];
    });
    return map;
  }, [allCategories]);

  const seatedStatsByCategory = useMemo(() => {
    const seatsByCat = new Map();
    let totalSeatedSeats = 0;
    for (const t of tables) {
      for (const gid of t.guestIds || []) {
        const g = guestById[gid];
        if (!g) continue;
        const s = guestSeats(g);
        totalSeatedSeats += s;
        if (g.category) {
          seatsByCat.set(g.category, (seatsByCat.get(g.category) || 0) + s);
        }
      }
    }
    const list = allCategories
      .map((name) => ({ name, seats: seatsByCat.get(name) || 0, color: categoryColorMap[name] || "#94a3b8" }))
      .filter((item) => item.seats > 0 || categories.includes(item.name));
    return { totalSeatedSeats, seatsByCat, list };
  }, [tables, guestById, guestSeats, allCategories, categoryColorMap, categories]);

  const placedTables = useMemo(
    () =>
      tables.filter(
        (t) => t.x != null && t.y != null && Number.isFinite(Number(t.x)) && Number.isFinite(Number(t.y))
      ),
    [tables]
  );

  const unplacedTables = useMemo(
    () =>
      tables
        .filter(
          (t) => t.x == null || t.y == null || !Number.isFinite(Number(t.x)) || !Number.isFinite(Number(t.y))
        )
        .sort(compareTablesByOrder),
    [tables]
  );

  const assignedIds = useMemo(
    () => new Set(tables.flatMap((t) => t.guestIds || [])),
    [tables]
  );

  const duplicateGuestNames = useMemo(() => getDuplicateGuestNameSet(guests), [guests]);

  const moveGuestRef = useRef(moveGuest);
  useEffect(() => {
    moveGuestRef.current = moveGuest;
  }, [moveGuest]);

  const waitingGuests = useMemo(
    () => guests.filter((g) => g.rsvp === "confirmed" && !assignedIds.has(g.id)),
    [guests, assignedIds]
  );

  const filteredWaiting = useMemo(() => {
    const q = waitQuery.trim().toLowerCase();
    const list = waitingGuests.filter((g) => {
      if (waitCat !== "all" && g.category !== waitCat) return false;
      if (q && !`${g.name || ""} ${g.phone || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (waitSort === "seats_desc") {
      return [...list].sort(
        (a, b) => guestSeats(b) - guestSeats(a) || String(a.name || "").localeCompare(String(b.name || ""), "he")
      );
    }
    if (waitSort === "name") {
      return [...list].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "he"));
    }
    return list;
  }, [waitingGuests, waitQuery, waitCat, waitSort, guestSeats]);

  const selectedTable = useMemo(
    () => tables.find((t) => t.id === selectedTableId) || null,
    [tables, selectedTableId]
  );

  const selectedDecor = useMemo(
    () => (hallLayout?.decor || []).find((d) => d.id === selectedDecorId) || null,
    [hallLayout?.decor, selectedDecorId]
  );

  const activeAssignGuest = useMemo(
    () =>
      assignGuestId != null && !assignedIds.has(assignGuestId)
        ? guestById[assignGuestId] || null
        : null,
    [assignGuestId, assignedIds, guestById]
  );

  const movingSourceTable = useMemo(() => {
    if (!movingState || movingState.fromTableId == null || movingState.guestId == null) return null;
    const src = tables.find((t) => t.id === movingState.fromTableId) || null;
    if (!src || !Array.isArray(src.guestIds)) return null;
    return src.guestIds.some((id) => Number(id) === Number(movingState.guestId)) ? src : null;
  }, [movingState, tables]);

  const activeMovingGuest = useMemo(
    () => (movingSourceTable && movingState?.guestId != null ? guestById[movingState.guestId] || null : null),
    [movingSourceTable, movingState, guestById]
  );

  const draggingGuest = useMemo(
    () => (dragState?.guestId != null ? guestById[dragState.guestId] || null : null),
    [dragState, guestById]
  );

  const activeGuestForFit = editMode ? null : activeMovingGuest || activeAssignGuest || draggingGuest;

  const tableFitsGuest = useCallback(
    (t, g) => {
      if (!t || !g) return false;
      return seatsUsed(t) + guestSeats(g) <= tableCapacity(t);
    },
    [seatsUsed, guestSeats, tableCapacity]
  );

  const tableStatus = useCallback(
    (t) => {
      const u = seatsUsed(t);
      const cap = tableCapacity(t);
      if (u === 0) return "empty";
      if (u > cap) return "over";
      return u === cap ? "full" : "partial";
    },
    [seatsUsed, tableCapacity]
  );

  const bgUrl = hallLayout?.backgroundUrl || "";
  const bgCropRaw = hallLayout?.backgroundCrop ?? null;
  const bgSeededFrom = hallLayout?.meta?.seededFrom || "";
  const bgDecor = hallLayout?.decor;

  const effectiveBackgroundCrop = useMemo(() => {
    if (!bgUrl) return null;
    if (bgCropRaw != null) return normalizeBackgroundCrop(bgCropRaw);
    if (String(bgSeededFrom).startsWith("ai:")) {
      return computeFallbackAutoCrop({
        placedTables,
        decor: bgDecor || [],
        world: HALL_WORLD,
      });
    }
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }, [bgUrl, bgCropRaw, bgSeededFrom, bgDecor, placedTables]);

  const bgClipRect = useMemo(
    () => computeBackgroundClipRect(effectiveBackgroundCrop, HALL_WORLD),
    [effectiveBackgroundCrop]
  );

  useEffect(() => {
    placedTablesRef.current = placedTables;
  }, [placedTables]);

  useEffect(() => {
    bgClipRectRef.current = bgClipRect;
  }, [bgClipRect]);

  useEffect(() => {
    bgUrlRef.current = bgUrl;
  }, [bgUrl]);

  const computeFitViewBox = useCallback(() => {
    const el = mapWrapRef.current;
    const hasCustomBg = Boolean(bgUrlRef.current);
    const clip = bgClipRectRef.current;
    const placed = placedTablesRef.current;
    let bounds = HALL_BOUNDS;
    if (hasCustomBg) {
      let minX = clip.x;
      let minY = clip.y;
      let maxX = clip.x + clip.w;
      let maxY = clip.y + clip.h;
      for (const t of placed) {
        const tx = Number(t.x);
        const ty = Number(t.y);
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
        minX = Math.min(minX, tx - 28);
        minY = Math.min(minY, ty - 28);
        maxX = Math.max(maxX, tx + 28);
        maxY = Math.max(maxY, ty + 28);
      }
      minX = clamp(minX, 0, HALL_WORLD.width);
      minY = clamp(minY, 0, HALL_WORLD.height);
      maxX = clamp(maxX, minX + 80, HALL_WORLD.width);
      maxY = clamp(maxY, minY + 80, HALL_WORLD.height);
      bounds = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
    if (!el) return { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h };
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h };
    const isExp = expandedRef.current;
    const isMob = isMobileRef.current;
    const top = isExp ? 14 : 56;
    const bottom = isExp && isMob ? 74 : isExp ? 18 : 44;
    const side = isExp && isMob ? 10 : isExp ? 14 : 12;
    const availH = Math.max(100, r.height - top - bottom);
    const s = Math.max(
      bounds.w / Math.max(100, r.width - side * 2),
      bounds.h / availH
    );
    const nextVb = {
      x: bounds.x + bounds.w / 2 - (r.width * s) / 2,
      y: bounds.y + bounds.h / 2 - (top + availH / 2) * s,
      w: r.width * s,
      h: r.height * s,
    };
    fitWidthRef.current = nextVb.w;
    setFitWidth(nextVb.w);
    lastMapRectRef.current = { width: r.width, height: r.height };
    return nextVb;
  }, []);

  const fitAll = useCallback(() => {
    setVb(computeFitViewBox());
  }, [computeFitViewBox]);

  const hasPlacedTables = placedTables.length > 0;
  // Fit on initial mount and first transition from 0 -> >0 placed tables ONLY.
  // Never reset zoom/pan on guest assign/unassign/move/swap or table metadata edits.
  useEffect(() => {
    if (!hasInitialFitRef.current || (!hadPlacedTablesRef.current && hasPlacedTables)) {
      hasInitialFitRef.current = true;
      hadPlacedTablesRef.current = hasPlacedTables;
      const raf = requestAnimationFrame(() => fitAll());
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [hasPlacedTables, fitAll]);

  // Refit cleanly after entering/exiting expanded mode or switching viewport class.
  const prevLayoutModeRef = useRef(`${expanded}-${isMobileViewport}`);
  useEffect(() => {
    const modeKey = `${expanded}-${isMobileViewport}`;
    if (prevLayoutModeRef.current === modeKey) return undefined;
    prevLayoutModeRef.current = modeKey;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => fitAll());
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [expanded, isMobileViewport, fitAll]);

  // Refit once when background image URL or crop boundaries change.
  const prevBgKeyRef = useRef(`${bgUrl}|${bgClipRect.x}|${bgClipRect.y}|${bgClipRect.w}|${bgClipRect.h}`);
  useEffect(() => {
    const bgKey = `${bgUrl}|${bgClipRect.x}|${bgClipRect.y}|${bgClipRect.w}|${bgClipRect.h}`;
    if (prevBgKeyRef.current === bgKey) return undefined;
    prevBgKeyRef.current = bgKey;
    const raf = requestAnimationFrame(() => fitAll());
    return () => cancelAnimationFrame(raf);
  }, [bgUrl, bgClipRect.x, bgClipRect.y, bgClipRect.w, bgClipRect.h, fitAll]);

  // Preserve current zoom center and scale when container resizes (e.g. sidebar toggle / window resize).
  useEffect(() => {
    const el = mapWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 10 || rect.height < 10) return;
      const prevRect = lastMapRectRef.current;
      if (!hasInitialFitRef.current || prevRect.width < 10 || prevRect.height < 10) {
        lastMapRectRef.current = { width: rect.width, height: rect.height };
        return;
      }
      if (Math.abs(rect.width - prevRect.width) <= 2 && Math.abs(rect.height - prevRect.height) <= 2) {
        return;
      }
      const prevVb = vbRef.current;
      const scalePerPx = prevVb.h / prevRect.height;
      const newW = rect.width * scalePerPx;
      const newH = rect.height * scalePerPx;
      const cx = prevVb.x + prevVb.w / 2;
      const cy = prevVb.y + prevVb.h / 2;
      const nextFitW = fitWidthRef.current * (rect.width / prevRect.width);
      fitWidthRef.current = nextFitW;
      setFitWidth(nextFitW);
      lastMapRectRef.current = { width: rect.width, height: rect.height };
      setVb({
        x: cx - newW / 2,
        y: cy - newH / 2,
        w: newW,
        h: newH,
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded, isMobileViewport]);

  const zoomPct = Math.max(25, Math.min(999, Math.round((fitWidth / Math.max(1, vb.w)) * 100)));

  const liveSummary = useMemo(() => {
    if (summary) return summary;
    const confirmed = guests.filter((g) => g.rsvp === "confirmed");
    const confirmedSeats = confirmed.reduce((s, g) => s + guestSeats(g), 0);
    const seated = tables.reduce(
      (s, t) =>
        s +
        (t.guestIds || []).reduce(
          (ts, gid) => ts + (guestById[gid] ? guestSeats(guestById[gid]) : 0),
          0
        ),
      0
    );
    const waiting = confirmed
      .filter((g) => !assignedIds.has(g.id))
      .reduce((s, g) => s + guestSeats(g), 0);
    const totalCap = tables.reduce((s, t) => s + tableCapacity(t), 0);
    const free = Math.max(0, totalCap - seated);
    return { confirmedSeats, seated, waiting, free };
  }, [summary, guests, tables, guestById, guestSeats, assignedIds, tableCapacity]);

  const zoomBy = useCallback((factor, cx, cy) => {
    setVb((prev) => {
      const w = clamp(prev.w * factor, 160, 1600);
      const k = w / prev.w;
      const centerX = cx ?? prev.x + prev.w / 2;
      const centerY = cy ?? prev.y + prev.h / 2;
      return {
        x: centerX - (centerX - prev.x) * k,
        y: centerY - (centerY - prev.y) * k,
        w,
        h: prev.h * k,
      };
    });
  }, []);

  const toSvgPoint = useCallback((clientX, clientY) => {
    const svg = svgRef.current;
    if (!svg || !svg.getScreenCTM) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    return pt.matrixTransform(ctm.inverse());
  }, []);

  // Non-passive wheel zoom so page doesn't scroll while zooming over the hall map.
  useEffect(() => {
    const el = mapWrapRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const pt = toSvgPoint(e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 0.86 : 1.16;
      zoomBy(factor, pt?.x, pt?.y);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [toSvgPoint, zoomBy, expanded, isMobileViewport]);

  const focusTable = useCallback((t) => {
    if (!t || t.x == null || t.y == null) return;
    setVb({ x: Number(t.x) - 160, y: Number(t.y) - 125, w: 320, h: 250 });
    setHighlightTableId(t.id);
    setTimeout(() => setHighlightTableId((prev) => (prev === t.id ? null : prev)), 2200);
  }, []);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const matchingTables = [...tables]
      .filter(
        (t) =>
          String(t.name || "").toLowerCase().includes(q) ||
          String(t.subtitle || "").toLowerCase().includes(q)
      )
      .sort(compareTablesByOrder);
    const out = matchingTables.map((t) => ({
      kind: "table",
      id: `t-${t.id}`,
      label: t.name,
      sub: t.subtitle || `${seatsUsed(t)}/${tableCapacity(t)}`,
      table: t,
    }));
    const tableByGuest = new Map();
    for (const t of tables) {
      for (const gid of t.guestIds || []) tableByGuest.set(gid, t);
    }
    for (const g of guests) {
      if (out.length >= 10) break;
      if (!`${g.name || ""} ${g.phone || ""}`.toLowerCase().includes(q)) continue;
      const tbl = tableByGuest.get(g.id) || null;
      const dupLabel = formatGuestDisambiguator(g, duplicateGuestNames);
      const baseSub = tbl ? `יושב ב־${tbl.name}` : g.rsvp === "confirmed" ? "ממתין לשיבוץ" : "טרם אישר הגעה";
      out.push({
        kind: "guest",
        id: `g-${g.id}`,
        label: g.name,
        sub: dupLabel ? `${baseSub} · ${dupLabel}` : baseSub,
        guest: g,
        table: tbl,
      });
    }
    return out.slice(0, 10);
  }, [searchQuery, tables, guests, seatsUsed, tableCapacity, duplicateGuestNames]);

  const handleToggleHostess = () => {
    setHostessMode((prev) => {
      const next = !prev;
      if (next) {
        setEditMode(false);
        setAssignGuestId(null);
        setMovingState(null);
        setQuickEditingSub(false);
        setAddToTableOpen(false);
        setHoverTip(null);
        setSearchQuery("");
        setHostessQuery("");
        setHostessMatch(null);
        setPanelTab("table");
      } else {
        setHostessMatch(null);
        setHostessQuery("");
      }
      return next;
    });
  };

  const hostessResults = useMemo(() => {
    if (!hostessMode) return [];
    const q = hostessQuery.trim().toLowerCase();
    const tableByGuest = new Map();
    for (const t of tables) {
      for (const gid of t.guestIds || []) tableByGuest.set(gid, t);
    }
    const matchingTables = q
      ? [...tables]
          .filter(
            (t) =>
              String(t.name || "").toLowerCase().includes(q) ||
              String(t.subtitle || "").toLowerCase().includes(q)
          )
          .sort(compareTablesByOrder)
          .slice(0, 6)
          .map((t) => ({
            kind: "table",
            id: `ht-${t.id}`,
            label: t.name,
            sub: t.subtitle || `${seatsUsed(t)}/${tableCapacity(t)}`,
            table: t,
          }))
      : [];
    const matchingGuests = [];
    for (const g of guests) {
      if (matchingGuests.length >= 24) break;
      const tbl = tableByGuest.get(g.id) || null;
      if (!q && !tbl) continue;
      if (q && !`${g.name || ""} ${g.phone || ""}`.toLowerCase().includes(q)) continue;
      const isReserve = Boolean(
        tbl && Array.isArray(tbl.reserveGuestIds) && tbl.reserveGuestIds.includes(g.id)
      );
      const dupLabel = formatGuestDisambiguator(g, duplicateGuestNames);
      const baseSub = tbl
        ? `${tbl.name}${tbl.subtitle ? ` · ${tbl.subtitle}` : ""}`
        : g.rsvp === "confirmed"
        ? "טרם שובץ"
        : "טרם אישר הגעה";
      matchingGuests.push({
        kind: "guest",
        id: `hg-${g.id}`,
        label: g.name,
        sub: dupLabel ? `${baseSub} · ${dupLabel}` : baseSub,
        guest: g,
        table: tbl,
        isReserve,
      });
    }
    matchingGuests.sort((a, b) =>
      String(a.label || "").localeCompare(String(b.label || ""), "he")
    );
    return [...matchingTables, ...matchingGuests];
  }, [hostessMode, hostessQuery, tables, guests, seatsUsed, tableCapacity, duplicateGuestNames]);

  const handleSelectSearchResult = (res) => {
    setSearchQuery("");
    if (hostessMode) {
      if (res.kind === "table") {
        setHostessMatch(null);
        setSelectedTableId(res.table.id);
        setSelectedDecorId(null);
        focusTable(res.table);
      } else {
        const isReserve = Boolean(
          res.table &&
            Array.isArray(res.table.reserveGuestIds) &&
            res.table.reserveGuestIds.includes(res.guest.id)
        );
        setHostessMatch({ guest: res.guest, table: res.table || null, isReserve });
        if (res.table) {
          setSelectedTableId(res.table.id);
          setSelectedDecorId(null);
          focusTable(res.table);
        } else {
          setSelectedTableId(null);
        }
      }
      return;
    }
    if (res.kind === "table") {
      setSelectedTableId(res.table.id);
      setSelectedDecorId(null);
      if (editMode) setEditSubTab("select");
      else setPanelTab("table");
      if (isMobileViewport) setSheetOpen(true);
      focusTable(res.table);
    } else if (res.table) {
      setSelectedTableId(res.table.id);
      setSelectedDecorId(null);
      if (editMode) setEditMode(false);
      setPanelTab("table");
      if (isMobileViewport) setSheetOpen(true);
      focusTable(res.table);
    } else if (res.guest.rsvp === "confirmed" && effectiveCanEdit) {
      if (!placedTables.some((t) => tableFitsGuest(t, res.guest))) {
        notify?.("אין כרגע שולחן במפה עם מספיק מקומות פנויים עבור רשומה זו", { tone: "error" });
        return;
      }
      setAssignGuestId(res.guest.id);
      setEditMode(false);
      setPanelTab("waiting");
      if (isMobileViewport) setSheetOpen(false);
      notify?.(`בחרו שולחן מודגש בירוק במפה לשיבוץ ${res.guest.name}`, { tone: "info" });
    } else {
      notify?.("אפשר לשבץ רק מוזמנים שאישרו הגעה", { tone: "info" });
    }
  };

  const handleAssignWithUndo = useCallback(
    (tableId, guestId) => {
      const t = tables.find((x) => x.id === tableId);
      const g = guestById[guestId];
      if (!t || !g) return;
      if (!tableFitsGuest(t, g)) {
        notify?.(`אין מספיק מקום פנוי ב־${t.name}`, { tone: "error" });
        return;
      }
      const ok = assign(tableId, guestId);
      if (ok === false) return;
      setAssignGuestId(null);
      setSelectedTableId(tableId);
      triggerAssignedPulse(tableId);
      notify?.(`${g.name} שובצו ל־${t.name}`, {
        tone: "success",
        action: {
          label: "ביטול",
          onClick: () => unassign(tableId, guestId),
        },
      });
    },
    [tables, guestById, tableFitsGuest, assign, unassign, notify, triggerAssignedPulse]
  );

  // Desktop guest drag-and-drop from waiting list onto SVG table.
  useEffect(() => {
    if (!dragState) return undefined;
    const onMove = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const tblEl = el?.closest?.("[data-table-id]");
      const overId = tblEl ? Number(tblEl.getAttribute("data-table-id")) : null;
      guestDragRef.current = { ...dragState, x: e.clientX, y: e.clientY, overTableId: overId };
      setDragState(guestDragRef.current);
    };
    const onUp = () => {
      const current = guestDragRef.current;
      guestDragRef.current = null;
      setDragState(null);
      if (current?.overTableId != null && current?.guestId != null) {
        handleAssignWithUndo(current.overTableId, current.guestId);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragState !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard arrow nudge + Ctrl+Z / Cmd+Z undo in edit mode.
  useEffect(() => {
    if (!editMode || !effectiveCanEdit) return undefined;
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndoEdit();
        return;
      }
      const step = e.shiftKey ? 10 : 2;
      let dx = 0;
      let dy = 0;
      if (e.key === "ArrowRight") dx = step;
      else if (e.key === "ArrowLeft") dx = -step;
      else if (e.key === "ArrowDown") dy = step;
      else if (e.key === "ArrowUp") dy = -step;
      else return;
      const now = Date.now();
      const shouldPush = now - lastNudgeAtRef.current > 600;
      lastNudgeAtRef.current = now;
      if (selectedTableId != null) {
        e.preventDefault();
        if (shouldPush) pushUndoSnapshot();
        setTables((prev) =>
          prev.map((t) =>
            t.id === selectedTableId && t.x != null && t.y != null
              ? { ...t, x: clamp(Math.round(Number(t.x) + dx), 40, HALL_WORLD.width - 40), y: clamp(Math.round(Number(t.y) + dy), 40, HALL_WORLD.height - 40) }
              : t
          )
        );
      } else if (selectedDecorId != null) {
        e.preventDefault();
        if (shouldPush) pushUndoSnapshot();
        onUpdateHallLayout?.((prev) => ({
          ...prev,
          decor: (prev.decor || []).map((d) =>
            d.id === selectedDecorId
              ? { ...d, x: clamp(Math.round(d.x + dx), 40, HALL_WORLD.width - 40), y: clamp(Math.round(d.y + dy), 40, HALL_WORLD.height - 40) }
              : d
          ),
        }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editMode, effectiveCanEdit, selectedTableId, selectedDecorId, setTables, onUpdateHallLayout, pushUndoSnapshot, handleUndoEdit]);

  const onSvgPointerDown = (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchRef.current = { dist, vb: { ...vbRef.current } };
      panRef.current = null;
      return;
    }

    const tblEl = e.target.closest?.("[data-table-id]");
    const decorEl = e.target.closest?.("[data-decor-id]");

    if (editMode && effectiveCanEdit && tblEl) {
      e.stopPropagation();
      const tid = Number(tblEl.getAttribute("data-table-id"));
      const t = tables.find((x) => x.id === tid);
      const pt = toSvgPoint(e.clientX, e.clientY);
      if (t && pt) {
        setSelectedTableId(tid);
        setSelectedDecorId(null);
        setEditSubTab("select");
        dragMoveRef.current = {
          kind: "table",
          id: tid,
          dx: Number(t.x) - pt.x,
          dy: Number(t.y) - pt.y,
          x: Number(t.x),
          y: Number(t.y),
        };
        setEditDragOffset({ kind: "table", id: tid, x: Number(t.x), y: Number(t.y) });
      }
      return;
    }

    if (editMode && effectiveCanEdit && decorEl) {
      e.stopPropagation();
      const did = decorEl.getAttribute("data-decor-id");
      const d = (hallLayout?.decor || []).find((x) => x.id === did);
      const pt = toSvgPoint(e.clientX, e.clientY);
      if (d && pt) {
        setSelectedDecorId(did);
        setSelectedTableId(null);
        setEditSubTab("select");
        dragMoveRef.current = {
          kind: "decor",
          id: did,
          dx: d.x - pt.x,
          dy: d.y - pt.y,
          x: d.x,
          y: d.y,
        };
        setEditDragOffset({ kind: "decor", id: did, x: d.x, y: d.y });
      }
      return;
    }

    if (!tblEl && !decorEl) {
      panRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        vb: { ...vbRef.current },
      };
    }
  };

  const onSvgPointerMove = (e) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (dist > 10 && pinchRef.current.dist > 10) {
        const scale = pinchRef.current.dist / dist;
        const base = pinchRef.current.vb;
        const w = clamp(base.w * scale, 160, 1600);
        const h = base.h * (w / base.w);
        setVb({
          x: base.x + (base.w - w) / 2,
          y: base.y + (base.h - h) / 2,
          w,
          h,
        });
      }
      return;
    }

    if (dragMoveRef.current) {
      const pt = toSvgPoint(e.clientX, e.clientY);
      if (!pt) return;
      const nx = clamp(snap4(pt.x + dragMoveRef.current.dx), 40, HALL_WORLD.width - 40);
      const ny = clamp(snap4(pt.y + dragMoveRef.current.dy), 40, HALL_WORLD.height - 40);
      dragMoveRef.current.x = nx;
      dragMoveRef.current.y = ny;
      setEditDragOffset({ kind: dragMoveRef.current.kind, id: dragMoveRef.current.id, x: nx, y: ny });
      return;
    }

    if (panRef.current && panRef.current.pointerId === e.pointerId) {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) return;
      const dx = ((e.clientX - panRef.current.startX) / rect.width) * panRef.current.vb.w;
      const dy = ((e.clientY - panRef.current.startY) / rect.height) * panRef.current.vb.h;
      setVb({
        ...panRef.current.vb,
        x: panRef.current.vb.x - dx,
        y: panRef.current.vb.y - dy,
      });
    }
  };

  const onSvgPointerUp = (e) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    panRef.current = null;

    if (dragMoveRef.current) {
      const moved = dragMoveRef.current;
      dragMoveRef.current = null;
      setEditDragOffset(null);
      if (moved.kind === "table") {
        const orig = tables.find((t) => t.id === moved.id);
        if (orig && (Number(orig.x) !== moved.x || Number(orig.y) !== moved.y)) {
          pushUndoSnapshot();
        }
        setTables((prev) =>
          prev.map((t) => (t.id === moved.id ? { ...t, x: moved.x, y: moved.y } : t))
        );
      } else if (moved.kind === "decor") {
        const orig = (hallLayout?.decor || []).find((d) => d.id === moved.id);
        if (orig && (orig.x !== moved.x || orig.y !== moved.y)) {
          pushUndoSnapshot();
        }
        onUpdateHallLayout?.((prev) => ({
          ...prev,
          decor: (prev.decor || []).map((d) =>
            d.id === moved.id ? { ...d, x: moved.x, y: moved.y } : d
          ),
        }));
      }
    }
  };

  const onTableClick = (t) => {
    if (editMode) {
      setSelectedTableId(t.id);
      setSelectedDecorId(null);
      setEditSubTab("select");
      if (isMobileViewport) setSheetOpen(true);
      return;
    }
    if (activeMovingGuest && movingState) {
      if (t.id === movingState.fromTableId) {
        setMovingState(null);
        return;
      }
      if (!tableFitsGuest(t, activeMovingGuest)) {
        notify?.(`אין מספיק מקום פנוי ב־${t.name}`, { tone: "error" });
        return;
      }
      const { fromTableId, guestId } = movingState;
      const srcTable = tables.find((x) => x.id === fromTableId);
      const wasReserve = Array.isArray(srcTable?.reserveGuestIds) && srcTable.reserveGuestIds.includes(guestId);
      const moved = moveGuest(fromTableId, t.id, guestId, { silent: true });
      setMovingState(null);
      if (moved === false) return;
      setSelectedTableId(t.id);
      triggerAssignedPulse(t.id);
      notify?.(
        wasReserve
          ? `${activeMovingGuest.name} הועברו ל־${t.name} (נשמר כרזרבה)`
          : `${activeMovingGuest.name} הועברו ל־${t.name}`,
        {
          tone: "success",
          action: {
            label: "ביטול",
            onClick: () => moveGuestRef.current(t.id, fromTableId, guestId),
          },
        }
      );
      return;
    }
    if (activeAssignGuest) {
      handleAssignWithUndo(t.id, activeAssignGuest.id);
      return;
    }
    setSelectedTableId(t.id);
    setSelectedDecorId(null);
    setAddToTableOpen(false);
    setAddCat("all");
    setQuickEditingSub(false);
    setPanelTab("table");
    if (isMobileViewport) setSheetOpen(true);
  };

  const handleToggleEdit = () => {
    const next = !editMode;
    setEditMode(next);
    setAssignGuestId(null);
    setMovingState(null);
    setQuickEditingSub(false);
    if (next) {
      setEditSubTab(selectedTableId != null || selectedDecorId != null ? "select" : "elements");
      if (isMobileViewport) setSheetOpen(true);
    } else {
      setPanelTab(selectedTableId != null ? "table" : "waiting");
      if (isMobileViewport) setSheetOpen(false);
    }
  };

  const handleQuickAddTable = (type) => {
    pushUndoSnapshot();
    const isKnight = type === "knight";
    const nextId = tables.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
    const maxNum = tables.reduce((m, x) => {
      const n = extractTableNumber(x.name);
      return n != null && n > m ? n : m;
    }, 0);
    const nextNum = maxNum > 0 ? maxNum + 1 : nextId;
    const stagger = (tables.length % 5) * 16;
    const newTbl = {
      id: nextId,
      name: `שולחן ${nextNum}`,
      subtitle: "",
      type: isKnight ? "knight" : "standard",
      guestIds: [],
      x: clamp(snap4(412 + stagger - 32), 140, 700),
      y: clamp(snap4(310 + stagger - 24), 210, 620),
      rotation: isKnight ? 90 : 0,
      shape: isKnight ? "knight" : "square",
      finish: isKnight ? "wood" : "linen",
    };
    setTables((prev) => [...prev, newTbl]);
    setSelectedTableId(nextId);
    setSelectedDecorId(null);
    setEditSubTab("select");
    focusTable(newTbl);
  };

  const handleChangeShape = async (t, newShape) => {
    const currentlyKnight = t.type === "knight";
    const willBeKnight = newShape === "knight";
    if (currentlyKnight && !willBeKnight && seatsUsed(t) > 12) {
      const ok = await confirmDialog?.({
        title: "הקטנת שולחן אבירים",
        message: `ב־${t.name} יושבים כרגע ${seatsUsed(t)} מקומות. שינוי לשולחן רגיל (12) ייצור חריגת קיבולת. להמשיך?`,
        confirmLabel: "שנה בכל זאת",
        tone: "danger",
      });
      if (!ok) return;
    }
    pushUndoSnapshot();
    setTables((prev) =>
      prev.map((x) =>
        x.id === t.id
          ? { ...x, shape: newShape, type: willBeKnight ? "knight" : "standard" }
          : x
      )
    );
  };

  const handleDeleteTable = async (t) => {
    if (t.guestIds?.length) {
      const ok = await confirmDialog?.({
        title: `מחיקת ${t.name}`,
        message: `בשולחן זה יושבות ${t.guestIds.length} רשומות. המחיקה תחזיר אותן לרשימת ההמתנה (וגם תסיר אותן מ־iPlan בסנכרון הבא). להמשיך?`,
        confirmLabel: "מחק שולחן",
        tone: "danger",
      });
      if (!ok) return;
    }
    pushUndoSnapshot();
    setTables((prev) => prev.filter((x) => x.id !== t.id));
    setSelectedTableId(null);
    if (editMode) setEditSubTab("elements");
    else setPanelTab("waiting");
  };

  const handleDuplicateTable = (t) => {
    pushUndoSnapshot();
    const nextId = tables.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
    const copy = {
      id: nextId,
      name: `${t.name} (עותק)`,
      subtitle: t.subtitle || "",
      type: t.type,
      guestIds: [],
      x: t.x != null ? clamp(Number(t.x) + 32, 40, HALL_WORLD.width - 40) : 410,
      y: t.y != null ? clamp(Number(t.y) + 24, 40, HALL_WORLD.height - 40) : 420,
      rotation: normalizeTableRotation(t.rotation),
      shape: normalizeTableShape(t.shape, t.type),
      finish: normalizeTableFinish(t.finish),
    };
    setTables((prev) => [...prev, copy]);
    setSelectedTableId(nextId);
  };

  const handlePlaceTable = (t) => {
    const offset = (unplacedTables.indexOf(t) % 6) * 28;
    setTables((prev) =>
      prev.map((x) =>
        x.id === t.id
          ? {
              ...x,
              x: clamp(410 + offset, 120, 720),
              y: clamp(320 + offset, 200, 620),
              shape: normalizeTableShape(x.shape, x.type),
              finish: normalizeTableFinish(x.finish),
              rotation: normalizeTableRotation(x.rotation),
            }
          : x
      )
    );
    setSelectedTableId(t.id);
  };

  const handleAddDecor = (kind) => {
    const def = DECOR_KINDS[kind];
    if (!def) return;
    pushUndoSnapshot();
    const existingIds = new Set((hallLayout?.decor || []).map((d) => d.id));
    let id = `d-${decorSeqRef.current++}`;
    while (existingIds.has(id)) id = `d-${decorSeqRef.current++}`;
    const nextItem = { id, kind, label: def.label, x: 410, y: 310, w: def.w, h: def.h, rot: 0 };
    onUpdateHallLayout?.((prev) => ({
      ...prev,
      decor: [...(prev.decor || []), nextItem],
    }));
    setSelectedDecorId(id);
    setSelectedTableId(null);
    setEditSubTab("select");
  };

  const handleUploadBgFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !onUploadBackground) return;
    setUploadingBg(true);
    try {
      const url = await onUploadBackground(file);
      if (url) {
        onUpdateHallLayout?.((prev) => ({ ...prev, backgroundUrl: url, backgroundCrop: null }));
        notify?.("תמונת הסקיצה הועלתה בהצלחה ✓", { tone: "success" });
      }
    } catch (err) {
      notify?.(
        err?.message === "file_too_large"
          ? "הקובץ גדול מדי (עד 8MB)."
          : "העלאת תמונת הסקיצה נכשלה.",
        { tone: "error" }
      );
    } finally {
      setUploadingBg(false);
    }
  };

  const seedPlan = useMemo(
    () => (seedOpen ? planIplanHallSeed({ tables, guests }) : null),
    [seedOpen, tables, guests]
  );

  const confirmApplySeed = () => {
    if (!seedPlan) return;
    setTables(seedPlan.nextTables);
    onUpdateHallLayout?.((prev) => ({
      ...prev,
      enabled: true,
      decor: prev.decor?.length ? prev.decor : seedPlan.nextDecor,
      meta: {
        seededFrom: "iplan-sketch-284821",
        updatedAt: new Date().toISOString(),
      },
    }));
    setSeedOpen(false);
    notify?.(`נטענו ${seedPlan.updatedCount + seedPlan.createdCount} שולחנות למפת האולם ✓`, {
      tone: "success",
    });
  };

  useEffect(() => {
    modalOpenRef.current = Boolean(
      seedOpen || aiModalOpen || swapOpen || quickEditingSub || addToTableOpen
    );
  }, [seedOpen, aiModalOpen, swapOpen, quickEditingSub, addToTableOpen]);

  const canNativeFullscreen =
    typeof document !== "undefined" &&
    Boolean(
      document.fullscreenEnabled &&
        (document.documentElement?.requestFullscreen ||
          document.documentElement?.webkitRequestFullscreen)
    );

  const exitNativeFullscreen = useCallback(() => {
    enteredFullscreenRef.current = false;
    const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
    if (exitFn && (document.fullscreenElement || document.webkitFullscreenElement)) {
      Promise.resolve(exitFn.call(document)).catch(() => {});
    }
  }, []);

  const enterFullscreenMode = useCallback(() => {
    setExpanded(true);
    if (
      canNativeFullscreen &&
      !(document.fullscreenElement || document.webkitFullscreenElement)
    ) {
      const root = document.documentElement;
      const reqFn = root?.requestFullscreen || root?.webkitRequestFullscreen;
      if (reqFn) {
        enteredFullscreenRef.current = true;
        Promise.resolve(reqFn.call(root)).catch(() => {
          enteredFullscreenRef.current = false;
        });
      }
    }
  }, [canNativeFullscreen]);

  const exitFullscreenMode = useCallback(() => {
    setMobileToolsOpen(false);
    setExpanded(false);
    exitNativeFullscreen();
  }, [exitNativeFullscreen]);

  // Sync native OS fullscreen with unified expanded mode:
  // - entering refits the map to fill the physical screen
  // - pressing Esc once exits BOTH native fullscreen and expanded mode (unless an inner modal is open)
  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (active) {
        if (expandedRef.current) {
          if (raf1) cancelAnimationFrame(raf1);
          if (raf2) cancelAnimationFrame(raf2);
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => fitAll());
          });
        }
        return;
      }
      if (enteredFullscreenRef.current) {
        enteredFullscreenRef.current = false;
        if (!modalOpenRef.current) {
          setMobileToolsOpen(false);
          setExpanded(false);
        } else if (expandedRef.current) {
          if (raf1) cancelAnimationFrame(raf1);
          if (raf2) cancelAnimationFrame(raf2);
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => fitAll());
          });
        }
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [fitAll]);

  // Exit fullscreen if HallMap unmounts while it owns fullscreen.
  useEffect(() => {
    return () => {
      if (
        enteredFullscreenRef.current &&
        (document.fullscreenElement || document.webkitFullscreenElement)
      ) {
        const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
        if (exitFn) Promise.resolve(exitFn.call(document)).catch(() => {});
      }
    };
  }, []);

  // Keyboard shortcuts: Escape exits fullscreen mode or cancels active assign/move;
  // +/-/0 zoom and fit when fullscreen and focus is outside form inputs.
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (seedOpen || aiModalOpen || swapOpen || quickEditingSub || addToTableOpen) return;
        if (document.fullscreenElement || document.webkitFullscreenElement) return;
        if (activeMovingGuest) {
          setMovingState(null);
          return;
        }
        if (activeAssignGuest) {
          setAssignGuestId(null);
          return;
        }
        if (expanded) {
          exitFullscreenMode();
        }
        return;
      }
      if (!expanded) return;
      const el = document.activeElement;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomBy(0.82);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        zoomBy(1.22);
      } else if (e.key === "0") {
        e.preventDefault();
        fitAll();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    expanded,
    seedOpen,
    aiModalOpen,
    swapOpen,
    quickEditingSub,
    addToTableOpen,
    activeMovingGuest,
    activeAssignGuest,
    exitFullscreenMode,
    zoomBy,
    fitAll,
  ]);

  const waitingSeatsByCategory = useMemo(() => {
    const map = new Map();
    for (const g of waitingGuests) {
      if (!g.category) continue;
      map.set(g.category, (map.get(g.category) || 0) + guestSeats(g));
    }
    return map;
  }, [waitingGuests, guestSeats]);

  const totalWaitingSeats = useMemo(
    () => waitingGuests.reduce((sum, g) => sum + guestSeats(g), 0),
    [waitingGuests, guestSeats]
  );

  const quickAddList = useMemo(() => {
    if (!addToTableOpen || !selectedTable) return [];
    const q = addSearch.trim().toLowerCase();
    const room = tableCapacity(selectedTable) - seatsUsed(selectedTable);
    return waitingGuests
      .filter((g) => addCat === "all" || g.category === addCat)
      .filter((g) => !q || `${g.name || ""} ${g.phone || ""}`.toLowerCase().includes(q))
      .map((g) => ({ g, fits: guestSeats(g) <= room }))
      .filter((item) => !addOnlyFits || item.fits)
      .sort(
        (a, b) =>
          Number(b.fits) - Number(a.fits) ||
          guestSeats(b.g) - guestSeats(a.g) ||
          String(a.g.name || "").localeCompare(String(b.g.name || ""), "he")
      );
  }, [addToTableOpen, addSearch, addCat, addOnlyFits, selectedTable, waitingGuests, tableCapacity, seatsUsed, guestSeats]);

  // --- Panel inner content (shared between Desktop sidebar & Mobile Portal bottom sheet) ---
  const panelBody = hostessMode ? (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-sage-200 bg-sage-50 px-3 py-2.5">
        <div className="flex items-center gap-2 text-xs font-bold text-sage-600">
          <UserCheck size={15} />
          <span>מצב דיילת · קריאה בלבד</span>
        </div>
        <button
          type="button"
          onClick={handleToggleHostess}
          className="min-h-8 rounded-lg bg-white px-2.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50"
        >
          יציאה
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={hostessQuery}
            onChange={(e) => setHostessQuery(e.target.value)}
            placeholder="הקלידו שם אורח או מספר שולחן…"
            aria-label="חיפוש מהיר לדיילת"
            className="min-h-12 w-full rounded-2xl border border-sage-300 bg-white pr-10 pl-9 text-sm font-medium text-slate-900 shadow-xs outline-none focus:border-sage-600 focus:ring-2 focus:ring-sage-200"
          />
          {hostessQuery && (
            <button
              type="button"
              onClick={() => setHostessQuery("")}
              aria-label="ניקוי חיפוש דיילת"
              className="absolute left-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {hostessMatch && (
          <div
            data-testid="hostess-result-card"
            className="rounded-2xl border-2 border-sage-500 bg-gradient-to-b from-sage-50 to-white p-3.5 shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-bold text-sage-600">תוצאת חיפוש</p>
                <h3 className="mt-0.5 text-lg font-black leading-tight text-slate-900">
                  {hostessMatch.guest.name}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="inline-flex items-center rounded-full bg-linen-100 px-2 py-0.5 font-bold text-slate-700 tabular-nums">
                    {guestSeats(hostessMatch.guest)}{" "}
                    {guestSeats(hostessMatch.guest) === 1 ? "מקום" : "מקומות"}
                  </span>
                  {hostessMatch.isReserve && (
                    <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-300">
                      רזרבה
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHostessMatch(null)}
                className="min-h-8 shrink-0 rounded-lg bg-white px-2.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"
              >
                איפוס
              </button>
            </div>
            {hostessMatch.table ? (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-sage-600 px-3.5 py-2.5 text-white">
                <div className="min-w-0">
                  <p className="text-xl font-black leading-none">{hostessMatch.table.name}</p>
                  {hostessMatch.table.subtitle && (
                    <p className="mt-1 truncate text-xs font-semibold text-sage-100">
                      {hostessMatch.table.subtitle}
                    </p>
                  )}
                </div>
                <span className="shrink-0 rounded-lg bg-white/20 px-2.5 py-1 text-xs font-bold tabular-nums">
                  {seatsUsed(hostessMatch.table)}/{tableCapacity(hostessMatch.table)}
                </span>
              </div>
            ) : (
              <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 ring-1 ring-amber-200">
                {hostessMatch.guest.rsvp === "confirmed"
                  ? "טרם שובץ לשולחן"
                  : "טרם אישר הגעה"}
              </div>
            )}
          </div>
        )}

        {hostessQuery.trim() && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-slate-500">
              תוצאות ({hostessResults.length})
            </p>
            {hostessResults.length === 0 ? (
              <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
                לא נמצאו התאמות לחיפוש.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {hostessResults.map((res) => (
                  <li key={res.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectSearchResult(res)}
                      className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-right transition hover:border-sage-400 hover:bg-sage-50"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-slate-800">
                            {res.label}
                          </span>
                          {res.isReserve && (
                            <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-300">
                              רזרבה
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[11px] text-slate-500">
                          {res.sub}
                        </span>
                      </span>
                      {res.kind === "guest" && (
                        <span className="shrink-0 rounded-full bg-linen-100 px-2 py-0.5 text-[11px] font-bold text-slate-700 tabular-nums">
                          {guestSeats(res.guest)}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {selectedTable && !hostessQuery.trim() && (() => {
          const t = selectedTable;
          const cap = tableCapacity(t);
          const used = seatsUsed(t);
          const rSet = new Set(Array.isArray(t.reserveGuestIds) ? t.reserveGuestIds : []);
          return (
            <div className="space-y-2 rounded-2xl border border-linen-300 bg-linen-50/70 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="truncate font-display text-base font-bold text-slate-800">
                    {t.name}
                  </h4>
                  {t.subtitle && (
                    <p className="truncate text-xs font-semibold text-gold-700">{t.subtitle}</p>
                  )}
                </div>
                <span className="shrink-0 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-slate-700 ring-1 ring-linen-300">
                  {used}/{cap}
                </span>
              </div>
              <ul className="space-y-1">
                {(t.guestIds || []).length === 0 ? (
                  <li className="py-2 text-center text-xs text-slate-400">שולחן ריק</li>
                ) : (
                  (t.guestIds || []).map((gid) => {
                    const g = guestById[gid];
                    if (!g) return null;
                    const isReserve = rSet.has(gid);
                    return (
                      <li
                        key={gid}
                        className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs ${
                          isReserve ? "bg-amber-50 ring-1 ring-amber-300" : "bg-white ring-1 ring-slate-100"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-800">
                          <span className="truncate">{g.name}</span>
                          {isReserve && (
                            <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-300">
                              רזרבה
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 font-bold tabular-nums text-slate-500">
                          {guestSeats(g)}
                        </span>
                      </li>
                    );
                  })
                )}
              </ul>
            </div>
          );
        })()}
      </div>
    </div>
  ) : editMode && effectiveCanEdit ? (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Studio edit header */}
      <div className={`shrink-0 border-b border-gold-200/80 bg-gold-50/70 ${expanded ? "px-3.5 pt-3 pb-2.5" : "px-3 pt-2.5 pb-2"}`}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gold-500 text-white shadow-2xs">
              <Pencil size={13} />
            </span>
            <p className={`truncate font-bold text-slate-800 ${expanded ? "text-sm" : "text-xs"}`}>מצב עריכת סקיצה</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleUndoEdit}
              disabled={editUndoCount === 0}
              aria-label="ביטול פעולה אחרונה בסקיצה"
              title="בטל פעולה אחרונה (Ctrl+Z)"
              className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg bg-white px-2 text-[11px] font-bold text-slate-700 ring-1 ring-linen-300 transition hover:border-gold-400 hover:bg-linen-50 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-7"
            >
              <Undo2 size={13} />
              <span>בטל</span>
            </button>
            <button
              type="button"
              onClick={handleToggleEdit}
              className="min-h-9 shrink-0 rounded-lg bg-white px-2.5 text-[11px] font-bold text-slate-700 ring-1 ring-linen-300 transition hover:border-gold-400 hover:bg-linen-50 sm:min-h-7"
            >
              סיום עריכה
            </button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/80 p-1 ring-1 ring-gold-200/70">
          {[
            { id: "select", label: "בחירה" },
            { id: "elements", label: "אלמנטים" },
            { id: "sketch", label: "סקיצה ורקע" },
          ].map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => setEditSubTab(sub.id)}
              className={`min-h-11 rounded-lg px-2 font-bold transition ${
                expanded ? "text-sm" : "text-xs sm:min-h-9"
              } ${
                editSubTab === sub.id
                  ? "bg-gold-500 text-white shadow-xs"
                  : "text-slate-600 hover:bg-gold-50 hover:text-slate-900"
              }`}
            >
              {sub.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable studio body */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {editSubTab === "select" && (
          <div className="space-y-3">
            {!selectedTable && !selectedDecor && (
              <div className="rounded-2xl border border-dashed border-linen-300 bg-linen-50/60 p-4 text-center">
                <p className="text-xs font-bold text-slate-700">
                  לא נבחר שולחן או אלמנט
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  לחצו על שולחן או אלמנט במפה כדי לערוך אותו, או גררו להזזה (חיצים במקלדת לדיוק).
                </p>
                <div className="mt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setEditSubTab("elements")}
                    className="btn-secondary min-h-11 w-full justify-center text-xs sm:min-h-9"
                  >
                    <Plus size={14} /> הוספת אלמנטים ושולחנות
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditSubTab("sketch")}
                    className="btn-secondary min-h-11 w-full justify-center text-xs sm:min-h-9"
                  >
                    <ImageIcon size={14} /> תמונת סקיצה ורקע
                  </button>
                </div>
              </div>
            )}

            {/* Selected table editor */}
            {selectedTable && (
              <div className="space-y-2.5 rounded-2xl border border-linen-300 bg-white p-3 shadow-2xs">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-800">עריכת שולחן נבחר</p>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleDuplicateTable(selectedTable)}
                      aria-label="שכפול שולחן"
                      className="btn-icon h-9 w-9"
                    >
                      <Copy size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteTable(selectedTable)}
                      aria-label="מחיקת שולחן"
                      className="btn-icon-danger h-9 w-9"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                <input
                  value={selectedTable.name}
                  onChange={(e) =>
                    setTables((prev) =>
                      prev.map((x) => (x.id === selectedTable.id ? { ...x, name: e.target.value } : x))
                    )
                  }
                  placeholder="תיאור (שולחן 5)"
                  className="min-h-10 w-full rounded-xl border border-slate-200 px-3 text-sm font-semibold outline-none focus:border-gold-400"
                />
                <input
                  value={selectedTable.subtitle || ""}
                  onChange={(e) =>
                    setTables((prev) =>
                      prev.map((x) => (x.id === selectedTable.id ? { ...x, subtitle: e.target.value } : x))
                    )
                  }
                  placeholder="תת תיאור (משפחה גרעינית)"
                  className="min-h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-gold-400"
                />
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-500">צורה</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {Object.entries(TABLE_SHAPES).map(([key, def]) => {
                      const active = normalizeTableShape(selectedTable.shape, selectedTable.type) === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleChangeShape(selectedTable, key)}
                          className={`min-h-10 rounded-xl border px-2 text-xs font-semibold transition sm:min-h-9 ${
                            active
                              ? "border-gold-500 bg-gold-50 text-gold-700"
                              : "border-slate-200 bg-white text-slate-600 hover:border-gold-300"
                          }`}
                        >
                          {def.label} ({key === "knight" ? 24 : 12})
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-500">גימור</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {Object.entries(TABLE_FINISHES).map(([key, label]) => {
                      const active = normalizeTableFinish(selectedTable.finish) === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            pushUndoSnapshot();
                            setTables((prev) =>
                              prev.map((x) => (x.id === selectedTable.id ? { ...x, finish: key } : x))
                            );
                          }}
                          className={`min-h-10 rounded-xl border px-2 text-xs font-semibold transition sm:min-h-9 ${
                            active
                              ? "border-gold-500 bg-gold-50 text-gold-700"
                              : "border-slate-200 bg-white text-slate-600 hover:border-gold-300"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-500">
                    <span>קיבולת כיסאות</span>
                    {selectedTable.capacity != null && (
                      <button
                        type="button"
                        onClick={() => {
                          pushUndoSnapshot();
                          setTables((prev) =>
                            prev.map((x) => (x.id === selectedTable.id ? { ...x, capacity: null } : x))
                          );
                        }}
                        className="font-semibold text-gold-700 hover:underline"
                      >
                        ברירת מחדל ({selectedTable.type === "knight" ? 24 : 12})
                      </button>
                    )}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="הפחתת כיסא"
                      onClick={() => {
                        pushUndoSnapshot();
                        const curr = tableCapacity(selectedTable);
                        const next = clamp(curr - 1, 2, 48);
                        setTables((prev) =>
                          prev.map((x) => (x.id === selectedTable.id ? { ...x, capacity: next } : x))
                        );
                      }}
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:border-gold-400 hover:bg-gold-50"
                    >
                      <Minus size={14} />
                    </button>
                    <input
                      type="number"
                      min="2"
                      max="48"
                      value={selectedTable.capacity ?? ""}
                      placeholder={`ברירת מחדל (${selectedTable.type === "knight" ? 24 : 12})`}
                      aria-label="קיבולת כיסאות מותאמת אישית"
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === "") {
                          setTables((prev) =>
                            prev.map((x) => (x.id === selectedTable.id ? { ...x, capacity: null } : x))
                          );
                          return;
                        }
                        const n = Math.round(Number(raw));
                        if (Number.isFinite(n) && n >= 2 && n <= 48) {
                          setTables((prev) =>
                            prev.map((x) => (x.id === selectedTable.id ? { ...x, capacity: n } : x))
                          );
                        }
                      }}
                      className="min-h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-2 text-center text-sm font-semibold tabular-nums text-slate-800 outline-none focus:border-gold-400"
                    />
                    <button
                      type="button"
                      aria-label="הוספת כיסא"
                      onClick={() => {
                        pushUndoSnapshot();
                        const curr = tableCapacity(selectedTable);
                        const next = clamp(curr + 1, 2, 48);
                        setTables((prev) =>
                          prev.map((x) => (x.id === selectedTable.id ? { ...x, capacity: next } : x))
                        );
                      }}
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:border-gold-400 hover:bg-gold-50"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-500">
                    <span className="inline-flex items-center gap-1"><RotateCw size={12} /> סיבוב</span>
                    <span className="tabular-nums">{normalizeTableRotation(selectedTable.rotation)}°</span>
                  </label>
                  <input
                    type="range"
                    min="0"
                    max="355"
                    step="5"
                    value={normalizeTableRotation(selectedTable.rotation)}
                    onChange={(e) =>
                      setTables((prev) =>
                        prev.map((x) => (x.id === selectedTable.id ? { ...x, rotation: Number(e.target.value) } : x))
                      )
                    }
                    className="w-full accent-gold-500"
                  />
                  <div className="mt-1 grid grid-cols-4 gap-1">
                    {[0, 45, 90, 135].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() =>
                          setTables((prev) =>
                            prev.map((x) => (x.id === selectedTable.id ? { ...x, rotation: deg } : x))
                          )
                        }
                        className="min-h-9 rounded-lg bg-linen-100 text-[11px] font-semibold text-slate-700 hover:bg-linen-200 sm:min-h-8"
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Selected decor editor */}
            {selectedDecor && (
              <div className="space-y-2 rounded-2xl border border-linen-300 bg-white p-3 shadow-2xs">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-800">עריכת אלמנט באולם</p>
                  <button
                    type="button"
                    aria-label="מחיקת אלמנט"
                    onClick={() => {
                      onUpdateHallLayout?.((prev) => ({
                        ...prev,
                        decor: (prev.decor || []).filter((d) => d.id !== selectedDecor.id),
                      }));
                      setSelectedDecorId(null);
                    }}
                    className="btn-icon-danger h-9 w-9"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <input
                  value={selectedDecor.label}
                  onChange={(e) =>
                    onUpdateHallLayout?.((prev) => ({
                      ...prev,
                      decor: (prev.decor || []).map((d) =>
                        d.id === selectedDecor.id ? { ...d, label: e.target.value } : d
                      ),
                    }))
                  }
                  className="min-h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-gold-400"
                />
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <label className="text-slate-500">
                    רוחב ({selectedDecor.w})
                    <input
                      type="range"
                      min="32"
                      max="280"
                      value={selectedDecor.w}
                      onChange={(e) =>
                        onUpdateHallLayout?.((prev) => ({
                          ...prev,
                          decor: (prev.decor || []).map((d) =>
                            d.id === selectedDecor.id ? { ...d, w: Number(e.target.value) } : d
                          ),
                        }))
                      }
                      className="w-full accent-gold-500"
                    />
                  </label>
                  <label className="text-slate-500">
                    גובה ({selectedDecor.h})
                    <input
                      type="range"
                      min="24"
                      max="220"
                      value={selectedDecor.h}
                      onChange={(e) =>
                        onUpdateHallLayout?.((prev) => ({
                          ...prev,
                          decor: (prev.decor || []).map((d) =>
                            d.id === selectedDecor.id ? { ...d, h: Number(e.target.value) } : d
                          ),
                        }))
                      }
                      className="w-full accent-gold-500"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        )}

        {editSubTab === "elements" && (
          <div className="space-y-3">
            {/* Quick add tables */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
              <p className="mb-2 text-xs font-bold text-slate-800">הוספת שולחן חדש למפה</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleQuickAddTable("standard")}
                  className="btn-primary min-h-11 justify-center px-2 text-xs sm:min-h-10"
                >
                  <Plus size={14} /> שולחן רגיל (12)
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickAddTable("knight")}
                  className="btn-secondary min-h-11 justify-center px-2 text-xs sm:min-h-10"
                >
                  <Plus size={14} /> שולחן אבירים (24)
                </button>
              </div>
            </div>

            {/* Add decor buttons */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
              <p className="mb-2 text-xs font-bold text-slate-800">אלמנטים באולם</p>
              <div className="grid grid-cols-2 gap-1.5">
                {Object.entries(DECOR_KINDS).map(([kind, def]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => handleAddDecor(kind)}
                    className="min-h-11 rounded-xl border border-linen-300 bg-linen-50 px-2 text-xs font-semibold text-slate-700 transition hover:border-gold-400 hover:bg-gold-50 sm:min-h-9"
                  >
                    + {def.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Unplaced tables tray */}
            {unplacedTables.length > 0 && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-2.5">
                <p className="mb-1.5 text-xs font-bold text-amber-900">
                  שולחנות שעוד לא מוקמו ({unplacedTables.length})
                </p>
                <ul className="max-h-44 space-y-1 overflow-y-auto">
                  {unplacedTables.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5 text-xs">
                      <span className="truncate font-semibold text-slate-700">{t.name}</span>
                      <button
                        type="button"
                        onClick={() => {
                          handlePlaceTable(t);
                          setEditSubTab("select");
                        }}
                        className="min-h-9 shrink-0 rounded-lg bg-gold-500 px-2.5 font-bold text-white sm:min-h-8"
                      >
                        מקם במפה
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {editSubTab === "sketch" && (
          <div className="space-y-3">
            {/* AI automatic sketch detection */}
            {onAnalyzeSketch && (isAdmin || isOwner) && (
              <div className="rounded-2xl border border-gold-300 bg-gradient-to-b from-gold-50 to-white p-3 shadow-2xs">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Sparkles size={14} className="text-gold-600" /> זיהוי אוטומטי מתמונת סקיצה (<bdi dir="ltr">AI</bdi>)
                </p>
                <p className="mb-2.5 text-[11px] leading-relaxed text-slate-600">
                  העלו תמונה של הסקיצה המעודכנת והמערכת תזהה שולחנות, מיקומים, צורות וכיסאות לאישורכם.
                </p>
                <button
                  type="button"
                  onClick={() => setAiModalOpen(true)}
                  className="btn-primary min-h-11 w-full justify-center text-xs sm:min-h-10"
                >
                  <Sparkles size={14} /> זהה שולחנות מסקיצה (<bdi dir="ltr">AI</bdi>)
                </button>
              </div>
            )}

            {/* Sketch background image */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
              <p className="mb-1 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <ImageIcon size={14} /> תמונת רקע סקיצה
              </p>
              <p className="mb-2.5 text-[11px] leading-relaxed text-slate-500">
                העלו צילום של סקיצת האולם כרקע מתחת לשולחנות כדי למקם בקלות ובדיוק.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleUploadBgFile}
                className="hidden"
              />
              {isOwner && onUploadBackground ? (
                <button
                  type="button"
                  disabled={uploadingBg}
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-secondary min-h-11 w-full justify-center text-xs sm:min-h-10"
                >
                  {uploadingBg ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {hallLayout?.backgroundUrl ? "החלף תמונת סקיצה" : "העלה תמונת סקיצה"}
                </button>
              ) : (
                <p className="rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                  רק בעלי החתונה יכולים להעלות תמונת סקיצה.
                </p>
              )}
              {hallLayout?.backgroundUrl && (
                <div className="mt-2.5 space-y-2">
                  <label className="block text-[11px] font-semibold text-slate-500">
                    שקיפות: {Math.round((hallLayout.backgroundOpacity ?? 0.55) * 100)}%
                    <input
                      type="range"
                      min="0.1"
                      max="1"
                      step="0.05"
                      value={hallLayout.backgroundOpacity ?? 0.55}
                      onChange={(e) =>
                        onUpdateHallLayout?.((prev) => ({
                          ...prev,
                          backgroundOpacity: Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full accent-gold-500"
                    />
                  </label>
                  <div className="rounded-xl border border-linen-200 bg-linen-50/70 p-2.5">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-[11px] font-bold text-slate-700">חיתוך שולי התמונה</p>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateHallLayout?.((prev) => ({
                              ...prev,
                              backgroundCrop: computeFallbackAutoCrop({
                                placedTables,
                                decor: prev.decor || [],
                                world: HALL_WORLD,
                              }),
                            }))
                          }
                          className="min-h-8 rounded-lg bg-gold-50 px-2 text-[11px] font-bold text-gold-700 ring-1 ring-gold-200 transition hover:bg-gold-100 sm:min-h-7"
                        >
                          חיתוך חכם
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateHallLayout?.((prev) => ({
                              ...prev,
                              backgroundCrop: { top: 0, right: 0, bottom: 0, left: 0 },
                            }))
                          }
                          className="min-h-8 rounded-lg bg-white px-2 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50 sm:min-h-7"
                        >
                          איפוס
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                      {[
                        { key: "top", label: "למעלה" },
                        { key: "bottom", label: "למטה" },
                        { key: "right", label: "ימין" },
                        { key: "left", label: "שמאל" },
                      ].map(({ key, label }) => {
                        const val = effectiveBackgroundCrop?.[key] ?? 0;
                        return (
                          <label key={key} className="block text-[11px] font-medium text-slate-600">
                            <span className="flex items-center justify-between gap-1">
                              <span>{label}</span>
                              <span className="font-semibold text-slate-700 tabular-nums">{val}%</span>
                            </span>
                            <input
                              type="range"
                              min="0"
                              max="35"
                              step="1"
                              value={val}
                              aria-label={`חיתוך ${label}`}
                              onChange={(e) => {
                                const nextVal = Number(e.target.value);
                                onUpdateHallLayout?.((prev) => {
                                  const base =
                                    prev.backgroundCrop != null
                                      ? prev.backgroundCrop
                                      : effectiveBackgroundCrop || { top: 0, right: 0, bottom: 0, left: 0 };
                                  return {
                                    ...prev,
                                    backgroundCrop: normalizeBackgroundCrop({ ...base, [key]: nextVal }),
                                  };
                                });
                              }}
                              className="mt-0.5 h-5 w-full accent-gold-500"
                            />
                          </label>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-[10px] leading-snug text-slate-500">
                      מסיר שולי צילום מסך (כגון כפתורי זום) בלי להזיז את מיקומי השולחנות.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateHallLayout?.((prev) => ({ ...prev, backgroundUrl: "", backgroundCrop: null }))}
                    className="min-h-10 w-full rounded-xl bg-rose-50 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100 sm:min-h-9"
                  >
                    הסר תמונת רקע
                  </button>
                </div>
              )}
            </div>

            {/* Explicit Seed Button */}
            {effectiveCanEdit && (
              <div
                className={`rounded-2xl border p-3 ${
                  placedTables.length === 0
                    ? "border-gold-300 bg-gold-50/80"
                    : "border-slate-200/80 bg-white"
                }`}
              >
                <p className="text-xs font-bold text-slate-800">
                  טעינת פריסת אולם מ־<bdi dir="ltr">iPlan</bdi> (36 שולחנות)
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  ממקם מחדש את 36 השולחנות (5–40) ושומר את כל המוזמנים המשובצים.
                </p>
                <button
                  type="button"
                  onClick={() => setSeedOpen(true)}
                  className={`${
                    placedTables.length === 0 ? "btn-primary" : "btn-secondary"
                  } mt-2.5 min-h-11 w-full justify-center text-xs sm:min-h-10`}
                >
                  <LayoutGrid size={14} /> טען פריסת <bdi dir="ltr">iPlan</bdi> (36 שולחנות)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  ) : (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Normal mode tab switcher — 2 tabs only */}
      <div className={`flex shrink-0 items-center border-b border-linen-200 bg-linen-50/70 ${expanded ? "gap-1.5 p-2.5" : "gap-1 p-2"}`}>
        <button
          type="button"
          onClick={() => setPanelTab("waiting")}
          className={`min-h-11 flex-1 rounded-xl px-2 transition ${
            expanded ? "text-sm font-bold" : "text-xs font-semibold sm:min-h-9"
          } ${
            panelTab === "waiting"
              ? "bg-white text-slate-900 shadow-xs ring-1 ring-linen-300"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          ממתינים ({waitingGuests.length})
        </button>
        <button
          type="button"
          onClick={() => setPanelTab("table")}
          className={`min-h-11 flex-1 rounded-xl px-2 transition ${
            expanded ? "text-sm font-bold" : "text-xs font-semibold sm:min-h-9"
          } ${
            panelTab === "table"
              ? "bg-white text-slate-900 shadow-xs ring-1 ring-linen-300"
              : "text-slate-500 hover:text-slate-800"
          }`}
        >
          {selectedTable ? `שולחן ${formatTableShortLabel(selectedTable)}` : "פרטי שולחן"}
        </button>
      </div>

      {/* Scrollable body */}
      <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${expanded ? "p-3.5" : "p-3"}`}>
        {panelTab === "waiting" && (
          <div className={expanded ? "space-y-3" : "space-y-2.5"}>
            <div className="space-y-2">
              <div className="relative">
                <Search size={expanded ? 16 : 14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={waitQuery}
                  onChange={(e) => setWaitQuery(e.target.value)}
                  placeholder="חיפוש ממתינים…"
                  aria-label="חיפוש ברשימת ממתינים לשיבוץ"
                  className={`w-full rounded-xl border border-slate-200 bg-white pl-3 outline-none focus:border-gold-400 focus:ring-2 focus:ring-gold-200 ${
                    expanded ? "min-h-11 pr-9 text-base sm:text-sm" : "min-h-10 pr-8 text-sm"
                  }`}
                />
              </div>
              <div className={`grid gap-2 ${allCategories.length > 0 ? "grid-cols-2" : "grid-cols-1"}`}>
                {allCategories.length > 0 && (
                  <select
                    value={waitCat}
                    onChange={(e) => setWaitCat(e.target.value)}
                    aria-label="סינון ממתינים לפי קטגוריה"
                    className={`filter-select min-w-0 ${expanded ? "min-h-11 text-sm" : "min-h-10 text-xs"}`}
                  >
                    <option value="all">כל הקטגוריות ({totalWaitingSeats})</option>
                    {allCategories.map((c) => {
                      const seats = waitingSeatsByCategory.get(c) || 0;
                      return (
                        <option key={c} value={c}>
                          {c} ({seats})
                        </option>
                      );
                    })}
                  </select>
                )}
                <select
                  value={waitSort}
                  onChange={(e) => setWaitSort(e.target.value)}
                  aria-label="מיון ממתינים"
                  className={`filter-select min-w-0 ${expanded ? "min-h-11 text-sm" : "min-h-10 text-xs"}`}
                >
                  <option value="default">סדר ברירת מחדל</option>
                  <option value="seats_desc">גדולים קודם</option>
                  <option value="name">לפי שם</option>
                </select>
              </div>
            </div>

            {filteredWaiting.length === 0 ? (
              <p className={`rounded-2xl bg-slate-50 px-4 py-6 text-center text-slate-500 ${expanded ? "text-sm" : "text-xs"}`}>
                {waitingGuests.length === 0
                  ? "כל המוזמנים שאישרו הגעה כבר משובצים ✓"
                  : "אין תוצאות תואמות לסינון."}
              </p>
            ) : (
              <ul className={expanded ? "space-y-2" : "space-y-1.5"}>
                {filteredWaiting.map((g) => {
                  const isPicking = activeAssignGuest?.id === g.id;
                  const seats = guestSeats(g);
                  const phoneTag = formatGuestDisambiguator(g, duplicateGuestNames, { includeCategory: false });
                  return (
                    <li
                      key={g.id}
                      onPointerDown={(e) => {
                        if (!effectiveCanEdit || isMobileViewport || e.button !== 0) return;
                        if (e.target.closest?.("button")) return;
                        guestDragRef.current = { guestId: g.id, x: e.clientX, y: e.clientY, overTableId: null };
                        setDragState(guestDragRef.current);
                      }}
                      className={`rounded-2xl border transition ${
                        expanded ? "px-3.5 py-3 text-base" : "px-3 py-2 text-sm"
                      } ${
                        isPicking
                          ? "border-sage-400 bg-sage-50 ring-2 ring-sage-200"
                          : "border-slate-200/80 bg-white hover:border-gold-300"
                      } ${effectiveCanEdit && !isMobileViewport ? "cursor-grab active:cursor-grabbing" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className={`flex flex-wrap items-center gap-1.5 text-slate-800 ${expanded ? "text-base font-bold" : "font-semibold"}`}>
                            <span className="truncate">{g.name}</span>
                            {phoneTag && (
                              <span className="inline-flex shrink-0 items-center rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-800 ring-1 ring-sky-200">
                                {phoneTag}
                              </span>
                            )}
                          </p>
                          <div className={`mt-1 flex flex-wrap items-center gap-1.5 text-slate-500 ${expanded ? "text-xs" : "text-[11px]"}`}>
                            <span className="inline-flex items-center gap-1 rounded-full bg-linen-100 px-2 py-0.5 font-semibold text-slate-700 tabular-nums">
                              {seats} {seats === 1 ? "מקום" : "מקומות"}
                            </span>
                            {g.category && (
                              <span className="inline-flex items-center gap-1 truncate">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: categoryColorMap[g.category] || "#cbd5e1" }}
                                />
                                <span className="truncate">{g.category}</span>
                              </span>
                            )}
                          </div>
                        </div>
                        {effectiveCanEdit && (
                          isPicking ? (
                            <button
                              type="button"
                              onClick={() => setAssignGuestId(null)}
                              aria-label={`ביטול שיבוץ עבור ${g.name}`}
                              className={`inline-flex shrink-0 items-center gap-1 rounded-xl bg-white font-bold text-slate-600 ring-1 ring-slate-200 transition hover:bg-rose-50 hover:text-rose-700 hover:ring-rose-200 ${
                                expanded ? "min-h-10 px-3.5 py-2 text-sm" : "min-h-11 px-3 py-1.5 text-xs sm:min-h-8"
                              }`}
                            >
                              <X size={expanded ? 15 : 13} />
                              ביטול
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (!placedTables.some((t) => tableFitsGuest(t, g))) {
                                  notify?.(
                                    "אין כרגע שולחן במפה עם מספיק מקומות פנויים עבור רשומה זו",
                                    { tone: "error" }
                                  );
                                  return;
                                }
                                setEditMode(false);
                                setAssignGuestId(g.id);
                                if (isMobileViewport) setSheetOpen(false);
                              }}
                              className={`inline-flex shrink-0 items-center gap-1 rounded-xl bg-gold-50 font-bold text-gold-700 ring-1 ring-gold-200 transition hover:bg-gold-100 ${
                                expanded ? "min-h-10 px-3.5 py-2 text-sm" : "min-h-11 px-3 py-1.5 text-xs sm:min-h-8"
                              }`}
                            >
                              <UserPlus size={expanded ? 15 : 13} />
                              שבץ
                            </button>
                          )
                        )}
                      </div>
                      {isPicking && (
                        <div className={`pointer-events-none mt-2 flex items-center gap-2 rounded-xl bg-white/90 px-2.5 py-1.5 font-semibold text-sage-600 ring-1 ring-sage-200 ${expanded ? "text-xs" : "text-[11px]"}`}>
                          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sage-600" />
                          <span>
                            לחצו עכשיו על שולחן מודגש בירוק במפה לשיבוץ{" "}
                            <span className="hidden sm:inline" aria-hidden="true">←</span>
                          </span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {panelTab === "table" && (
          <div className="space-y-3">
            {!selectedTable ? (
              <p className="rounded-2xl bg-slate-50 px-4 py-8 text-center text-xs text-slate-500">
                לחצו על שולחן במפה כדי לראות מי יושב בו ולבצע שינויים.
              </p>
            ) : (() => {
              const t = selectedTable;
              const cap = tableCapacity(t);
              const used = seatsUsed(t);
              const left = cap - used;
              const st = tableStatus(t);
              const reserveSet = new Set(Array.isArray(t.reserveGuestIds) ? t.reserveGuestIds : []);
              const reserveSeats = (t.guestIds || []).reduce(
                (sum, gid) => sum + (reserveSet.has(gid) && guestById[gid] ? guestSeats(guestById[gid]) : 0),
                0
              );
              const tNum = extractTableNumber(t.name);
              const tAudit = tNum != null ? seatingParityView?.tableAuditByNum?.get(tNum) : null;

              return (
                <>
                  <div className={`rounded-2xl border border-linen-300 bg-linen-50/70 ${expanded ? "p-3.5" : "p-3"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3 className={`truncate font-display font-bold text-slate-800 ${expanded ? "text-xl" : "text-lg"}`}>{t.name}</h3>
                        {quickEditingSub && effectiveCanEdit ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const nextSub = quickSubDraft.trim();
                              setTables((prev) =>
                                prev.map((x) => (x.id === t.id ? { ...x, subtitle: nextSub } : x))
                              );
                              setQuickEditingSub(false);
                              notify?.(nextSub ? `תת־תיאור עודכן ל־״${nextSub}״` : "תת־התיאור הוסר", { tone: "success" });
                            }}
                            className="mt-1 flex items-center gap-1"
                          >
                            <input
                              autoFocus
                              value={quickSubDraft}
                              onChange={(e) => setQuickSubDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") setQuickEditingSub(false);
                              }}
                              placeholder="תת תיאור (משפחה גרעינית)"
                              aria-label="עריכה מהירה של תת־תיאור"
                              className="min-h-8 min-w-0 flex-1 rounded-lg border border-gold-400 bg-white px-2 text-xs text-slate-800 outline-none focus:ring-2 focus:ring-gold-200"
                            />
                            <button
                              type="submit"
                              aria-label="שמירת תת־תיאור"
                              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gold-500 text-white hover:bg-gold-600"
                            >
                              <Check size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setQuickEditingSub(false)}
                              aria-label="ביטול עריכת תת־תיאור"
                              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50"
                            >
                              <X size={13} />
                            </button>
                          </form>
                        ) : (
                          <div className="mt-0.5 flex items-center gap-1.5">
                            {t.subtitle ? (
                              <p className={`truncate font-semibold text-gold-700 ${expanded ? "text-sm" : "text-xs"}`}>{t.subtitle}</p>
                            ) : effectiveCanEdit ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickSubDraft("");
                                  setQuickEditingSub(true);
                                }}
                                className={`font-medium text-slate-400 underline-offset-2 hover:text-gold-700 hover:underline ${expanded ? "text-xs" : "text-[11px]"}`}
                              >
                                + הוסף תת־תיאור
                              </button>
                            ) : null}
                            {t.subtitle && effectiveCanEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickSubDraft(t.subtitle || "");
                                  setQuickEditingSub(true);
                                }}
                                aria-label="עריכה מהירה של תת־תיאור השולחן"
                                title="עריכת תת־תיאור"
                                className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-slate-400 transition hover:bg-gold-50 hover:text-gold-700"
                              >
                                <Pencil size={12} />
                              </button>
                            )}
                          </div>
                        )}
                        {reserveSeats > 0 && (
                          <p className="mt-1 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-300">
                            מתוכם {reserveSeats} {reserveSeats === 1 ? "מקום רזרבה" : "מקומות רזרבה"}
                          </p>
                        )}
                      </div>
                      <span className={`shrink-0 rounded-full font-bold tabular-nums ${expanded ? "px-3 py-1 text-xs" : "px-2.5 py-0.5 text-[11px]"} ${STATUS_STYLE[st].chip}`}>
                        {used}/{cap}
                      </span>
                    </div>
                    <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-white ring-1 ring-linen-200">
                      <div
                        className={`h-full rounded-full transition-all ${
                          st === "over" ? "bg-rose-500" : st === "full" ? "bg-sage-500" : "bg-gold-500"
                        }`}
                        style={{ width: `${Math.min(100, (used / Math.max(1, cap)) * 100)}%` }}
                      />
                    </div>
                    {tAudit && !tAudit.exactMatch && seatingParityView?.signatureMatches && (
                      <button
                        type="button"
                        onClick={() => onOpenAuditForTable?.(tNum)}
                        className="mt-2 inline-flex min-h-9 items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200 transition hover:bg-rose-100"
                      >
                        <AlertTriangle size={12} />
                        {tAudit.issueCount === 1 ? "פער אחד ב־iPlan" : `${tAudit.issueCount} פערים ב־iPlan`}
                      </button>
                    )}
                  </div>

                  {effectiveCanEdit && (
                    <div className={`grid gap-2 ${tables.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                      <button
                        type="button"
                        disabled={left <= 0 && !addToTableOpen}
                        aria-expanded={addToTableOpen}
                        onClick={() => {
                          setAddToTableOpen((v) => !v);
                          setAddSearch("");
                          setAddCat("all");
                          setAddOnlyFits(true);
                        }}
                        className={`min-h-11 w-full justify-center px-2 ${expanded ? "text-sm" : "text-xs sm:min-h-9"} ${
                          addToTableOpen
                            ? "inline-flex items-center gap-1.5 rounded-xl border border-gold-400 bg-gold-100/90 font-bold text-slate-900 shadow-xs transition hover:bg-gold-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500"
                            : "btn-secondary"
                        }`}
                      >
                        {addToTableOpen ? (
                          <>
                            <X size={14} />
                            סגור הוספה
                          </>
                        ) : (
                          <>
                            <Plus size={14} />
                            {left <= 0 ? "השולחן מלא" : "הוסף רשומה"}
                          </>
                        )}
                      </button>
                      {tables.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setSwapOpen(true)}
                          className={`btn-secondary min-h-11 w-full justify-center px-2 ${expanded ? "text-sm" : "text-xs sm:min-h-9"}`}
                        >
                          <ArrowLeftRight size={14} />
                          החלף שולחן
                        </button>
                      )}
                    </div>
                  )}

                  {addToTableOpen && effectiveCanEdit && (
                    <div className="space-y-2 rounded-2xl border border-gold-200 bg-gold-50/40 p-2.5">
                      <div className="flex items-center justify-between gap-2 px-0.5">
                        <span className="text-xs font-bold text-slate-700">
                          הוספת ממתינים לשולחן
                        </span>
                        <button
                          type="button"
                          onClick={() => setAddToTableOpen(false)}
                          aria-label="סגירת רשימת ההוספה"
                          title="סגירה"
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-white hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400"
                        >
                          <X size={15} />
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        <input
                          value={addSearch}
                          onChange={(e) => setAddSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setAddToTableOpen(false);
                          }}
                          placeholder="חיפוש ממתינים להוספה…"
                          aria-label="חיפוש ממתינים להוספה"
                          className="min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-gold-400"
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          {allCategories.length > 0 && (
                            <select
                              value={addCat}
                              onChange={(e) => setAddCat(e.target.value)}
                              aria-label="סינון ממתינים להוספה לפי קטגוריה"
                              className="filter-select min-h-10 min-w-0 flex-1 text-xs"
                            >
                              <option value="all">כל הקטגוריות ({totalWaitingSeats})</option>
                              {allCategories.map((c) => {
                                const seats = waitingSeatsByCategory.get(c) || 0;
                                return (
                                  <option key={c} value={c}>
                                    {c} ({seats})
                                  </option>
                                );
                              })}
                            </select>
                          )}
                          <button
                            type="button"
                            aria-pressed={addOnlyFits}
                            onClick={() => setAddOnlyFits((v) => !v)}
                            className={`min-h-10 shrink-0 rounded-xl px-2.5 text-[11px] font-bold ring-1 transition ${
                              addOnlyFits
                                ? "bg-sage-600 text-white ring-sage-600"
                                : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"
                            }`}
                          >
                            נכנסים (עד {Math.max(0, left)})
                          </button>
                        </div>
                      </div>
                      <ul className="max-h-52 space-y-1 overflow-y-auto">
                        {quickAddList.length === 0 ? (
                          <li className="py-2 text-center text-xs text-slate-500">אין ממתינים זמינים</li>
                        ) : (
                          quickAddList.map(({ g, fits }) => {
                            const phoneTag = formatGuestDisambiguator(g, duplicateGuestNames, { includeCategory: false });
                            return (
                            <li key={g.id} className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-2 text-xs">
                              <div className="min-w-0 flex-1">
                                <p className="flex flex-wrap items-center gap-1 font-medium text-slate-700">
                                  <span className="truncate">{g.name}</span>
                                  <span className="text-slate-400">({guestSeats(g)})</span>
                                  {phoneTag && (
                                    <span className="inline-flex shrink-0 items-center rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800 ring-1 ring-sky-200">
                                      {phoneTag}
                                    </span>
                                  )}
                                </p>
                                {g.category && (
                                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                                    <span
                                      className="h-2 w-2 shrink-0 rounded-full"
                                      style={{ backgroundColor: categoryColorMap[g.category] || "#cbd5e1" }}
                                    />
                                    <span className="truncate">{g.category}</span>
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={!fits}
                                onClick={() => {
                                  handleAssignWithUndo(t.id, g.id);
                                  if (used + guestSeats(g) >= cap) {
                                    setAddToTableOpen(false);
                                  }
                                }}
                                className="min-h-10 shrink-0 rounded-lg bg-sage-600 px-3 font-bold text-white transition hover:bg-sage-500 disabled:opacity-40 sm:min-h-8 sm:px-2.5"
                              >
                                {fits ? "שבץ" : "אין מקום"}
                              </button>
                            </li>
                            );
                          })
                        )}
                      </ul>
                    </div>
                  )}

                  <ul className="space-y-1.5">
                    {(t.guestIds || []).length === 0 ? (
                      <li className="rounded-2xl bg-slate-50 px-3 py-5 text-center text-xs text-slate-400">
                        השולחן ריק כרגע.
                      </li>
                    ) : (
                      (t.guestIds || []).map((gid) => {
                        const g = guestById[gid];
                        if (!g) return null;
                        const notConfirmed = g.rsvp !== "confirmed";
                        const isReserve = reserveSet.has(gid);
                        const phoneTag = formatGuestDisambiguator(g, duplicateGuestNames, { includeCategory: false });
                        return (
                          <li
                            key={gid}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl ${
                              expanded ? "px-3 py-2.5 text-base" : "px-2.5 py-2 text-sm"
                            } ${
                              notConfirmed
                                ? "bg-amber-50 ring-1 ring-amber-200"
                                : isReserve
                                ? "bg-amber-50/85 ring-1 ring-amber-300"
                                : "bg-slate-50"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <p className={`flex flex-wrap items-center gap-1.5 ${expanded ? "font-semibold" : "font-medium"} ${notConfirmed ? "text-slate-400 line-through" : isReserve ? "text-amber-950" : "text-slate-800"}`}>
                                <span className="truncate">{g.name}</span>
                                <span className={`text-slate-400 ${expanded ? "text-sm" : "text-xs"}`}>({guestSeats(g)})</span>
                                {phoneTag && (
                                  <span className="inline-flex shrink-0 items-center rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800 ring-1 ring-sky-200">
                                    {phoneTag}
                                  </span>
                                )}
                                {isReserve && !notConfirmed && !effectiveCanEdit && (
                                  <span className="inline-flex items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-300">
                                    רזרבה
                                  </span>
                                )}
                              </p>
                              {g.category && (
                                <p className={`mt-0.5 flex items-center gap-1 text-slate-500 ${expanded ? "text-xs" : "text-[11px]"}`}>
                                  <span
                                    className="h-2 w-2 rounded-full"
                                    style={{ backgroundColor: categoryColorMap[g.category] || "#cbd5e1" }}
                                  />
                                  <span className="truncate">{g.category}</span>
                                </p>
                              )}
                            </div>
                            {effectiveCanEdit && (
                              <div className="flex shrink-0 items-center gap-1">
                                {!notConfirmed && toggleReserve && (
                                  <button
                                    type="button"
                                    onClick={() => toggleReserve(t.id, gid)}
                                    aria-pressed={isReserve}
                                    aria-label={isReserve ? `ביטול סימון רזרבה עבור ${g.name}` : `סימון ${g.name} כרזרבה`}
                                    className={`inline-flex min-h-9 shrink-0 items-center rounded-lg px-2 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 sm:min-h-8 ${
                                      isReserve
                                        ? "bg-amber-500 text-white shadow-2xs hover:bg-amber-600"
                                        : "bg-white text-amber-800 ring-1 ring-amber-200 hover:bg-amber-50"
                                    }`}
                                  >
                                    רזרבה
                                  </button>
                                )}
                                {!notConfirmed && tables.length > 1 && (
                                  <SeatingMoveMenu
                                    guestName={g.name}
                                    requiredSeats={guestSeats(g)}
                                    currentTableId={t.id}
                                    tables={tables}
                                    tableCapacity={tableCapacity}
                                    seatsUsed={seatsUsed}
                                    onSelect={(targetId) => moveGuest(t.id, targetId, gid)}
                                  />
                                )}
                                {!notConfirmed && placedTables.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAssignGuestId(null);
                                      setEditMode(false);
                                      setMovingState({ fromTableId: t.id, guestId: gid });
                                      if (isMobileViewport) setSheetOpen(false);
                                    }}
                                    aria-label={`העברת ${g.name} בלחיצה על המפה`}
                                    title="העבר בלחיצה על שולחן במפה"
                                    className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white text-sage-600 ring-1 ring-sage-200 transition hover:bg-sage-50"
                                  >
                                    <MapPin size={14} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => unassign(t.id, gid)}
                                  aria-label={`הסרת ${g.name} מהשולחן`}
                                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                                >
                                  <X size={15} />
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })
                    )}
                  </ul>
                </>
              );
            })()}
          </div>
        )}

      </div>
    </div>
  );

  // --- Mobile bottom sheet peek label ---
  const peekTitle = hostessMode
    ? hostessMatch
      ? `${hostessMatch.guest.name} → ${hostessMatch.table ? hostessMatch.table.name : "טרם שובץ"}`
      : "מצב דיילת · חיפוש מהיר (קריאה בלבד)"
    : activeMovingGuest
    ? `מצב העברה: לחצו על שולחן (${activeMovingGuest.name})`
    : activeAssignGuest
    ? `מצב שיבוץ: לחצו על שולחן (${activeAssignGuest.name})`
    : selectedTable && panelTab === "table"
    ? `${selectedTable.name} · ${seatsUsed(selectedTable)}/${tableCapacity(selectedTable)}`
    : editMode
    ? "עריכת סקיצה"
    : `ממתינים לשיבוץ · ${waitingGuests.length} רשומות`;

  const toolbarControls = (
    <div className="flex flex-wrap items-center gap-1.5">
      {effectiveCanEdit && (
        <button
          type="button"
          onClick={handleToggleEdit}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3.5 font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${
            expanded ? "text-xs sm:min-h-10 sm:text-sm" : "text-xs sm:min-h-9"
          } ${
            editMode
              ? "border-gold-600 bg-gold-500 text-slate-950 shadow-sm shadow-gold-500/25 hover:bg-gold-600 focus-visible:ring-gold-500"
              : "border-gold-300 bg-gradient-to-b from-gold-50 to-linen-100 text-gold-700 shadow-xs hover:border-gold-400 hover:from-gold-100 hover:to-gold-50 hover:shadow-sm focus-visible:ring-gold-400"
          }`}
        >
          <Pencil size={14} />
          {editMode ? "סיום עריכה" : "עריכת סקיצה"}
        </button>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {!expanded && (
          <span className="hidden text-[11px] font-semibold text-slate-500 sm:inline">
            צביעת כיסאות:
          </span>
        )}
        <div className="inline-flex rounded-xl bg-linen-100 p-1 ring-1 ring-linen-200">
          <button
            type="button"
            title="צובע כיסאות ומסגרת לפי מצב תפוסת השולחן (ריק / חלקי / מלא / חריגה)"
            onClick={() => {
              setColorBy("occupancy");
              setActiveGroupFilter(null);
            }}
            className={`inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition ${
              expanded ? "sm:min-h-8" : "sm:min-h-7"
            } ${
              colorBy === "occupancy" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
            }`}
          >
            <Armchair size={13} /> תפוסה
          </button>
          <button
            type="button"
            title="צובע כיסאות לפי קטגוריית המוזמן (משפחה, חברים וכו׳) ומאפשר סינון לפי קטגוריה"
            onClick={() => setColorBy("group")}
            className={`inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition ${
              expanded ? "sm:min-h-8" : "sm:min-h-7"
            } ${
              colorBy === "group" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
            }`}
          >
            <Palette size={13} /> קטגוריות
          </button>
        </div>
      </div>
      <button
        type="button"
        aria-pressed={showSubtitles}
        onClick={() => setShowSubtitles((v) => !v)}
        title="הצגת תת־תיאור השולחן ישירות מתחת לכל שולחן במפה"
        className={`inline-flex min-h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition ${
          expanded ? "sm:min-h-10" : "sm:min-h-9"
        } ${
          showSubtitles
            ? "border-gold-400 bg-gold-50 text-gold-700 shadow-2xs"
            : "border-linen-300 bg-white text-slate-500 hover:bg-linen-50"
        }`}
      >
        <Tag size={13} /> שמות שולחנות
      </button>
      <button
        type="button"
        aria-pressed={hostessMode}
        onClick={handleToggleHostess}
        title="מצב קריאה בלבד ליום האירוע — חיפוש מהיר של שולחן אורח ללא אפשרות עריכה"
        className={`inline-flex min-h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition ${
          expanded ? "sm:min-h-10" : "sm:min-h-9"
        } ${
          hostessMode
            ? "border-sage-600 bg-sage-600 text-white shadow-xs"
            : "border-linen-300 bg-white text-slate-600 hover:bg-linen-50"
        }`}
      >
        <UserCheck size={13} /> {hostessMode ? "יציאה ממצב דיילת" : "מצב דיילת"}
      </button>
      {editMode && !expanded && (
        <span className="hidden items-center rounded-full bg-gold-50 px-2.5 py-1 text-[11px] font-semibold text-gold-700 ring-1 ring-gold-200 lg:inline-flex">
          גררו שולחנות ואלמנטים · חיצים לדיוק
        </span>
      )}
    </div>
  );

  const searchOverlayBox = (extraClass = "") => (
    <div className={`relative min-w-0 ${extraClass}`}>
      <Search
        size={expanded ? 15 : 14}
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
      />
      <input
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        placeholder={hostessMode ? "חיפוש אורח…" : "איפה יושב/ת? חיפוש…"}
        aria-label="חיפוש מוזמן או שולחן במפה"
        className={`w-full rounded-xl border border-slate-200 bg-white/95 pr-8 pl-8 text-slate-800 shadow-sm backdrop-blur outline-none focus:border-gold-400 focus:ring-2 focus:ring-gold-200 ${
          expanded ? "min-h-10 text-base sm:text-sm" : "min-h-10 text-sm"
        }`}
      />
      {searchQuery && (
        <button
          type="button"
          onClick={() => setSearchQuery("")}
          aria-label="ניקוי חיפוש במפה"
          className="absolute left-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X size={14} />
        </button>
      )}
      {searchResults.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-64 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl">
          {searchResults.map((res) => (
            <li key={res.id}>
              <button
                type="button"
                onClick={() => handleSelectSearchResult(res)}
                className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-right hover:bg-gold-50 ${
                  expanded ? "text-sm" : "text-xs"
                }`}
              >
                <span className="truncate font-semibold text-slate-800">{res.label}</span>
                <span className="shrink-0 text-[11px] text-slate-500">{res.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  const mobileToolsActive = editMode || hostessMode || colorBy === "group";

  const mapSurfaceClass = expanded
    ? isMobileViewport
      ? "relative min-h-0 flex-1 overflow-hidden"
      : "relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-3xl shadow-inner ring-1 ring-linen-300"
    : "relative h-[min(66vh,calc(100vw*0.95+80px))] min-h-[380px] overflow-hidden rounded-3xl shadow-inner ring-1 ring-slate-200 lg:h-[620px]";

  const mapControlsBottomClass = expanded && isMobileViewport ? "bottom-[70px]" : "bottom-3";

  const mapInnerContent = (
    <div
      ref={mapWrapRef}
      className={mapSurfaceClass}
      style={{
        touchAction: "none",
        background: "radial-gradient(120% 90% at 50% 40%, #fbfaf7, #efebe3)",
      }}
    >
      <div
        className="absolute inset-0 transition-transform duration-500"
        style={{
          transformOrigin: "50% 62%",
          transform: tilt ? "perspective(1500px) rotateX(34deg) scale(0.94)" : "none",
            }}
          >
            <svg
              ref={svgRef}
              viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
              role="application"
              aria-label="מפת האולם"
              onPointerDown={onSvgPointerDown}
              onPointerMove={onSvgPointerMove}
              onPointerUp={onSvgPointerUp}
              onPointerCancel={onSvgPointerUp}
              className="block h-full w-full select-none"
            >
              <defs>
                <pattern id="hm-tiles" width="22" height="22" patternUnits="userSpaceOnUse">
                  <rect width="22" height="22" fill="#4a4d53" />
                  <path d="M22 0H0V22" fill="none" stroke="#3d4045" strokeWidth="1" />
                </pattern>
                <pattern id="hm-planks" width="10" height="64" patternUnits="userSpaceOnUse">
                  <rect width="10" height="64" fill="#d8b281" />
                  <path d="M9.6 0V64" stroke="#c49d6a" strokeWidth="0.7" />
                  <path d="M0 41H10" stroke="#c49d6a" strokeWidth="0.5" />
                </pattern>
                <pattern id="hm-paving" width="44" height="44" patternUnits="userSpaceOnUse">
                  <rect width="44" height="44" fill="#e6e1d7" />
                  <path d="M44 0H0V44" fill="none" stroke="#dbd5c9" strokeWidth="1" />
                </pattern>
                <pattern id="hm-editGrid" width="12" height="12" patternUnits="userSpaceOnUse">
                  <path d="M12 0H0V12" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="0.6" />
                </pattern>
                <linearGradient id="hm-woodTop" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#cf975c" />
                  <stop offset="1" stopColor="#a4693a" />
                </linearGradient>
                <radialGradient id="hm-woodRound" cx="0.4" cy="0.35" r="0.75">
                  <stop offset="0" stopColor="#d9a56b" />
                  <stop offset="1" stopColor="#a66a38" />
                </radialGradient>
                <linearGradient id="hm-lightWood" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#e6c592" />
                  <stop offset="1" stopColor="#cfa56c" />
                </linearGradient>
                <linearGradient id="hm-linenTop" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#ffffff" />
                  <stop offset="1" stopColor="#f3eee4" />
                </linearGradient>
                <radialGradient id="hm-leaf" cx="0.5" cy="0.2" r="0.9">
                  <stop offset="0" stopColor="#9ccc65" />
                  <stop offset="1" stopColor="#4f8a35" />
                </radialGradient>
                <filter id="hm-shadow" x="-40%" y="-40%" width="180%" height="180%">
                  <feDropShadow dx="1.4" dy="2.4" stdDeviation="1.8" floodColor="#000" floodOpacity="0.45" />
                </filter>
                <filter id="hm-softShadow" x="-40%" y="-40%" width="180%" height="180%">
                  <feDropShadow dx="1" dy="1.6" stdDeviation="1.4" floodColor="#000" floodOpacity="0.26" />
                </filter>
                {hallLayout?.backgroundUrl && bgClipRect.hasCrop && (
                  <clipPath id="hm-bgClip">
                    <rect
                      x={bgClipRect.x}
                      y={bgClipRect.y}
                      width={bgClipRect.w}
                      height={bgClipRect.h}
                      rx="8"
                    />
                  </clipPath>
                )}
              </defs>

              {/* Hall architecture (hidden when a custom sketch image is uploaded so walls never clash) */}
              <rect x="-400" y="-300" width="1700" height="1500" fill="url(#hm-paving)" />
              {!hallLayout?.backgroundUrl && (
                <>
                  <rect x="30" y="150" width="78" height="630" fill="#d4dfc6" />
                  <rect x="758" y="150" width="70" height="630" fill="#d4dfc6" />
                  <rect x="104" y="179" width="658" height="508" rx="2" fill="#1d1f23" />
                  <rect x="108" y="183" width="650" height="500" fill="url(#hm-tiles)" />
                  <path d="M598 196H752V660H702V598H598Z" fill="url(#hm-planks)" />
                  <path d="M598 196V598" stroke="rgba(0,0,0,0.35)" strokeWidth="2" />
                  <rect x="584" y="232" width="14" height="98" fill="url(#hm-lightWood)" />
                  <rect x="584" y="440" width="14" height="140" fill="url(#hm-lightWood)" />
                  <line x1="603" y1="199.5" x2="748" y2="199.5" stroke="#fbf7ef" strokeWidth="3" strokeDasharray="1.6 2.4" />
                  <rect x="752" y="205" width="5" height="370" fill="#dfe6ec" />
                  {COLUMNS_X.map((cx) => (
                    <rect key={cx} x={cx - 4} y="179" width="8" height="7" rx="1" fill="#16181b" />
                  ))}
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <rect
                      key={i}
                      x="114"
                      y={352 + i * 38}
                      width="22"
                      height="34"
                      rx="2"
                      fill="url(#hm-lightWood)"
                      stroke="#b88c55"
                      strokeWidth="0.8"
                      filter="url(#hm-softShadow)"
                    />
                  ))}
                  <text x="125" y="466" transform="rotate(90 125 466)" textAnchor="middle" fontSize="7" fontWeight="700" fill="#7a5530" fontFamily="Heebo">
                    עמדות אוכל
                  </text>
                  <rect x="132" y="594" width="38" height="44" fill="none" stroke="#e3c493" strokeWidth="3" />
                  <rect x="220" y="671" width="290" height="11" rx="3" fill="#191919" />
                  <rect x="108" y="687" width="600" height="86" fill="#d2cdc3" />
                  <rect x="212" y="724" width="200" height="34" rx="2" fill="#f6f4ef" stroke="#e3dfd6" />
                  <Steps x={702} y={662} w={54} h={106} n={9} fill="#9b6237" line="#7a4a27" />
                  <text x="729" y="722" textAnchor="middle" fontSize="9" fontWeight="800" fill="#fff" fontFamily="Heebo">כניסה</text>
                  <path d="M729 703l-4 5h8z" fill="#fff" />
                  <Steps x={82} y={520} w={22} h={80} n={8} fill="#cbc6bc" line="#a9a398" />
                  <text x="70" y="560" transform="rotate(90 70 560)" textAnchor="middle" fontSize="7" fontWeight="700" fill="#6b665d" fontFamily="Heebo">מדרגות</text>
                  <text x="676" y="626" textAnchor="middle" fontSize="7" fontWeight="700" fill="#8a6237" fontFamily="Heebo" opacity="0.8">דק עץ</text>
                  {PALM_COORDS.map(([px, py, ps], idx) => (
                    <Palm key={idx} x={px} y={py} s={ps} />
                  ))}
                </>
              )}

              {/* Optional sketch underlay */}
              {hallLayout?.backgroundUrl && (
                <image
                  href={hallLayout.backgroundUrl}
                  x="0"
                  y="0"
                  width={HALL_WORLD.width}
                  height={HALL_WORLD.height}
                  opacity={hallLayout.backgroundOpacity ?? 0.55}
                  preserveAspectRatio="xMidYMid meet"
                  clipPath={bgClipRect.hasCrop ? "url(#hm-bgClip)" : undefined}
                />
              )}

              {/* Edit mode grid */}
              {editMode && (
                <rect
                  x={hallLayout?.backgroundUrl ? bgClipRect.x : 108}
                  y={hallLayout?.backgroundUrl ? bgClipRect.y : 183}
                  width={hallLayout?.backgroundUrl ? bgClipRect.w : 650}
                  height={hallLayout?.backgroundUrl ? bgClipRect.h : 500}
                  fill="url(#hm-editGrid)"
                />
              )}

              {/* Decor elements */}
              {(hallLayout?.decor || []).map((d) => {
                const dx = editDragOffset?.kind === "decor" && editDragOffset.id === d.id ? editDragOffset.x : d.x;
                const dy = editDragOffset?.kind === "decor" && editDragOffset.id === d.id ? editDragOffset.y : d.y;
                const isSel = editMode && selectedDecorId === d.id;
                return (
                  <g
                    key={d.id}
                    data-decor-id={d.id}
                    transform={`translate(${dx} ${dy})`}
                    style={{ cursor: editMode && effectiveCanEdit ? "move" : "default" }}
                  >
                    <g transform={`rotate(${d.rot || 0})`}>
                      {d.kind === "bar" ? (
                        <>
                          <rect x={-d.w / 2} y={-d.h / 2} width={d.w} height={d.h} rx="3" fill="url(#hm-lightWood)" stroke="#a87a45" filter="url(#hm-shadow)" />
                          <rect x={-d.w / 2 + 9} y={-d.h / 2 + 9} width={d.w - 18} height={d.h - 18} rx="2" fill="#5a5d63" />
                          <rect x={-d.w / 2 - 1} y="-12" width="11" height="24" fill="url(#hm-tiles)" />
                        </>
                      ) : d.kind === "dance" ? (
                        <rect
                          x={-d.w / 2}
                          y={-d.h / 2}
                          width={d.w}
                          height={d.h}
                          rx="4"
                          fill="rgba(255,255,255,0.08)"
                          stroke="rgba(255,255,255,0.55)"
                          strokeWidth="1.2"
                          strokeDasharray="4 3"
                        />
                      ) : (
                        <rect
                          x={-d.w / 2}
                          y={-d.h / 2}
                          width={d.w}
                          height={d.h}
                          rx="2.5"
                          fill={d.kind === "stage" ? "#3b3330" : d.kind === "chuppah" ? "#f8f5ee" : "#c48a52"}
                          stroke="#e8c999"
                          strokeWidth="2.2"
                          filter="url(#hm-shadow)"
                        />
                      )}
                      {isSel && (
                        <rect
                          x={-d.w / 2 - 5}
                          y={-d.h / 2 - 5}
                          width={d.w + 10}
                          height={d.h + 10}
                          rx="6"
                          fill="none"
                          stroke="#e8d4ab"
                          strokeWidth="2"
                          strokeDasharray="4 3"
                        />
                      )}
                    </g>
                    <text y="3" textAnchor="middle" fontFamily="Heebo" fontWeight="800" fontSize={d.kind === "bar" ? 10 : 8} fill={d.kind === "chuppah" ? "#8f7136" : "#fff"}>
                      {d.label}
                    </text>
                  </g>
                );
              })}

              {/* Placed tables */}
              {placedTables.map((t) => {
                const tx = editDragOffset?.kind === "table" && editDragOffset.id === t.id ? editDragOffset.x : Number(t.x);
                const ty = editDragOffset?.kind === "table" && editDragOffset.id === t.id ? editDragOffset.y : Number(t.y);
                const shape = normalizeTableShape(t.shape, t.type);
                const finish = normalizeTableFinish(t.finish);
                const rot = normalizeTableRotation(t.rotation);
                const cap = tableCapacity(t);
                const used = seatsUsed(t);
                const st = tableStatus(t);
                const slots = getChairSlots(shape, cap);
                const reserveSet = new Set(Array.isArray(t.reserveGuestIds) ? t.reserveGuestIds : []);
                let reserveSeatsOnTable = 0;
                const owners = [];
                for (const gid of t.guestIds || []) {
                  const g = guestById[gid];
                  if (!g) continue;
                  const count = guestSeats(g);
                  const isReserve = reserveSet.has(gid);
                  if (isReserve) reserveSeatsOnTable += count;
                  for (let i = 0; i < count; i++) owners.push({ guest: g, isReserve });
                }

                const isSelected = selectedTableId === t.id;
                const isHighlighted = highlightTableId === t.id;
                const isDragOver = dragState?.overTableId === t.id;
                const isMovingSource = Boolean(activeMovingGuest && movingState && movingState.fromTableId === t.id);
                const fitsActive = activeGuestForFit
                  ? !isMovingSource && tableFitsGuest(t, activeGuestForFit)
                  : false;
                const isGroupFilterActive = colorBy === "group" && activeGroupFilter != null && !activeGuestForFit && !editMode;
                const matchesGroupFilter = isGroupFilterActive
                  ? owners.some((o) => o.guest.category === activeGroupFilter)
                  : true;
                const dimmed = (Boolean(activeGuestForFit) && !fitsActive && !isDragOver) || (isGroupFilterActive && !matchesGroupFilter);
                let dominantGroupColor = null;
                if (colorBy === "group" && owners.length > 0) {
                  const counts = new Map();
                  for (const o of owners) {
                    if (!o.guest.category) continue;
                    counts.set(o.guest.category, (counts.get(o.guest.category) || 0) + 1);
                  }
                  let bestCat = null;
                  let bestCount = 0;
                  for (const [cat, c] of counts.entries()) {
                    if (c > bestCount) {
                      bestCat = cat;
                      bestCount = c;
                    }
                  }
                  if (bestCat) dominantGroupColor = categoryColorMap[bestCat] || null;
                }
                const outerRingStroke =
                  colorBy === "group" && owners.length > 0
                    ? isGroupFilterActive && matchesGroupFilter
                      ? categoryColorMap[activeGroupFilter] || dominantGroupColor || STATUS_STYLE[st].ring
                      : dominantGroupColor || STATUS_STYLE[st].ring
                    : STATUS_STYLE[st].ring;
                const outerRingWidth = isGroupFilterActive && matchesGroupFilter ? 2.6 : 1.7;
                const tNum = extractTableNumber(t.name);
                const hasIplanDrift = Boolean(
                  tNum != null &&
                    seatingParityView?.signatureMatches &&
                    seatingParityView?.tableAuditByNum?.get(tNum)?.exactMatch === false
                );

                const topFill =
                  finish === "wood"
                    ? shape === "round"
                      ? "url(#hm-woodRound)"
                      : "url(#hm-woodTop)"
                    : "url(#hm-linenTop)";
                const edgeStroke = finish === "wood" ? "#7f4f26" : "#e2d8c6";
                const numColor = finish === "wood" ? "#fffaf0" : "#334155";
                const occColor = finish === "wood" ? "rgba(255,250,240,0.88)" : STATUS_STYLE[st].text;
                const def = TABLE_SHAPES[shape] || TABLE_SHAPES.square;

                return (
                  <g
                    key={t.id}
                    data-table-id={t.id}
                    transform={`translate(${tx} ${ty})`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${t.name}, ${used} מתוך ${cap} מקומות`}
                    onClick={() => onTableClick(t)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onTableClick(t);
                      }
                    }}
                    onPointerEnter={(e) => {
                      if (e.pointerType !== "mouse" || editMode) return;
                      const names = (t.guestIds || [])
                        .map((gid) => {
                          const g = guestById[gid];
                          if (!g?.name) return null;
                          return reserveSet.has(gid) ? `${g.name} (רזרבה)` : g.name;
                        })
                        .filter(Boolean);
                      setHoverTip({
                        x: e.clientX,
                        y: e.clientY,
                        name: t.name,
                        subtitle: t.subtitle,
                        occ: reserveSeatsOnTable > 0 ? `${used}/${cap} (${reserveSeatsOnTable} רז')` : `${used}/${cap}`,
                        names,
                      });
                    }}
                    onPointerMove={(e) => {
                      if (e.pointerType !== "mouse" || !hoverTip) return;
                      setHoverTip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
                    }}
                    onPointerLeave={() => setHoverTip(null)}
                    style={{
                      cursor: editMode && effectiveCanEdit ? "move" : "pointer",
                      opacity: dimmed ? 0.28 : 1,
                      transition: "opacity 0.2s ease",
                    }}
                  >
                    <g transform={`rotate(${rot})`}>
                      {activeGuestForFit && fitsActive && !isDragOver &&
                        tableSvgShape(shape, 10, {
                          fill: "rgba(163,177,138,0.22)",
                          stroke: "#6f8055",
                          strokeWidth: 1.8,
                          strokeDasharray: "3 2.5",
                        })}
                      {isDragOver &&
                        tableSvgShape(shape, 10, {
                          fill: fitsActive ? "rgba(163,177,138,0.36)" : "rgba(244,63,94,0.24)",
                          stroke: fitsActive ? "#586843" : "#e11d48",
                          strokeWidth: 2.4,
                        })}
                      {(isSelected || isHighlighted) &&
                        tableSvgShape(shape, 9, {
                          fill: isHighlighted ? "rgba(125,211,252,0.22)" : "rgba(201,168,106,0.2)",
                          stroke: isHighlighted ? "#0284c7" : "#c9a86a",
                          strokeWidth: 2.4,
                        })}
                      {justAssignedTableId === t.id &&
                        tableSvgShape(shape, 12, {
                          fill: "rgba(16,185,129,0.22)",
                          stroke: "#059669",
                          strokeWidth: 2.8,
                        })}

                      <g filter="url(#hm-softShadow)">
                        {slots.map(([cx, cy, ca], idx) => {
                          const owner = owners[idx];
                          let fill = "#2a2c31";
                          let stroke = "rgba(255,255,255,0.22)";
                          let strokeDasharray;
                          let strokeWidth = 0.7;
                          if (owner) {
                            if (owner.isReserve) {
                              fill = "#fef3c7";
                              stroke = "#d97706";
                              strokeWidth = 1.1;
                              strokeDasharray = "1.8 1";
                            } else if (colorBy === "group") {
                              fill = categoryColorMap[owner.guest.category] || "#94a3b8";
                              stroke = "rgba(0,0,0,0.35)";
                            } else {
                              fill = st === "over" ? "#fb7185" : "#ecd8ae";
                              stroke = st === "over" ? "#9f1239" : "#a57f3f";
                            }
                          }
                          return (
                            <g key={idx} transform={`translate(${cx.toFixed(2)} ${cy.toFixed(2)}) rotate(${ca})`}>
                              <rect
                                x="-3.2"
                                y="-2.8"
                                width="6.4"
                                height="5.6"
                                rx="2"
                                fill={fill}
                                stroke={stroke}
                                strokeWidth={strokeWidth}
                                strokeDasharray={strokeDasharray}
                              />
                              {owner?.isReserve && <circle r="1.15" fill="#d97706" />}
                            </g>
                          );
                        })}
                      </g>

                      {tableSvgShape(shape, 0, {
                        fill: topFill,
                        stroke: edgeStroke,
                        strokeWidth: 0.9,
                        filter: "url(#hm-shadow)",
                      })}

                      {st !== "empty" &&
                        tableSvgShape(shape, 2.2, {
                          fill: "none",
                          stroke: outerRingStroke,
                          strokeWidth: outerRingWidth,
                        })}
                    </g>

                    <text
                      y={shape === "rect" ? -0.5 : -1.5}
                      textAnchor="middle"
                      fontFamily="Frank Ruhl Libre"
                      fontWeight="900"
                      fontSize={shape === "rect" ? 9.5 : 11}
                      fill={numColor}
                    >
                      {formatTableShortLabel(t)}
                    </text>
                    <text
                      y={shape === "rect" ? 7.5 : 8}
                      textAnchor="middle"
                      fontFamily="Heebo"
                      fontWeight="700"
                      fontSize="6.2"
                      fill={occColor}
                    >
                      {used}/{cap}
                    </text>

                    {/* Live iPlan parity warning dot */}
                    {hasIplanDrift && (
                      <g transform={`translate(${-(def.w / 2 + 2)} ${-(def.h / 2 + 2)})`}>
                        <circle r="5" fill="#e11d48" stroke="#fff" strokeWidth="1.2" />
                        <text y="2.2" textAnchor="middle" fontSize="6.5" fontWeight="900" fill="#fff">
                          !
                        </text>
                      </g>
                    )}

                    {/* Reserve guest indicator dot (opposite corner from drift dot) */}
                    {reserveSeatsOnTable > 0 && (
                      <g transform={`translate(${def.w / 2 + 2} ${-(def.h / 2 + 2)})`}>
                        <circle r="4.8" fill="#fef3c7" stroke="#d97706" strokeWidth="1.2" strokeDasharray="2 1" />
                        <text y="2.1" textAnchor="middle" fontSize="6" fontWeight="900" fill="#b45309">
                          ר
                        </text>
                      </g>
                    )}

                    {/* Optional subtitle pill under table */}
                    {showSubtitles && t.subtitle && (() => {
                      const label = String(t.subtitle).trim().slice(0, 18);
                      const halfH = (rot % 180 === 90 ? def.w : def.h) / 2;
                      const pillY = halfH + 17;
                      const pillW = Math.min(92, Math.max(30, label.length * 4.5 + 10));
                      return (
                        <g pointerEvents="none" transform={`translate(0 ${pillY})`}>
                          <rect
                            x={-pillW / 2}
                            y="-5.5"
                            width={pillW}
                            height="11"
                            rx="5.5"
                            fill="rgba(255,253,248,0.93)"
                            stroke="#d4b475"
                            strokeWidth="0.7"
                          />
                          <text
                            y="2.3"
                            textAnchor="middle"
                            fontFamily="Heebo"
                            fontSize="6.2"
                            fontWeight="700"
                            fill="#334155"
                          >
                            {label}
                          </text>
                        </g>
                      );
                    })()}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Empty-state 1-click seed CTA */}
          {placedTables.length === 0 && effectiveCanEdit && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-4 py-14 sm:p-4">
              <div className="pointer-events-auto w-full max-w-sm rounded-3xl border border-linen-300/90 bg-white/95 p-4 text-center shadow-xl backdrop-blur sm:p-5">
                <span className="mx-auto mb-2.5 grid h-11 w-11 place-items-center rounded-2xl bg-gold-50 text-gold-700 ring-1 ring-gold-200">
                  <LayoutGrid size={20} />
                </span>
                <h3 className="font-display text-base font-bold text-slate-800 sm:text-lg">
                  עדיין אין שולחנות ממוקמים במפה
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  לחצו כאן כדי לטעון את 36 השולחנות הקיימים ב־<bdi dir="ltr">iPlan</bdi> (5–40, כולל מיקומים, צורות וכיסאות, ללא תת־תיאור, ותוך שמירה מלאה על השיבוצים הקיימים).
                </p>
                <div className="mt-3.5 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setSeedOpen(true)}
                    className="btn-primary min-h-11 w-full justify-center text-xs"
                  >
                    <LayoutGrid size={16} />
                    <span>טען 36 שולחנות מהסקיצה של <bdi dir="ltr">iPlan</bdi></span>
                  </button>
                  {onAnalyzeSketch && (isAdmin || isOwner) && (
                    <button
                      type="button"
                      onClick={() => setAiModalOpen(true)}
                      className="btn-secondary min-h-11 w-full justify-center text-xs"
                    >
                      <Sparkles size={15} />
                      <span>זהה שולחנות מתמונת סקיצה (<bdi dir="ltr">AI</bdi>)</span>
                    </button>
                  )}
                  {unplacedTables.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditMode(true);
                        setEditSubTab("elements");
                        if (isMobileViewport) setSheetOpen(true);
                      }}
                      className="btn-secondary min-h-11 w-full justify-center text-xs"
                    >
                      פתח עריכת סקיצה למיקום ידני
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Search box overlay (normal embedded mode only; expanded mode puts search in the top header) */}
          {!expanded && (
            <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-nowrap items-center justify-between gap-2 p-2.5 sm:p-3">
              {searchOverlayBox("pointer-events-auto flex-1 sm:max-w-[260px]")}
              <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTilt((v) => !v)}
                  aria-label="מבט תלת־ממדי"
                  title="מבט תלת־ממדי"
                  className={`btn-icon h-10 w-10 bg-white/95 ${tilt ? "border-gold-500 bg-gold-50 text-gold-700" : ""}`}
                >
                  <Box size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  aria-label="הדפסת מפה ורשימות (PDF)"
                  title="הדפסת מפה ורשימות (PDF)"
                  className="btn-icon hidden h-10 w-10 bg-white/95 sm:inline-grid"
                >
                  <Printer size={16} />
                </button>
                <button
                  type="button"
                  data-testid="hall-map-fullscreen-btn"
                  onClick={enterFullscreenMode}
                  aria-label="מסך מלא"
                  title="מסך מלא — תצוגה מוגדלת על כל המסך"
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gold-400 bg-gold-50/95 px-2.5 text-xs font-bold text-gold-700 shadow-xs backdrop-blur transition hover:border-gold-500 hover:bg-gold-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 sm:px-3"
                >
                  <Maximize size={15} />
                  <span>מסך מלא</span>
                </button>
              </div>
            </div>
          )}

          {/* Active assign / map-move banner on map */}
          {activeMovingGuest && movingSourceTable ? (
            <div className={`absolute inset-x-2.5 z-20 mx-auto flex max-w-md items-center justify-between gap-2 rounded-2xl bg-sage-600 px-3 py-2 text-xs font-semibold text-white shadow-lg ring-1 ring-black/10 sm:inset-x-3 sm:px-3.5 ${expanded ? "top-3" : "top-[58px] sm:top-16"}`}>
              <span className="flex min-w-0 items-center gap-2 leading-snug">
                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-200" />
                <span>
                  מצב העברה: לחצו על שולחן ירוק להעברת{" "}
                  <strong className="font-bold">{activeMovingGuest.name}</strong> מ־{movingSourceTable.name}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setMovingState(null)}
                className="min-h-9 shrink-0 rounded-lg bg-white/20 px-3 py-1 font-bold text-white transition hover:bg-white/30"
              >
                ביטול
              </button>
            </div>
          ) : activeAssignGuest && (
            <div className={`absolute inset-x-2.5 z-20 mx-auto flex max-w-md items-center justify-between gap-2 rounded-2xl bg-sage-600 px-3 py-2 text-xs font-semibold text-white shadow-lg ring-1 ring-black/10 sm:inset-x-3 sm:px-3.5 ${expanded ? "top-3" : "top-[58px] sm:top-16"}`}>
              <span className="flex min-w-0 items-center gap-2 leading-snug">
                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-200" />
                <span>
                  מצב שיבוץ: לחצו על שולחן מודגש בירוק עבור{" "}
                  <strong className="font-bold">{activeAssignGuest.name}</strong> ({guestSeats(activeAssignGuest)})
                </span>
              </span>
              <button
                type="button"
                onClick={() => setAssignGuestId(null)}
                className="min-h-9 shrink-0 rounded-lg bg-white/20 px-3 py-1 font-bold text-white transition hover:bg-white/30"
              >
                ביטול
              </button>
            </div>
          )}

          {/* Mobile Hostess floating result card */}
          {hostessMode && hostessMatch && isMobileViewport && !sheetOpen && (
            <div
              data-testid="hostess-mobile-result-card"
              className={`absolute inset-x-2.5 z-25 rounded-2xl border-2 border-sage-500 bg-white/98 p-3 shadow-xl backdrop-blur ${expanded ? "bottom-[72px]" : "bottom-3"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-base font-black leading-tight text-slate-900">
                    {hostessMatch.guest.name}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded-full bg-linen-100 px-2 py-0.5 font-bold text-slate-700 tabular-nums">
                      {guestSeats(hostessMatch.guest)}{" "}
                      {guestSeats(hostessMatch.guest) === 1 ? "מקום" : "מקומות"}
                    </span>
                    {hostessMatch.isReserve && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800 ring-1 ring-amber-300">
                        רזרבה
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setHostessMatch(null)}
                  aria-label="סגירת כרטיס תוצאה"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X size={16} />
                </button>
              </div>
              {hostessMatch.table ? (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-sage-600 px-3 py-2 text-white">
                  <div className="min-w-0">
                    <p className="text-lg font-black leading-none">{hostessMatch.table.name}</p>
                    {hostessMatch.table.subtitle && (
                      <p className="mt-0.5 truncate text-[11px] font-semibold text-sage-100">
                        {hostessMatch.table.subtitle}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTableId(hostessMatch.table.id);
                      setSheetOpen(true);
                    }}
                    className="min-h-8 shrink-0 rounded-lg bg-white/20 px-2.5 text-[11px] font-bold text-white hover:bg-white/30"
                  >
                    יושבי השולחן
                  </button>
                </div>
              ) : (
                <div className="mt-2 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 ring-1 ring-amber-200">
                  {hostessMatch.guest.rsvp === "confirmed"
                    ? "טרם שובץ לשולחן"
                    : "טרם אישר הגעה"}
                </div>
              )}
            </div>
          )}

          {/* Zoom controls */}
          <div className={`absolute left-3 flex flex-col overflow-hidden rounded-xl bg-white/95 shadow-md ring-1 ring-slate-200 backdrop-blur ${mapControlsBottomClass}`}>
            <button
              type="button"
              onClick={() => zoomBy(0.8)}
              aria-label="הגדלה"
              title="הגדלה (+)"
              className={`grid place-items-center text-slate-700 hover:bg-linen-100 ${expanded && !isMobileViewport ? "h-11 w-11" : "h-10 w-10"}`}
            >
              <Plus size={expanded && !isMobileViewport ? 18 : 16} />
            </button>
            <button
              type="button"
              onClick={fitAll}
              aria-label="איפוס זום ל-100%"
              title="איפוס זום ל-100% (0)"
              className={`grid place-items-center border-t border-slate-100 text-[10px] font-bold tabular-nums text-slate-600 transition hover:bg-gold-50 hover:text-gold-700 ${
                expanded && !isMobileViewport ? "h-7 w-11 text-[11px]" : "h-6 w-10"
              }`}
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              onClick={() => zoomBy(1.25)}
              aria-label="הקטנה"
              title="הקטנה (-)"
              className={`grid place-items-center border-y border-slate-100 text-slate-700 hover:bg-linen-100 ${expanded && !isMobileViewport ? "h-11 w-11" : "h-10 w-10"}`}
            >
              <Minus size={expanded && !isMobileViewport ? 18 : 16} />
            </button>
            <button
              type="button"
              onClick={fitAll}
              aria-label="כל האולם"
              title="כל האולם (0)"
              className={`grid place-items-center text-slate-700 hover:bg-linen-100 ${expanded && !isMobileViewport ? "h-11 w-11" : "h-10 w-10"}`}
            >
              <Scan size={expanded && !isMobileViewport ? 18 : 16} />
            </button>
          </div>

          {/* Legend / Interactive category filter */}
          <div className={`absolute right-3 max-w-[calc(100%-5.5rem)] rounded-2xl bg-white/95 px-2.5 py-1.5 shadow-md ring-1 ring-slate-200 backdrop-blur ${mapControlsBottomClass} ${expanded ? "text-xs" : "text-[11px]"}`}>
            {colorBy === "occupancy" ? (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium text-slate-600">
                <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-slate-300" />ריק</span>
                <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-gold-400" />חלקי</span>
                <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-sage-400" />מלא</span>
                <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-rose-500" />חריגה</span>
                <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full border border-dashed border-amber-600 bg-amber-100" />רזרבה</span>
              </div>
            ) : seatedStatsByCategory.totalSeatedSeats === 0 ? (
              <p className="max-w-md leading-snug font-medium text-slate-600">
                צביעת קטגוריות מציגה את צבעי הכיסאות לפי קבוצת המוזמן — ברגע שישובצו מוזמנים יופיעו כאן הצבעים והסינון.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-700">
                <button
                  type="button"
                  onClick={() => setActiveGroupFilter(null)}
                  className={`min-h-8 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition sm:min-h-6 ${
                    activeGroupFilter == null
                      ? "bg-slate-800 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  הכל
                </button>
                {seatedStatsByCategory.list.map((item) => {
                  const isActive = activeGroupFilter === item.name;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() =>
                        setActiveGroupFilter((prev) => (prev === item.name ? null : item.name))
                      }
                      className={`inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition sm:min-h-6 ${
                        isActive
                          ? "bg-slate-900 text-white shadow-2xs ring-2 ring-gold-400"
                          : "bg-linen-50 text-slate-700 ring-1 ring-slate-200 hover:bg-linen-100"
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span>{item.name}</span>
                      {item.seats > 0 && (
                        <span className="tabular-nums opacity-75">({item.seats})</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
      </div>
  );

  return (
    <div className="space-y-3">
      {!expanded ? (
        <>
          {/* Normal mode top toolbar row above map */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {toolbarControls}
            {unplacedTables.length > 0 && !editMode && !hostessMode && (
              <button
                type="button"
                onClick={() => {
                  if (effectiveCanEdit) {
                    setEditMode(true);
                    setEditSubTab("elements");
                    if (isMobileViewport) setSheetOpen(true);
                  }
                }}
                className="inline-flex min-h-9 items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200"
              >
                <AlertTriangle size={13} />
                {unplacedTables.length} שולחנות עוד לא מוקמו
              </button>
            )}
          </div>

          {/* Main workspace: side panel (desktop) + SVG map */}
          <div className="lg:grid lg:grid-cols-[356px_minmax(0,1fr)] lg:gap-4">
            {!isMobileViewport && (
              <aside className="flex h-[620px] flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white/90 shadow-sm">
                {panelBody}
              </aside>
            )}
            {mapInnerContent}
          </div>
        </>
      ) : (
        <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-3xl border border-dashed border-gold-300 bg-linen-50/70 p-8 text-center">
          <p className="text-sm font-bold text-slate-700">מפת האולם פתוחה במסך מלא</p>
          <button
            type="button"
            onClick={exitFullscreenMode}
            className="btn-secondary min-h-10 gap-1.5 px-4 text-xs"
          >
            <Minimize size={14} /> יציאה ממסך מלא
          </button>
        </div>
      )}

      {/* Unified Fullscreen Studio Overlay (rendered via Portal outside <Card> backdrop-filter) */}
      {expanded &&
        createPortal(
          <div
            data-testid="hall-map-expanded-overlay"
            dir="rtl"
            role="region"
            aria-label="מפת האולם במסך מלא"
            className="fixed inset-0 z-[45] flex h-dvh w-full flex-col overflow-hidden overscroll-contain bg-[#f7f5f1] text-slate-800"
          >
            {isMobileViewport ? (
              <div className="shrink-0 border-b border-linen-300/90 bg-white/95 px-2.5 py-2 shadow-2xs backdrop-blur">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="hall-map-collapse-btn"
                    onClick={exitFullscreenMode}
                    aria-label="יציאה ממסך מלא"
                    className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border border-linen-300 bg-linen-100 px-2.5 text-xs font-bold text-slate-800 transition hover:border-gold-400 hover:bg-linen-200"
                  >
                    <Minimize size={15} />
                    <span>יציאה</span>
                  </button>
                  {searchOverlayBox("flex-1")}
                  <button
                    type="button"
                    aria-expanded={mobileToolsOpen}
                    aria-label="כלים ואפשרויות"
                    onClick={() => setMobileToolsOpen((v) => !v)}
                    className={`relative grid h-10 w-10 shrink-0 place-items-center rounded-xl border transition ${
                      mobileToolsOpen
                        ? "border-gold-500 bg-gold-50 text-gold-700"
                        : "border-linen-300 bg-white text-slate-700 hover:bg-linen-50"
                    }`}
                  >
                    <SlidersHorizontal size={17} />
                    {mobileToolsActive && (
                      <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-gold-500 ring-2 ring-white" />
                    )}
                  </button>
                </div>
                {mobileToolsOpen && (
                  <div className="mt-2 space-y-2 border-t border-linen-200 pt-2">
                    <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] font-bold">
                      <div className="rounded-xl bg-sage-50 px-2 py-1.5 text-sage-800 ring-1 ring-sage-200 tabular-nums">
                        שובצו {liveSummary.seated}/{liveSummary.confirmedSeats}
                      </div>
                      <div className={`rounded-xl px-2 py-1.5 ring-1 tabular-nums ${liveSummary.waiting > 0 ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-sage-50 text-sage-800 ring-sage-200"}`}>
                        ממתינים {liveSummary.waiting}
                      </div>
                      <div className="rounded-xl bg-linen-100 px-2 py-1.5 text-slate-700 ring-1 ring-linen-300 tabular-nums">
                        פנויים {liveSummary.free}
                      </div>
                    </div>
                    {toolbarControls}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTilt((v) => !v)}
                        aria-label="מבט תלת־ממדי"
                        className={`inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition ${
                          tilt ? "border-gold-500 bg-gold-50 text-gold-700" : "border-linen-300 bg-white text-slate-700"
                        }`}
                      >
                        <Box size={14} /> תלת־ממד
                      </button>
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-linen-300 bg-white px-3 text-xs font-semibold text-slate-700"
                      >
                        <Printer size={14} /> הדפסה / PDF
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-linen-300/90 bg-white/95 px-3.5 py-2.5 shadow-xs backdrop-blur">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <button
                    type="button"
                    data-testid="hall-map-collapse-btn"
                    onClick={exitFullscreenMode}
                    className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-linen-300 bg-linen-100 px-3 text-sm font-bold text-slate-800 shadow-2xs transition hover:border-gold-400 hover:bg-linen-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500"
                  >
                    <Minimize size={16} />
                    <span>יציאה ממסך מלא</span>
                    <kbd className="hidden rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-500 ring-1 ring-linen-300 xl:inline">
                      Esc
                    </kbd>
                  </button>
                  <button
                    type="button"
                    data-testid="hall-map-sidebar-toggle"
                    onClick={() => setSidebarOpen((v) => !v)}
                    aria-pressed={sidebarOpen}
                    className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-linen-300 bg-white px-3 text-xs font-bold text-slate-700 transition hover:border-gold-400 hover:bg-linen-50 sm:text-sm"
                  >
                    {sidebarOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
                    <span>{sidebarOpen ? "הסתר רשימה" : `הצג רשימה (${waitingGuests.length})`}</span>
                  </button>
                  {searchOverlayBox("min-w-[180px] flex-1 max-w-[280px]")}
                </div>

                {!sidebarOpen && (
                  <div className="hidden items-center gap-1.5 text-xs font-bold xl:flex">
                    <span className="rounded-full bg-sage-50 px-2.5 py-1 text-sage-800 ring-1 ring-sage-200 tabular-nums">
                      שובצו {liveSummary.seated}/{liveSummary.confirmedSeats}
                    </span>
                    <span className={`rounded-full px-2.5 py-1 ring-1 tabular-nums ${liveSummary.waiting > 0 ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-sage-50 text-sage-800 ring-sage-200"}`}>
                      ממתינים {liveSummary.waiting}
                    </span>
                    <span className="rounded-full bg-linen-100 px-2.5 py-1 text-slate-700 ring-1 ring-linen-300 tabular-nums">
                      פנויים {liveSummary.free}
                    </span>
                  </div>
                )}

                <div className="flex shrink-0 items-center gap-1.5">
                  {toolbarControls}
                  <button
                    type="button"
                    onClick={() => setTilt((v) => !v)}
                    aria-label="מבט תלת־ממדי"
                    title="מבט תלת־ממדי"
                    className={`btn-icon h-10 w-10 bg-white ${tilt ? "border-gold-500 bg-gold-50 text-gold-700" : ""}`}
                  >
                    <Box size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    aria-label="הדפסת מפה ורשימות (PDF)"
                    title="הדפסת מפה ורשימות (PDF)"
                    className="btn-icon h-10 w-10 bg-white"
                  >
                    <Printer size={16} />
                  </button>
                </div>
              </header>
            )}

            <div className={isMobileViewport ? "flex min-h-0 flex-1 flex-col" : "flex min-h-0 flex-1 gap-3 p-3"}>
              {!isMobileViewport && sidebarOpen && (
                <aside className="flex w-[clamp(390px,27vw,460px)] shrink-0 flex-col overflow-hidden rounded-3xl border border-linen-300/90 bg-white shadow-md">
                  <div className="grid shrink-0 grid-cols-3 gap-1.5 border-b border-linen-200 bg-linen-50/90 px-3 py-2 text-center text-xs font-bold">
                    <span className="rounded-lg bg-sage-50 px-2 py-1 text-sage-800 ring-1 ring-sage-200 tabular-nums">
                      שובצו {liveSummary.seated}/{liveSummary.confirmedSeats}
                    </span>
                    <span className={`rounded-lg px-2 py-1 ring-1 tabular-nums ${liveSummary.waiting > 0 ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-sage-50 text-sage-800 ring-sage-200"}`}>
                      ממתינים {liveSummary.waiting}
                    </span>
                    <span className="rounded-lg bg-white px-2 py-1 text-slate-700 ring-1 ring-linen-300 tabular-nums">
                      פנויים {liveSummary.free}
                    </span>
                  </div>
                  {panelBody}
                </aside>
              )}
              {mapInnerContent}
            </div>
          </div>,
          document.body
        )}

      {/* Mobile bottom sheet rendered via Portal outside <Card> backdrop-filter */}
      {isMobileViewport &&
        createPortal(
          <>
            {sheetOpen && (
              <div
                className={`fixed inset-0 bg-slate-900/35 backdrop-blur-[1px] ${expanded ? "z-[46]" : "z-40"}`}
                onClick={() => setSheetOpen(false)}
                aria-hidden="true"
              />
            )}
            <div
              data-testid="hall-map-mobile-sheet"
              dir="rtl"
              className={`fixed inset-x-0 flex flex-col overflow-hidden rounded-t-3xl border-t border-linen-300 bg-white shadow-[0_-12px_36px_-12px_rgba(15,23,42,0.3)] transition-all duration-300 ${expanded ? "z-[47]" : "z-40"}`}
              style={
                expanded
                  ? {
                      bottom: 0,
                      paddingBottom: "env(safe-area-inset-bottom)",
                      maxHeight: sheetOpen ? "76dvh" : "calc(60px + env(safe-area-inset-bottom))",
                    }
                  : {
                      bottom: "calc(3.75rem + env(safe-area-inset-bottom))",
                      maxHeight: sheetOpen ? "70vh" : "58px",
                    }
              }
            >
              <button
                type="button"
                onClick={() => setSheetOpen((v) => !v)}
                aria-expanded={sheetOpen}
                className={`flex w-full shrink-0 items-center justify-between gap-3 px-4 text-right ${expanded ? "min-h-[60px]" : "min-h-[58px]"}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-gold-50 text-gold-700 ring-1 ring-gold-200">
                    <Users size={16} />
                  </span>
                  <span className={`truncate font-bold text-slate-800 ${expanded ? "text-base" : "text-sm"}`}>{peekTitle}</span>
                </div>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-linen-100 text-slate-600">
                  {sheetOpen ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
                </span>
              </button>
              {sheetOpen && panelBody}
            </div>
          </>,
          document.body
        )}

      {/* Edge-aware desktop hover tooltip */}
      {hoverTip && !isMobileViewport &&
        createPortal(
          <div
            dir="rtl"
            className={`pointer-events-none fixed z-50 rounded-2xl border border-linen-300 bg-white/95 shadow-xl backdrop-blur ${
              expanded ? "w-64 p-3 text-xs" : "w-52 p-2.5 text-xs"
            }`}
            style={(() => {
              const tipW = expanded ? 256 : 208;
              const tipH = 148;
              const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
              const vh = typeof window !== "undefined" ? window.innerHeight : 800;
              const left = Math.max(12, Math.min(vw - tipW - 12, hoverTip.x + 14));
              const top = hoverTip.y + 14 + tipH > vh - 12 ? Math.max(12, hoverTip.y - tipH - 10) : Math.max(12, hoverTip.y + 14);
              return { left, top };
            })()}
          >
            <div className={`flex items-center justify-between gap-2 font-bold text-slate-800 ${expanded ? "text-sm" : ""}`}>
              <span className="truncate">{hoverTip.name}</span>
              <span className="shrink-0 text-[11px] text-slate-500 tabular-nums">{hoverTip.occ}</span>
            </div>
            {hoverTip.subtitle && <p className={`font-semibold text-gold-700 ${expanded ? "text-xs" : "text-[11px]"}`}>{hoverTip.subtitle}</p>}
            {hoverTip.names.length > 0 ? (
              <p className={`mt-1 line-clamp-4 leading-relaxed text-slate-600 ${expanded ? "text-xs" : "text-[11px]"}`}>
                {hoverTip.names.join(" · ")}
              </p>
            ) : (
              <p className={`mt-1 text-slate-400 ${expanded ? "text-xs" : "text-[11px]"}`}>שולחן ריק</p>
            )}
          </div>,
          document.body
        )}

      {/* Desktop drag ghost */}
      {draggingGuest && dragState &&
        createPortal(
          <div
            dir="rtl"
            className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-xl border border-gold-400 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 shadow-xl"
            style={{ left: dragState.x, top: dragState.y - 10 }}
          >
            {draggingGuest.name} ({guestSeats(draggingGuest)})
          </div>,
          document.body
        )}

      <HallMapSeedModal
        open={seedOpen}
        plan={seedPlan}
        onConfirm={confirmApplySeed}
        onClose={() => setSeedOpen(false)}
      />
      <SwapTableModal
        open={swapOpen}
        sourceTable={selectedTable}
        tables={tables}
        guests={guests}
        onConfirm={(srcId, dstId, opts) => swapTables?.(srcId, dstId, opts)}
        onClose={() => setSwapOpen(false)}
      />
      <HallSketchAiModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        existingTables={tables}
        guests={guests}
        onAnalyzeSketch={onAnalyzeSketch}
        onUploadBackground={isOwner ? onUploadBackground : null}
        onApply={async ({ plan, backgroundUrl, backgroundCrop, meta }) => {
          setTables(plan.nextTables);
          onUpdateHallLayout?.((prev) => ({
            ...prev,
            enabled: true,
            ...(backgroundUrl ? { backgroundUrl } : {}),
            ...(backgroundUrl && backgroundCrop ? { backgroundCrop } : {}),
            ...(plan.nextDecor?.length ? { decor: plan.nextDecor } : {}),
            meta: {
              seededFrom: meta?.model ? `ai:${meta.model}` : "ai-sketch",
              updatedAt: new Date().toISOString(),
            },
          }));
          notify?.(
            `הוחלו ${plan.summary.totalDraft} שולחנות מהסקיצה (${plan.summary.createdCount} חדשים, ${plan.summary.updatedCount} עודכנו) ✓`,
            { tone: "success" }
          );
        }}
      />
    </div>
  );
}
