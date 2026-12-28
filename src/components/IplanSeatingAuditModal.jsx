import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import ModalHeader, { MODAL_PANEL } from "./ModalHeader.jsx";
import { useAccessibleModal } from "../hooks/useAccessibleModal.js";
import { DISCREPANCY_KIND_LABELS } from "../lib/iplanSeatingPush.js";

const KIND_STYLES = {
  missing_in_iplan: "bg-amber-50 text-amber-800 ring-amber-200",
  wrong_table: "bg-rose-50 text-rose-700 ring-rose-200",
  extra_in_iplan: "bg-orange-50 text-orange-800 ring-orange-200",
  seat_mismatch: "bg-sky-50 text-sky-800 ring-sky-200",
  unconfirmed_seated: "bg-amber-50 text-amber-900 ring-amber-300",
  duplicate_our_seating: "bg-rose-50 text-rose-800 ring-rose-300",
  duplicate_table_number: "bg-rose-50 text-rose-800 ring-rose-300",
  table_capacity_mismatch: "bg-orange-50 text-orange-900 ring-orange-300",
  table_total_mismatch: "bg-rose-50 text-rose-800 ring-rose-300",
  reserve_mismatch: "bg-amber-50 text-amber-800 ring-amber-300",
  unverifiable: "bg-purple-50 text-purple-800 ring-purple-200",
};

function formatAuditTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sourceLabel(source) {
  if (!source) return "";
  if (source === "schedule") return "בדיקה אוטומטית מהשרת";
  if (source === "extension-verify" || source === "extension-auto" || source === "extension-manual") {
    return "בדיקה ישירה דרך התוסף";
  }
  if (source === "verify" || source === "tab-open" || source === "poll") {
    return "אימות מול השרת";
  }
  return "לאחר סנכרון";
}

function itemMatchesTable(item, tableNum) {
  if (tableNum == null) return true;
  if (Number(item.ourTableNum) === Number(tableNum)) return true;
  if (Number(item.iplanTableNum) === Number(tableNum)) return true;
  if (Array.isArray(item.iplanTableNums) && item.iplanTableNums.some((n) => Number(n) === Number(tableNum))) {
    return true;
  }
  return false;
}

export function IplanSeatingAuditModal(props) {
  if (!props.open) return null;
  return <IplanSeatingAuditModalInner {...props} />;
}

