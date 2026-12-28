import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowLeftRight, CheckCircle2 } from "lucide-react";
import ModalHeader, { MODAL_PANEL } from "./ModalHeader.jsx";
import { useAccessibleModal } from "../hooks/useAccessibleModal.js";
import { compareTablesByOrder, planTableSwap } from "../lib/hallLayout.js";

export function SwapTableModal(props) {
  if (!props.open || !props.sourceTable) return null;
  return <SwapTableModalInner {...props} />;
}

function SwapTableModalInner({
  open,
  onClose,
  sourceTable,
  tables = [],
  guests = [],
  onConfirm,
}) {
  const dialogRef = useRef(null);
  const firstOptionRef = useRef(null);
  const [targetId, setTargetId] = useState(null);
  const [swapSubtitles, setSwapSubtitles] = useState(true);

  useAccessibleModal({
    open,
    containerRef: dialogRef,
    initialFocusRef: firstOptionRef,
    onRequestClose: onClose,
  });

  const candidates = useMemo(
    () =>
      tables
        .filter((t) => t && t.id !== sourceTable.id)
        .sort(compareTablesByOrder)
        .map((t) => ({
          table: t,
          preview: planTableSwap({
            tables,
            guests,
            sourceId: sourceTable.id,
            targetId: t.id,
            swapSubtitles,
          }),
        })),
    [tables, guests, sourceTable.id, swapSubtitles]
  );

  const selected = candidates.find((c) => c.table.id === targetId) || null;
  const sourcePreview = candidates[0]?.preview || null;

  return createPortal(
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="swap-table-title"
        className={`${MODAL_PANEL} flex max-h-[90dvh] w-full max-w-lg flex-col rounded-b-none sm:max-h-[85vh] sm:rounded-b-3xl`}
      >
        <ModalHeader
          icon={ArrowLeftRight}
          title={`החלפת תכולה עם ${sourceTable.name}`}
          titleId="swap-table-title"
          subtitle={
            sourcePreview
              ? `כרגע ב־${sourceTable.name}: ${sourcePreview.sourceSeats}/${sourcePreview.sourceCap} מקומות${sourceTable.subtitle ? ` · ${sourceTable.subtitle}` : ""}`
              : "בחרו שולחן יעד להחלפה מלאה של היושבים"
          }
          onClose={onClose}
        />

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain py-1">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-linen-300 bg-linen-50/70 px-3.5 py-2.5 text-xs text-slate-700">
            <span>
              <strong className="block font-bold text-slate-800">החלף גם את תת־התיאור של השולחנות</strong>
              <span className="text-slate-500">למשל ״משפחת כלה״ ↔ ״חברים מהצבא״ יעברו יחד עם האורחים.</span>
            </span>
            <input
              type="checkbox"
              checked={swapSubtitles}
              onChange={(e) => setSwapSubtitles(e.target.checked)}
              className="h-4 w-4 shrink-0 rounded border-slate-300 text-gold-600 focus:ring-gold-400"
            />
          </label>

          <p className="px-0.5 text-xs font-semibold text-slate-600">בחרו שולחן יעד להחלפה:</p>

          <ul className="space-y-1.5">
            {candidates.map(({ table, preview }, idx) => {
              const active = targetId === table.id;
              return (
                <li key={table.id}>
                  <button
                    ref={idx === 0 ? firstOptionRef : undefined}
                    type="button"
                    onClick={() => setTargetId(table.id)}
                    aria-pressed={active}
                    className={`flex min-h-12 w-full items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-right transition ${
                      active
                        ? "border-gold-500 bg-gold-50/90 ring-2 ring-gold-200"
                        : "border-slate-200 bg-white hover:border-gold-300 hover:bg-linen-50/60"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-slate-800">
                        {table.name}
                        {table.subtitle && (
                          <span className="mr-1.5 text-xs font-semibold text-gold-700">
                            · {table.subtitle}
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                        תפוסה נוכחית: {preview.targetSeats}/{preview.targetCap}
                      </p>
                    </div>
                    {preview.hasOverflow ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200">
                        <AlertTriangle size={12} /> חריגה
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                        <CheckCircle2 size={12} /> תקין
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>

          {selected?.preview.hasOverflow && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <div className="flex items-start gap-2">
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rose-600" />
                <div className="space-y-0.5">
                  <p className="font-bold">שימו לב — חריגת קיבולת אחרי ההחלפה:</p>
                  {selected.preview.warnings.map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="mt-3 flex shrink-0 items-center justify-end gap-2 border-t border-linen-200 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary min-h-11 px-4 text-xs sm:min-h-10"
          >
            ביטול
          </button>
          <button
            type="button"
            disabled={!selected}
            onClick={() => {
              if (!selected) return;
              onConfirm?.(sourceTable.id, selected.table.id, { swapSubtitles });
              onClose?.();
            }}
            className="btn-primary min-h-11 px-4 text-xs disabled:opacity-40 sm:min-h-10"
          >
            <ArrowLeftRight size={14} />
            החלף עכשיו
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
