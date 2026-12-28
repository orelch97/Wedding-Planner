import { useMemo } from "react";
import { createPortal } from "react-dom";
import {
  HALL_WORLD,
  TABLE_SHAPES,
  compareTablesByOrder,
  computeBackgroundClipRect,
  getChairSlots,
  normalizeTableFinish,
  normalizeTableRotation,
  normalizeTableShape,
} from "../lib/hallLayout.js";
import { extractTableNumber } from "../lib/iplanSeatingPush.js";

function formatShortLabel(t) {
  const num = extractTableNumber(t?.name);
  if (num != null) return String(num);
  const raw = String(t?.name || "").trim();
  const stripped = raw.replace(/^שולחן\s+/u, "").trim();
  return (stripped || raw).slice(0, 8);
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

const STATUS_STROKE = {
  empty: "#94a3b8",
  partial: "#c9a86a",
  full: "#586843",
  over: "#e11d48",
};

const STATUS_TEXT = {
  empty: "#64748b",
  partial: "#8f7136",
  full: "#586843",
  over: "#be123c",
};

export function SeatingPrintPacket({
  tables = [],
  guests = [],
  hallLayout = null,
  tableCapacity,
  seatsUsed,
  guestSeats,
  weddingTitle = "",
}) {
  const guestById = useMemo(() => {
    const map = Object.create(null);
    for (const g of guests) map[g.id] = g;
    return map;
  }, [guests]);

  const sortedTables = useMemo(
    () => [...tables].sort(compareTablesByOrder),
    [tables]
  );

  const placedTables = useMemo(
    () => sortedTables.filter((t) => t.x != null && t.y != null),
    [sortedTables]
  );

  const stats = useMemo(() => {
    let totalSeated = 0;
    let totalReserve = 0;
    let totalCap = 0;
    for (const t of sortedTables) {
      const cap = tableCapacity(t);
      const used = seatsUsed(t);
      totalCap += cap;
      totalSeated += used;
      const rSet = new Set(Array.isArray(t.reserveGuestIds) ? t.reserveGuestIds : []);
      for (const gid of t.guestIds || []) {
        if (!rSet.has(gid)) continue;
        const g = guestById[gid];
        if (g) totalReserve += guestSeats(g);
      }
    }
    return { totalSeated, totalReserve, totalCap };
  }, [sortedTables, tableCapacity, seatsUsed, guestById, guestSeats]);

  const alphabeticalRows = useMemo(() => {
    const rows = [];
    for (const t of sortedTables) {
      const rSet = new Set(Array.isArray(t.reserveGuestIds) ? t.reserveGuestIds : []);
      for (const gid of t.guestIds || []) {
        const g = guestById[gid];
        if (!g) continue;
        rows.push({
          key: `${t.id}-${gid}`,
          guest: g,
          table: t,
          seats: guestSeats(g),
          isReserve: rSet.has(gid),
        });
      }
    }
    rows.sort((a, b) =>
      String(a.guest.name || "").localeCompare(String(b.guest.name || ""), "he")
    );
    return rows;
  }, [sortedTables, guestById, guestSeats]);

  const worldW = Number(hallLayout?.world?.width) || HALL_WORLD.width;
  const worldH = Number(hallLayout?.world?.height) || HALL_WORLD.height;
  const bgUrl = String(hallLayout?.backgroundUrl || "").trim();
  const bgOpacity =
    typeof hallLayout?.backgroundOpacity === "number"
      ? hallLayout.backgroundOpacity
      : 0.45;
  const bgCrop = hallLayout?.backgroundCrop;
  const bgClip = useMemo(
    () => (bgCrop ? computeBackgroundClipRect(worldW, worldH, bgCrop) : null),
    [worldW, worldH, bgCrop]
  );
  const decorList = Array.isArray(hallLayout?.decor) ? hallLayout.decor : [];
  const todayStr = new Date().toLocaleDateString("he-IL");

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="print-packet" dir="rtl" aria-hidden="true">
      {/* Page 1: Full Hall Map SVG */}
      {placedTables.length > 0 && (
        <section className="print-map-page print-break-after">
          <header className="mb-3 flex items-end justify-between border-b border-slate-300 pb-2">
            <div>
              <h1 className="text-xl font-black text-slate-900">
                {weddingTitle ? `סידורי הושבה · ${weddingTitle}` : "סידורי הושבה · מפת אולם"}
              </h1>
              <p className="mt-0.5 text-xs text-slate-600">
                {sortedTables.length} שולחנות · {stats.totalSeated} מקומות משובצים מתוך {stats.totalCap}
                {stats.totalReserve > 0 ? ` · מתוכם ${stats.totalReserve} רזרבה` : ""}
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500">תאריך הפקה: {todayStr}</span>
          </header>

          <div className="overflow-hidden rounded-xl border border-slate-300 bg-[#faf9f6] p-1">
            <svg
              viewBox={`0 0 ${worldW} ${worldH}`}
              className="mx-auto block h-auto max-h-[218mm] w-full"
              role="img"
              aria-label="מפת אולם להדפסה"
            >
              <defs>
                {bgClip && (
                  <clipPath id="pm-bgClip">
                    <rect
                      x={bgClip.x}
                      y={bgClip.y}
                      width={bgClip.width}
                      height={bgClip.height}
                    />
                  </clipPath>
                )}
              </defs>

              <rect x="0" y="0" width={worldW} height={worldH} fill="#f7f4ee" />

              {bgUrl && (
                <image
                  href={bgUrl}
                  x="0"
                  y="0"
                  width={worldW}
                  height={worldH}
                  preserveAspectRatio="xMidYMid meet"
                  opacity={Math.min(0.65, bgOpacity)}
                  clipPath={bgClip ? "url(#pm-bgClip)" : undefined}
                />
              )}

              {decorList.map((d) => {
                const w = Number(d.w) || 80;
                const h = Number(d.h) || 50;
                const rot = Number(d.rotation) || 0;
                return (
                  <g
                    key={d.id}
                    transform={`translate(${Number(d.x) || 0} ${Number(d.y) || 0}) rotate(${rot})`}
                  >
                    <rect
                      x={-w / 2}
                      y={-h / 2}
                      width={w}
                      height={h}
                      rx="6"
                      fill="#e7dfd1"
                      fillOpacity="0.65"
                      stroke="#b6a68c"
                      strokeWidth="1.2"
                    />
                    {d.label && (
                      <text
                        y="3.5"
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="700"
                        fill="#475569"
                      >
                        {d.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {placedTables.map((t) => {
                const shape = normalizeTableShape(t.shape, t.type);
                const finish = normalizeTableFinish(t.finish);
                const rot = normalizeTableRotation(t.rotation);
                const cap = tableCapacity(t);
                const used = seatsUsed(t);
                const st =
                  used === 0 ? "empty" : used > cap ? "over" : used === cap ? "full" : "partial";
                const slots = getChairSlots(shape, cap);
                const reserveSet = new Set(Array.isArray(t.reserveGuestIds) ? t.reserveGuestIds : []);
                let reserveSeats = 0;
                const owners = [];
                for (const gid of t.guestIds || []) {
                  const g = guestById[gid];
                  if (!g) continue;
                  const count = guestSeats(g);
                  const isRes = reserveSet.has(gid);
                  if (isRes) reserveSeats += count;
                  for (let i = 0; i < count; i++) owners.push({ isReserve: isRes });
                }
                const def = TABLE_SHAPES[shape] || TABLE_SHAPES.square;
                const topFill = finish === "wood" ? "#b07d4f" : "#ffffff";
                const numColor = finish === "wood" ? "#fffaf0" : "#0f172a";
                const occColor = finish === "wood" ? "#fff7ed" : STATUS_TEXT[st];
                const rawSub = String(t.subtitle || "").trim();
                const shortSub = rawSub.length > 16 ? `${rawSub.slice(0, 15)}…` : rawSub;
                const pillW = Math.max(36, Math.min(82, shortSub.length * 4.4 + 12));
                const pillY = def.h / 2 + 12;

                return (
                  <g key={t.id} transform={`translate(${Number(t.x)} ${Number(t.y)})`}>
                    <g transform={`rotate(${rot})`}>
                      {slots.map(([cx, cy, ca], idx) => {
                        const owner = owners[idx];
                        let fill = "#cbd5e1";
                        let stroke = "#64748b";
                        let strokeDasharray;
                        if (owner) {
                          if (owner.isReserve) {
                            fill = "#fef3c7";
                            stroke = "#d97706";
                            strokeDasharray = "1.8 1";
                          } else {
                            fill = st === "over" ? "#fecdd3" : "#ecd8ae";
                            stroke = st === "over" ? "#be123c" : "#8f7136";
                          }
                        }
                        return (
                          <g key={idx} transform={`translate(${cx.toFixed(2)} ${cy.toFixed(2)}) rotate(${ca})`}>
                            <rect
                              x="-3.1"
                              y="-2.7"
                              width="6.2"
                              height="5.4"
                              rx="1.8"
                              fill={fill}
                              stroke={stroke}
                              strokeWidth="0.9"
                              strokeDasharray={strokeDasharray}
                            />
                          </g>
                        );
                      })}
                      {tableSvgShape(shape, 0, {
                        fill: topFill,
                        stroke: finish === "wood" ? "#7f4f26" : "#94a3b8",
                        strokeWidth: 1,
                      })}
                      {st !== "empty" &&
                        tableSvgShape(shape, 2, {
                          fill: "none",
                          stroke: STATUS_STROKE[st],
                          strokeWidth: 1.6,
                        })}
                    </g>

                    <text
                      y={shape === "rect" ? -0.5 : -1.5}
                      textAnchor="middle"
                      fontFamily="Frank Ruhl Libre, Heebo, serif"
                      fontWeight="900"
                      fontSize={shape === "rect" ? 9.5 : 11}
                      fill={numColor}
                    >
                      {formatShortLabel(t)}
                    </text>
                    <text
                      y={shape === "rect" ? 7.5 : 8}
                      textAnchor="middle"
                      fontFamily="Heebo, sans-serif"
                      fontWeight="700"
                      fontSize="6.4"
                      fill={occColor}
                    >
                      {used}/{cap}
                    </text>

                    {reserveSeats > 0 && (
                      <g transform={`translate(${def.w / 2 + 2} ${-(def.h / 2 + 2)})`}>
                        <circle
                          r="4.8"
                          fill="#fef3c7"
                          stroke="#d97706"
                          strokeWidth="1.2"
                          strokeDasharray="2 1"
                        />
                        <text y="2.1" textAnchor="middle" fontSize="6" fontWeight="900" fill="#b45309">
                          ר
                        </text>
                      </g>
                    )}

                    {shortSub && (
                      <g transform={`translate(0 ${pillY})`} style={{ pointerEvents: "none" }}>
                        <rect
                          x={-pillW / 2}
                          y="-5.5"
                          width={pillW}
                          height="10.5"
                          rx="5"
                          fill="#ffffff"
                          stroke="#94a3b8"
                          strokeWidth="0.7"
                        />
                        <text
                          y="1.8"
                          textAnchor="middle"
                          fontSize="5.4"
                          fontWeight="700"
                          fill="#0f172a"
                        >
                          {shortSub}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          <footer className="mt-2.5 flex flex-wrap items-center justify-center gap-4 text-[11px] font-semibold text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-slate-300 ring-1 ring-slate-400" />
              ריק
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#ecd8ae] ring-1 ring-[#8f7136]" />
              חלקי
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#6f8055]" />
              מלא
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-rose-500" />
              חריגה
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full border border-dashed border-amber-600 bg-amber-100" />
              רזרבה (ר)
            </span>
          </footer>
        </section>
      )}

      {/* Section 2: Table-by-table seating list */}
      <section className="print-tables-section">
        <header className="mb-3 flex items-end justify-between border-b border-slate-300 pb-2">
          <div>
            <h2 className="text-lg font-black text-slate-900">
              רשימת הושבה לפי שולחנות
            </h2>
            <p className="text-xs text-slate-600">
              {sortedTables.length} שולחנות · {stats.totalSeated} מקומות משובצים מתוך {stats.totalCap}
              {stats.totalReserve > 0 ? ` · מתוכם ${stats.totalReserve} רזרבה` : ""}
            </p>
          </div>
          <span className="text-xs text-slate-500">{todayStr}</span>
        </header>

        <div className="grid grid-cols-2 gap-3">
          {sortedTables.map((t) => {
            const cap = tableCapacity(t);
            const used = seatsUsed(t);
            const rSet = new Set(Array.isArray(t.reserveGuestIds) ? t.reserveGuestIds : []);
            let reserveSeats = 0;
            const rows = (t.guestIds || [])
              .map((gid) => {
                const g = guestById[gid];
                if (!g) return null;
                const seats = guestSeats(g);
                const isRes = rSet.has(gid);
                if (isRes) reserveSeats += seats;
                return { gid, name: g.name, seats, isReserve: isRes };
              })
              .filter(Boolean);

            return (
              <div
                key={t.id}
                className="print-avoid-break rounded-xl border border-slate-300 bg-white p-2.5"
              >
                <div className="mb-1.5 flex items-start justify-between gap-2 border-b border-slate-200 pb-1">
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-slate-900">{t.name}</h3>
                    {t.subtitle && (
                      <p className="text-[11px] font-semibold text-[#8f7136]">{t.subtitle}</p>
                    )}
                  </div>
                  <div className="shrink-0 text-left">
                    <span className="text-xs font-extrabold tabular-nums text-slate-800">
                      {used}/{cap}
                    </span>
                    {reserveSeats > 0 && (
                      <p className="text-[10px] font-bold text-amber-800">
                        {reserveSeats} רזרבה
                      </p>
                    )}
                  </div>
                </div>

                {rows.length === 0 ? (
                  <p className="py-1 text-[11px] text-slate-400">שולחן ריק</p>
                ) : (
                  <ul className="space-y-0.5 text-[11px]">
                    {rows.map((r) => (
                      <li
                        key={r.gid}
                        className="flex items-center justify-between gap-2 border-b border-dotted border-slate-200 py-0.5 last:border-b-0"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 text-slate-800">
                          <span className="truncate font-medium">{r.name}</span>
                          {r.isReserve && (
                            <span className="shrink-0 rounded border border-amber-400 bg-amber-100 px-1 text-[9px] font-bold text-amber-900">
                              רזרבה
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 tabular-nums font-bold text-slate-700">
                          {r.seats}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 3: Alphabetical guest list for hostess */}
      <section className="print-alpha-section print-break-before">
        <header className="mb-3 flex items-end justify-between border-b border-slate-300 pb-2">
          <div>
            <h2 className="text-lg font-black text-slate-900">
              רשימת אורחים לפי א׳–ב׳ (עמדת קבלת פנים)
            </h2>
            <p className="text-xs text-slate-600">
              {alphabeticalRows.length} רשומות משובצות · {stats.totalSeated} מקומות
              {stats.totalReserve > 0 ? ` · מתוכם ${stats.totalReserve} רזרבה` : ""}
            </p>
          </div>
          <span className="text-xs text-slate-500">{todayStr}</span>
        </header>

        {alphabeticalRows.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">אין אורחים משובצים להצגה.</p>
        ) : (
          <div className="columns-2 gap-4">
            {alphabeticalRows.map((row) => (
              <div
                key={row.key}
                className="print-avoid-break mb-1 flex items-center justify-between gap-2 border-b border-slate-200 px-1 py-1 text-[11px]"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-slate-900">{row.guest.name}</span>
                  <span className="mr-1.5 text-[10px] text-slate-500">({row.seats})</span>
                  {row.isReserve && (
                    <span className="mr-1.5 inline-block rounded border border-amber-400 bg-amber-100 px-1 text-[9px] font-bold text-amber-900">
                      רזרבה
                    </span>
                  )}
                </div>
                <div className="shrink-0 text-left">
                  <span className="font-extrabold text-slate-900">{row.table.name}</span>
                  {row.table.subtitle && (
                    <span className="mr-1 text-[10px] text-slate-600">
                      · {row.table.subtitle}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>,
    document.body
  );
}
