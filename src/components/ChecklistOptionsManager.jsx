import { useRef, useState } from "react";
import { ListChecks, Plus, Trash2 } from "lucide-react";
import { useAccessibleModal } from "../hooks/useAccessibleModal.js";
import ModalHeader, { ModalFooter, MODAL_PANEL } from "./ModalHeader.jsx";

function OptionRow({ option, kind, canDelete, onRename, onDelete }) {
  const [name, setName] = useState(option.label);
  // Renames save on blur/Enter; a rejected rename (empty or duplicate) reverts to the stored label.
  const commit = () => {
    const next = name.trim();
    if (next && next !== option.label) onRename(kind, option.key, next);
    setName(option.label);
  };
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-xl border border-linen-200 bg-linen-50/70 px-2.5 py-2">
      <input
        aria-label={`שם ${option.label}`}
        value={name}
        maxLength={60}
        onChange={(event) => setName(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            event.stopPropagation();
            setName(option.label);
          }
        }}
        className="min-h-11 min-w-0 flex-1 rounded-lg border border-transparent bg-white/80 px-3 text-base font-medium text-slate-700 outline-none transition hover:border-linen-300 focus:border-gold-400 focus:bg-white focus:ring-2 focus:ring-gold-100 sm:pointer-fine:text-sm"
      />
      <button type="button" aria-label={`מחיקת ${option.label}`} title={canDelete ? "מחיקת אפשרות" : "חייבת להישאר אפשרות אחת"} disabled={!canDelete} onClick={() => onDelete(kind, option.key)} className="btn-icon-danger"><Trash2 size={16} /></button>
    </li>
  );
}

export default function ChecklistOptionsManager({ categories, assignees, onAdd, onRename, onDelete, onClose }) {
  const [kind, setKind] = useState("category");
  const [draft, setDraft] = useState("");
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  useAccessibleModal({ open: true, containerRef: dialogRef, initialFocusRef: inputRef, onRequestClose: onClose });
  const options = kind === "category" ? categories.map((label) => ({ key: label, label })) : assignees;
  return (
    <div className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="checklist-options-title" onClick={(event) => event.stopPropagation()} className={`${MODAL_PANEL} flex max-h-[calc(100dvh-2rem)] max-w-lg flex-col`}>
        <ModalHeader
          icon={ListChecks}
          titleId="checklist-options-title"
          title="ניהול קטגוריות ושיוך"
          subtitle="שינוי שם נשמר כשיוצאים מהשדה ויחול על כל המשימות"
          onClose={onClose}
        />
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-2xl bg-linen-100 p-1">
          {[{ key: "category", label: "קטגוריה" }, { key: "assignee", label: "שיוך" }].map((tab) => (
            <button key={tab.key} type="button" aria-pressed={kind === tab.key} onClick={() => { setKind(tab.key); setDraft(""); }} className={`filter-chip ${kind === tab.key ? "filter-chip-active" : ""}`}>{tab.label}</button>
          ))}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); if (onAdd(kind, draft)) setDraft(""); }} className="mb-3 flex min-w-0 gap-2">
          <input ref={inputRef} aria-label={kind === "category" ? "קטגוריה חדשה" : "שיוך חדש"} placeholder={kind === "category" ? "קטגוריה חדשה" : "שיוך חדש"} value={draft} maxLength={60} onChange={(event) => setDraft(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-base outline-none focus:border-gold-400 focus:ring-2 focus:ring-gold-200 sm:pointer-fine:text-sm" />
          <button type="submit" disabled={!draft.trim()} className="btn-primary shrink-0"><Plus size={16} /> הוספה</button>
        </form>
        <ul className="-mx-1 min-h-0 space-y-1.5 overflow-y-auto overscroll-contain px-1">
          {options.map((option) => <OptionRow key={`${kind}:${option.key}:${option.label}`} option={option} kind={kind} canDelete={options.length > 1} onRename={onRename} onDelete={onDelete} />)}
        </ul>
        <ModalFooter>
          <button type="button" onClick={onClose} className="btn-secondary">סיום</button>
        </ModalFooter>
      </section>
    </div>
  );
}