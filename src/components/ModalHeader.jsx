import { X } from "lucide-react";

/** Shared modal header: gold icon badge, title, optional subtitle and close button. */
export default function ModalHeader({ icon: Icon, title, subtitle, titleId, onClose, tone = "gold" }) {
  const badge =
    tone === "danger"
      ? "bg-rose-50 text-rose-600 ring-rose-200/70"
      : "bg-gold-50 text-gold-600 ring-gold-200/70";
  return (
    <header className="mb-4 flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ring-1 ${badge}`}>
          <Icon size={20} />
        </span>
        <div className="min-w-0 pt-0.5">
          <h3 id={titleId} className="font-display text-lg font-bold leading-tight text-slate-800">
            {title}
          </h3>
          {subtitle && <div className="mt-1 whitespace-pre-line text-sm text-slate-500">{subtitle}</div>}
        </div>
      </div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="סגירה" title="סגירה" className="btn-icon shrink-0">
          <X size={18} />
        </button>
      )}
    </header>
  );
}

/** Shared modal footer: equal-width buttons on phones, grouped at the end on wider screens. */
export function ModalFooter({ children }) {
  return (
    <div className="mt-5 grid auto-cols-fr grid-flow-col gap-2 border-t border-slate-100 pt-4 sm:flex sm:justify-end">
      {children}
    </div>
  );
}

export const MODAL_PANEL =
  "animate-fade-in-up w-full rounded-3xl bg-white p-5 shadow-2xl ring-1 ring-slate-200 sm:p-6";
