import { useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { useAccessibleModal } from "../hooks/useAccessibleModal.js";
import ModalHeader, { ModalFooter, MODAL_PANEL } from "./ModalHeader.jsx";

export default function ChecklistTemplateDialog({ tasks, onRestore, onClose }) {
  const [selected, setSelected] = useState(() => new Set(tasks.map((task) => task.title)));
  const dialogRef = useRef(null);
  const confirmRef = useRef(null);
  useAccessibleModal({ open: true, containerRef: dialogRef, initialFocusRef: confirmRef, onRequestClose: onClose });
  const toggle = (title) => setSelected((current) => {
    const next = new Set(current);
    if (!next.delete(title)) next.add(title);
    return next;
  });
  const count = selected.size;
  return (
    <div className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="checklist-template-title" onClick={(event) => event.stopPropagation()} className={`${MODAL_PANEL} flex max-h-[calc(100dvh-2rem)] max-w-md flex-col`}>
        <ModalHeader
          icon={Sparkles}
          titleId="checklist-template-title"
          title="החזרת משימות מהרשימה המומלצת"
          subtitle={`${tasks.length} משימות מומלצות לא מופיעות אצלכם. אפשר לבחור אילו להחזיר.`}
          onClose={onClose}
        />
        <div className="mb-2 flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-500">{count} מתוך {tasks.length} נבחרו</span>
          <button type="button" onClick={() => setSelected(count === tasks.length ? new Set() : new Set(tasks.map((task) => task.title)))} className="min-h-11 rounded-xl px-3 font-bold text-gold-700 transition hover:bg-gold-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400">
            {count === tasks.length ? "ניקוי הבחירה" : "בחירת הכול"}
          </button>
        </div>
        <ul className="-mx-1 min-h-0 space-y-1 overflow-y-auto overscroll-contain px-1">
          {tasks.map((task) => (
            <li key={task.title}>
              <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 transition hover:bg-linen-50">
                <input type="checkbox" checked={selected.has(task.title)} onChange={() => toggle(task.title)} className="h-5 w-5 shrink-0 cursor-pointer accent-gold-500" />
                <span className="min-w-0 flex-1 break-words text-sm text-slate-700">{task.title}</span>
                <span className="shrink-0 text-xs text-slate-400">{task.category}</span>
              </label>
            </li>
          ))}
        </ul>
        <ModalFooter>
          <button ref={confirmRef} type="button" disabled={!count} onClick={() => onRestore(tasks.filter((task) => selected.has(task.title)))} className="btn-primary">
            {count === 1 ? "החזרת משימה אחת" : `החזרת ${count} משימות`}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost">ביטול</button>
        </ModalFooter>
      </section>
    </div>
  );
}