function IplanSeatingAuditModalInner({
  open,
  onClose,
  audit = null,
  currentSeatingSignature = "",
  initialTableNum = null,
  verifying = false,
  syncing = false,
  onVerifyNow = null,
  onFixAndSync = null,
}) {
  const dialogRef = useRef(null);
  const closeBtnRef = useRef(null);
  const summary = audit?.summary || null;

  const [view, setView] = useState(() =>
    initialTableNum != null || (summary?.totalDiscrepancies || 0) > 0 ? "issues" : "tables"
  );
  const [tableFilter, setTableFilter] = useState(initialTableNum);

  useAccessibleModal({
    open,
    containerRef: dialogRef,
    initialFocusRef: closeBtnRef,
    onRequestClose: onClose,
  });

  const signatureMatches = Boolean(
    audit?.tablesSignature &&
      currentSeatingSignature &&
      audit.tablesSignature === currentSeatingSignature
  );

  const filteredDiscrepancies = useMemo(() => {
    const list = Array.isArray(audit?.discrepancies) ? audit.discrepancies : [];
    return list.filter((d) => itemMatchesTable(d, tableFilter));
  }, [audit, tableFilter]);

  const filteredTables = useMemo(() => {
    const list = Array.isArray(audit?.tableSummaries) ? audit.tableSummaries : [];
    return tableFilter == null
      ? list
      : list.filter((t) => Number(t.tableNum) === Number(tableFilter));
  }, [audit, tableFilter]);

  const fixableCount = Number(summary?.fixableCount) || 0;
  const totalIssues = Number(summary?.totalDiscrepancies) || 0;
  const busy = verifying || syncing;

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
        aria-labelledby="iplan-audit-title"
        dir="rtl"
        className={`${MODAL_PANEL} flex max-h-[92vh] max-w-2xl flex-col rounded-b-none sm:max-h-[88vh] sm:rounded-b-3xl`}
      >
        <ModalHeader
          icon={ClipboardCheck}
          title="דוח התאמת הושבה מול iPlan"
          titleId="iplan-audit-title"
          subtitle={
            audit?.checkedAt
              ? `נבדק לאחרונה: ${formatAuditTime(audit.checkedAt)}${sourceLabel(audit.source) ? ` · ${sourceLabel(audit.source)}` : ""}`
              : "טרם בוצע אימות מלא מול iPlan"
          }
          onClose={onClose}
        />

        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain pl-0.5">
          {/* Top Verdict Banner */}
          {!audit?.summary ? (
            <div className="flex items-start gap-2.5 rounded-2xl bg-slate-50 px-3.5 py-3 text-xs text-slate-700 ring-1 ring-slate-200">
              <Clock size={16} className="mt-0.5 shrink-0 text-slate-500" />
              <div className="leading-relaxed">
                <strong className="font-bold">עדיין אין דוח אימות שמור.</strong> לחצו על
                {" "}״אמת עכשיו״ כדי להשוות כל רשומה וכל שולחן בין שתי המערכות בזמן אמת (ללא כתיבה ל־iPlan).
              </div>
            </div>
          ) : !signatureMatches ? (
            <div className="flex items-start gap-2.5 rounded-2xl bg-amber-50 px-3.5 py-3 text-xs text-amber-900 ring-1 ring-amber-200">
              <Clock size={16} className="mt-0.5 shrink-0 text-amber-600" />
              <div className="leading-relaxed">
                <strong className="font-bold">היו שינויים אצלנו מאז האימות האחרון.</strong>{" "}
                כדי לוודא התאמה מלאה, לחצו על ״תקן וסנכרן ל־iPlan״ או ״אמת עכשיו״.
              </div>
            </div>
          ) : audit.exactMatch ? (
            <div className="flex items-start gap-2.5 rounded-2xl bg-emerald-50 px-3.5 py-3 text-xs text-emerald-900 ring-1 ring-emerald-200">
              <ShieldCheck size={17} className="mt-0.5 shrink-0 text-emerald-600" />
              <div className="leading-relaxed">
                <strong className="font-bold">תואם 100% מול iPlan ✓</strong>{" "}
                כל {summary.matchedRecords} הרשומות ו־{summary.matchedTables} השולחנות זהים לחלוטין (כולל מספרי כיסאות).
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2.5 rounded-2xl bg-rose-50 px-3.5 py-3 text-xs text-rose-900 ring-1 ring-rose-200">
              <ShieldAlert size={17} className="mt-0.5 shrink-0 text-rose-600" />
              <div className="leading-relaxed">
                <strong className="font-bold">
                  {totalIssues === 1 ? (
                    <>זוהה פער אחד מול <bdi dir="ltr">iPlan</bdi></>
                  ) : (
                    <>זוהו {totalIssues} פערים מול <bdi dir="ltr">iPlan</bdi></>
                  )}
                </strong>
                {fixableCount > 0 ? (
                  <>{"\u200F"} · {fixableCount} מהם ניתנים לתיקון אוטומטי מיידי בלחיצה על ״תקן וסנכרן ל־<bdi dir="ltr">iPlan</bdi>״.</>
                ) : (
                  <>{"\u200F"} · הפערים דורשים בדיקה ידנית (למשל הפרש כיסאות, הזמנה מפוצלת או רשומה ללא התאמה).</>
                )}
              </div>
            </div>
          )}

          {/* KPI Tiles */}
          {summary && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-2xl bg-emerald-50/70 px-3 py-2.5 ring-1 ring-emerald-200/80">
                <p className="text-xl font-extrabold leading-none text-emerald-800 tabular-nums">
                  {summary.matchedRecords}
                </p>
                <p className="mt-1 text-[11px] font-medium text-emerald-800/80">רשומות תואמות</p>
              </div>
              <div className="rounded-2xl bg-white px-3 py-2.5 ring-1 ring-slate-200">
                <p className="text-xl font-extrabold leading-none text-slate-800 tabular-nums">
                  {summary.matchedTables}/{summary.totalCheckedTables}
                </p>
                <p className="mt-1 text-[11px] font-medium text-slate-500">שולחנות תואמים</p>
              </div>
              <div className="rounded-2xl bg-linen-50 px-3 py-2.5 ring-1 ring-linen-300">
                <p className="text-xl font-extrabold leading-none text-slate-800 tabular-nums">
                  <span dir="ltr" className="inline-block">
                    {summary.ourSeatedSeats} / {summary.iplanSeatedSeats}
                  </span>
                </p>
                <p className="mt-1 text-[11px] font-medium text-slate-500">כיסאות (אצלנו / iPlan)</p>
              </div>
              <div
                className={`rounded-2xl px-3 py-2.5 ring-1 ${
                  totalIssues > 0
                    ? "bg-rose-50/80 ring-rose-200"
                    : "bg-sage-50/70 ring-sage-200"
                }`}
              >
                <p
                  className={`text-xl font-extrabold leading-none tabular-nums ${
                    totalIssues > 0 ? "text-rose-700" : "text-sage-800"
                  }`}
                >
                  {totalIssues}
                </p>
                <p
                  className={`mt-1 text-[11px] font-medium ${
                    totalIssues > 0 ? "text-rose-700/80" : "text-sage-800/80"
                  }`}
                >
                  פערים שזוהו
                </p>
              </div>
            </div>
          )}

          {/* Tabs + Optional Table Filter */}
          {summary && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-linen-100 p-1 ring-1 ring-linen-200">
                <button
                  type="button"
                  onClick={() => setView("issues")}
                  className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:min-h-8 ${
                    view === "issues"
                      ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  פערים בלבד ({filteredDiscrepancies.length})
                </button>
                <button
                  type="button"
                  onClick={() => setView("tables")}
                  className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:min-h-8 ${
                    view === "tables"
                      ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  כל השולחנות ({filteredTables.length})
                </button>
              </div>
              {tableFilter != null && (
                <button
                  type="button"
                  onClick={() => setTableFilter(null)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-gold-50 px-3 py-1 text-xs font-semibold text-gold-800 ring-1 ring-gold-200 transition hover:bg-gold-100 sm:min-h-8"
                >
                  <span>מסונן: שולחן {tableFilter}</span>
                  <X size={13} aria-hidden="true" />
                  <span>הצג הכל</span>
                </button>
              )}
            </div>
          )}

          {/* Tab Body */}
          {summary && view === "issues" && (
            <div className="space-y-2">
              {filteredDiscrepancies.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-emerald-200/80 bg-emerald-50/50 px-4 py-8 text-center">
                  <CheckCircle2 size={28} className="mb-2 text-emerald-600" />
                  <p className="text-sm font-bold text-emerald-900">
                    {tableFilter != null
                      ? `אין פערים בשולחן ${tableFilter} ✓`
                      : "לא נמצאו פערים בין המערכות ✓"}
                  </p>
                  <p className="mt-1 text-xs text-emerald-800/80">
                    כל הרשומות והכיסאות שנבדקו תואמים במדויק.
                  </p>
                </div>
              ) : (
                filteredDiscrepancies.map((item, idx) => {
                  const who =
                    item.guestName ||
                    item.iplanName ||
                    (item.invitationId
                      ? `הזמנה ${item.invitationId}`
                      : item.ourTableName ||
                        (item.ourTableNum != null
                          ? `שולחן ${item.ourTableNum}`
                          : item.iplanTableNum != null
                          ? `שולחן ${item.iplanTableNum}`
                          : "התראת שולחן"));
                  const badgeStyle = KIND_STYLES[item.kind] || "bg-slate-100 text-slate-700 ring-slate-200";
                  const label = item.kindLabel || DISCREPANCY_KIND_LABELS[item.kind] || item.kind;
                  const ourLocation =
                    item.ourTableNum != null
                      ? `שולחן ${item.ourTableNum}`
                      : item.ourTableName
                      ? item.ourTableName
                      : "לא משובץ";
                  const iplanLocation =
                    Array.isArray(item.iplanTableNums) && item.iplanTableNums.length > 1
                      ? `שולחנות ${item.iplanTableNums.join(", ")}`
                      : item.iplanTableNum != null
                      ? `שולחן ${item.iplanTableNum}`
                      : "לא משובץ";
                  return (
                    <div
                      key={`${item.kind}:${item.guestId ?? ""}:${item.invitationId ?? ""}:${idx}`}
                      className="rounded-2xl border border-slate-200/90 bg-white px-3.5 py-3 shadow-2xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 text-sm font-bold text-slate-800 break-words">
                          {who}
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${badgeStyle}`}
                        >
                          <AlertTriangle size={11} aria-hidden="true" />
                          {label}
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-1.5 text-xs text-slate-600 sm:grid-cols-2">
                        <div className="rounded-xl bg-slate-50 px-2.5 py-1.5">
                          <span className="font-semibold text-slate-500">אצלנו: </span>
                          <span className="font-semibold text-slate-800">{ourLocation}</span>
                          {item.ourSeats != null && (
                            <span className="text-slate-500"> · {item.ourSeats} כיסאות</span>
                          )}
                        </div>
                        <div className="rounded-xl bg-slate-50 px-2.5 py-1.5">
                          <span className="font-semibold text-slate-500">ב־iPlan: </span>
                          <span className="font-semibold text-slate-800">{iplanLocation}</span>
                          {item.iplanSeats != null && (
                            <span className="text-slate-500"> · {item.iplanSeats} כיסאות</span>
                          )}
                        </div>
                      </div>
                      {item.reasonLabel && (
                        <p className="mt-1.5 text-[11px] text-slate-500 leading-relaxed">
                          {item.reasonLabel}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
              {audit?.discrepanciesTruncated && (
                <p className="pt-1 text-center text-[11px] text-slate-500">
                  מוצגים 150 הפערים הראשונים — תקנו וסנכרנו כדי לראות את השאר.
                </p>
              )}
            </div>
          )}

          {summary && view === "tables" && (
            <div className="space-y-1.5">
              {filteredTables.length === 0 ? (
                <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
                  אין שולחנות להצגה.
                </p>
              ) : (
                filteredTables.map((t) => (
                  <div
                    key={t.tableNum}
                    className={`flex flex-col gap-2 rounded-2xl border px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between ${
                      t.exactMatch
                        ? "border-emerald-200/70 bg-emerald-50/30"
                        : "border-rose-200 bg-rose-50/40"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm font-bold text-slate-800">
                          {t.ourTableName || `שולחן ${t.tableNum}`}
                        </span>
                        {t.ourTableSubtitle && (
                          <span className="text-xs font-medium text-gold-700">
                            {t.ourTableSubtitle}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                        אצלנו: {t.ourRecords} רשומות ({t.ourSeats} כיסאות) · iPlan: {t.iplanRecords} רשומות ({t.iplanSeats} כיסאות)
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 sm:shrink-0 sm:justify-end">
                      {t.exactMatch ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/80 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                          <CheckCircle2 size={12} aria-hidden="true" />
                          תואם
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setTableFilter(t.tableNum);
                            setView("issues");
                          }}
                          className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rose-100 px-3 py-1 text-[11px] font-semibold text-rose-800 transition hover:bg-rose-200 sm:min-h-7"
                        >
                          <AlertTriangle size={12} aria-hidden="true" />
                          {t.issueCount === 1 ? "פער אחד" : `${t.issueCount} פערים`}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="grid grid-cols-1 gap-2 sm:flex sm:items-center">
            {onFixAndSync && (fixableCount > 0 || !signatureMatches || !audit?.summary) && (
              <button
                type="button"
                onClick={onFixAndSync}
                disabled={busy}
                className="btn-primary min-h-11 justify-center px-3.5 text-xs disabled:opacity-50 sm:order-last sm:min-h-9"
              >
                {syncing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                תקן וסנכרן ל־iPlan
              </button>
            )}
            {onVerifyNow && (
              <button
                type="button"
                onClick={onVerifyNow}
                disabled={busy}
                className="btn-secondary min-h-11 justify-center px-3.5 text-xs disabled:opacity-50 sm:min-h-9"
              >
                {verifying ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                אמת עכשיו
              </button>
            )}
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className="btn-secondary min-h-11 justify-center px-4 text-xs sm:min-h-9"
          >
            סגירה
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
