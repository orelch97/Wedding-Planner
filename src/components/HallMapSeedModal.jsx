import { useRef } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, LayoutGrid } from "lucide-react";
import ModalHeader, { MODAL_PANEL } from "./ModalHeader.jsx";
import { useAccessibleModal } from "../hooks/useAccessibleModal.js";

export function HallMapSeedModal({ open, plan, onConfirm, onClose }) {
  const dialogRef = useRef(null);
  const confirmBtnRef = useRef(null);

  useAccessibleModal({
    open,
    containerRef: dialogRef,
    initialFocusRef: confirmBtnRef,
    onRequestClose: onClose,
  });

  if (!open || !plan) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="hall-seed-title"
        dir="rtl"
        className={`${MODAL_PANEL} max-w-lg rounded-b-none sm:rounded-b-3xl`}
      >
        <ModalHeader
          icon={LayoutGrid}
          title="טעינת פריסת אולם מ־iPlan"
          titleId="hall-seed-title"
          subtitle="מיפוי בטוח של 36 השולחנות (5–40) כולל שמירה מלאה על כל השיבוצים הקיימים."
          onClose={onClose}
        />

        <div className="space-y-3 text-sm text-slate-700">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-emerald-50/80 px-3 py-2.5 text-center ring-1 ring-emerald-200/80">
              <p className="text-xl font-extrabold leading-none text-emerald-800 tabular-nums">
                {plan.updatedCount}
              </p>
              <p className="mt-1 text-[11px] font-medium text-emerald-800/80">שולחנות יעודכנו</p>
            </div>
            <div className="rounded-2xl bg-sky-50/80 px-3 py-2.5 text-center ring-1 ring-sky-200/80">
              <p className="text-xl font-extrabold leading-none text-sky-800 tabular-nums">
                {plan.createdCount}
              </p>
              <p className="mt-1 text-[11px] font-medium text-sky-800/80">שולחנות ייווצרו</p>
            </div>
            <div className="rounded-2xl bg-linen-50 px-3 py-2.5 text-center ring-1 ring-linen-300">
              <p className="text-xl font-extrabold leading-none text-slate-800 tabular-nums">
                {plan.preservedGuestsCount}
              </p>
              <p className="mt-1 text-[11px] font-medium text-slate-600">שיבוצים יישמרו</p>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-2xl bg-sage-50/80 px-3.5 py-2.5 text-xs text-sage-800 ring-1 ring-sage-200">
            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-sage-600" />
            <p className="leading-relaxed">
              ההתאמה מתבצעת לפי מספר השולחן (למשל ״5״ או ״שולחן 5״). השמות, תתי־התיאור והמוזמנים
              הקיימים בכל שולחן נשמרים במלואם ללא שינוי.
            </p>
          </div>

          {Array.isArray(plan.warnings) && plan.warnings.length > 0 && (
            <div className="space-y-1 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 ring-1 ring-amber-200">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle size={14} className="shrink-0 text-amber-600" />
                <span>שימו לב:</span>
              </div>
              <ul className="list-disc space-y-1 pr-4">
                {plan.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-end">
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={onConfirm}
            className="btn-primary min-h-11 justify-center px-4 text-sm sm:min-h-10"
          >
            החל פריסת אולם (36 שולחנות)
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary min-h-11 justify-center px-4 text-sm sm:min-h-10"
          >
            ביטול
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
