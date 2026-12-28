import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Armchair, ArrowLeftRight, Crown, X } from "lucide-react";
import { compareTablesByOrder } from "../lib/hallLayout.js";

const POPOVER_WIDTH = 288;
const VIEWPORT_MARGIN = 12;
const FLIP_THRESHOLD = 260;

function computePopoverStyle(triggerEl) {
  if (!triggerEl) return { top: 0, left: VIEWPORT_MARGIN, width: POPOVER_WIDTH };
  const rect = triggerEl.getBoundingClientRect();
  const maxWidth = Math.min(POPOVER_WIDTH, Math.max(220, window.innerWidth - VIEWPORT_MARGIN * 2));
  // In RTL, align the popover's right edge with the trigger's right edge, clamped inside the viewport.
  const preferredLeft = rect.right - maxWidth;
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(preferredLeft, window.innerWidth - maxWidth - VIEWPORT_MARGIN)
  );
  const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
  const spaceAbove = rect.top - VIEWPORT_MARGIN;
  const openAbove = spaceBelow < FLIP_THRESHOLD && spaceAbove > spaceBelow;

  if (openAbove) {
    return {
      left,
      width: maxWidth,
      bottom: Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.top + 8),
      maxHeight: Math.min(288, Math.max(140, spaceAbove - 8)),
    };
  }
  return {
    left,
    width: maxWidth,
    top: Math.max(VIEWPORT_MARGIN, rect.bottom + 8),
    maxHeight: Math.min(288, Math.max(140, spaceBelow - 8)),
  };
}

export default function SeatingMoveMenu({
  guestName,
  requiredSeats,
  currentTableId,
  tables,
  tableCapacity,
  seatsUsed,
  onSelect,
}) {
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [popoverStyle, setPopoverStyle] = useState(null);

  const targets = useMemo(
    () =>
      tables
        .filter((other) => other.id !== currentTableId)
        .sort(compareTablesByOrder)
        .map((other) => {
          const room = tableCapacity(other.type) - seatsUsed(other);
          return {
            table: other,
            room,
            fits: room >= requiredSeats,
          };
        }),
    [tables, currentTableId, tableCapacity, seatsUsed, requiredSeats]
  );

  const close = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  const toggleOpen = () => {
    if (open) {
      close(false);
      return;
    }
    const mobile =
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 639px)").matches;
    setIsMobile(mobile);
    if (!mobile) {
      setPopoverStyle(computePopoverStyle(triggerRef.current));
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return undefined;

    const raf = requestAnimationFrame(() => {
      const firstEnabled = menuRef.current?.querySelector(
        '[role="menuitem"]:not([disabled])'
      );
      if (firstEnabled) firstEnabled.focus();
      else menuRef.current?.focus();
    });

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      }
    };

    const onPointerDown = (e) => {
      const target = e.target;
      if (
        menuRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      close(false);
    };

    const onViewportChange = (e) => {
      if (e?.type === "scroll" && menuRef.current?.contains(e.target)) {
        return;
      }
      const mobile = window.matchMedia("(max-width: 639px)").matches;
      setIsMobile(mobile);
      if (!mobile) {
        setPopoverStyle(computePopoverStyle(triggerRef.current));
      }
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, close]);

  const handleChoose = (tableId) => {
    close(false);
    onSelect(tableId);
  };

  const menuContent = (
    <div className="space-y-1">
      {targets.length === 0 ? (
        <p className="px-3 py-4 text-center text-xs text-slate-400">
          אין שולחנות נוספים להעברה
        </p>
      ) : (
        targets.map(({ table: other, room, fits }) => {
          const isKnights = other.type === "knight";
          const Icon = isKnights ? Crown : Armchair;
          return (
            <button
              key={other.id}
              type="button"
              role="menuitem"
              disabled={!fits}
              onClick={() => handleChoose(other.id)}
              className={`flex min-h-12 w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-right transition focus-visible:ring-2 focus-visible:ring-gold-400 focus-visible:outline-none sm:min-h-10 ${
                fits
                  ? "cursor-pointer text-slate-800 hover:bg-gold-50 active:bg-gold-100/70"
                  : "cursor-not-allowed opacity-55"
              }`}
            >
              <span className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                    isKnights
                      ? "bg-gold-50 text-gold-700 ring-1 ring-gold-200/80"
                      : "bg-slate-100 text-slate-500 ring-1 ring-slate-200/70"
                  }`}
                >
                  <Icon size={15} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-800">
                    {other.name}
                  </span>
                  {other.subtitle && (
                    <span className="block truncate text-xs text-gold-700">
                      {other.subtitle}
                    </span>
                  )}
                </span>
              </span>
              <span
                className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ring-1 ${
                  fits
                    ? "bg-sage-50 text-sage-700 ring-sage-200"
                    : "bg-rose-50 text-rose-700 ring-rose-200"
                }`}
              >
                {room > 0 ? `${room} פנויים` : "מלא"}
              </span>
            </button>
          );
        })
      )}
    </div>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-label={`העברת ${guestName} לשולחן אחר`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="העברה לשולחן אחר"
        className={`inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border bg-white px-2.5 py-1 text-xs font-semibold shadow-2xs transition focus-visible:ring-2 focus-visible:ring-gold-400 focus-visible:outline-none ${
          open
            ? "border-gold-400 bg-gold-50 text-slate-900"
            : "border-linen-300 text-slate-600 hover:border-gold-400 hover:bg-gold-50 hover:text-slate-900"
        }`}
      >
        <ArrowLeftRight size={13} aria-hidden="true" />
        <span>העבר</span>
      </button>

      {open &&
        createPortal(
          isMobile ? (
            <div
              className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px]"
              onClick={(e) => {
                if (e.target === e.currentTarget) close(true);
              }}
            >
              <div
                ref={menuRef}
                role="menu"
                tabIndex={-1}
                dir="rtl"
                aria-label={`בחירת שולחן יעד עבור ${guestName}`}
                className="flex max-h-[75vh] w-full flex-col rounded-t-3xl bg-white px-4 pt-3 pb-6 shadow-2xl focus:outline-none"
              >
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" aria-hidden="true" />
                <div className="mb-3 flex items-center justify-between gap-3 border-b border-linen-200 pb-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-bold text-slate-900">
                      העברת {guestName}
                    </h3>
                    <p className="text-xs text-slate-500">
                      בחרו שולחן יעד ({requiredSeats} {requiredSeats === 1 ? "מקום" : "מקומות"})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => close(true)}
                    aria-label="סגירת תפריט העברה"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-linen-300 bg-linen-50 text-slate-600 transition hover:bg-linen-100 focus-visible:ring-2 focus-visible:ring-gold-400 focus-visible:outline-none"
                  >
                    <X size={18} />
                  </button>
                </div>
                <div className="max-h-[60vh] overflow-y-auto overscroll-contain">
                  {menuContent}
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              role="menu"
              tabIndex={-1}
              dir="rtl"
              aria-label={`בחירת שולחן יעד עבור ${guestName}`}
              style={popoverStyle || undefined}
              className="fixed z-50 w-72 max-h-72 overflow-y-auto rounded-2xl border border-linen-300 bg-white p-1.5 shadow-xl focus:outline-none"
            >
              <div className="mb-1 flex items-center justify-between gap-2 border-b border-linen-200/80 px-2.5 pt-1.5 pb-2">
                <span className="truncate text-xs font-bold text-slate-700">
                  העברת {guestName}
                </span>
                <span className="shrink-0 text-[11px] text-slate-400">
                  {requiredSeats} {requiredSeats === 1 ? "מקום" : "מקומות"}
                </span>
              </div>
              {menuContent}
            </div>
          ),
          document.body
        )}
    </>
  );
}
