import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  UserPlus,
  XCircle,
} from "lucide-react";
import ModalHeader, { MODAL_PANEL } from "./ModalHeader.jsx";
import { useAccessibleModal } from "../hooks/useAccessibleModal.js";
import {
  formatSeatingOpLabel,
  reconcileSeatingPush,
} from "../lib/iplanSeatingPush.js";

const SERIAL_DELAY_MS = 1400;
const IPLAN_SKETCH_URL = "https://app.iplan.co.il/he-IL/client/events/284821/sketch";

function sleep(ms, cancelRef) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (cancelRef?.current || Date.now() - start >= ms) {
        resolve();
        return;
      }
      setTimeout(tick, Math.min(150, ms - (Date.now() - start)));
    };
    tick();
  });
}

function sendSeatingRequest(action, payload = {}, timeoutMs = 45_000) {
  return new Promise((resolve) => {
    const targetOrigin = window.location.origin;
    const requestId = `wp-seat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;
    let sawInvalidatedContext = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      resolve(
        sawInvalidatedContext
          ? {
              ok: false,
              code: "CONTEXT_INVALIDATED",
              error: "התוסף רוענן ברקע — יש לרענן את העמוד (F5) ולנסות שוב.",
            }
          : {
              ok: false,
              code: "TIMEOUT",
              error: "תם הזמן להמתנה לתשובה מהתוסף — ודאו שלשונית iPlan פתוחה ומחוברת.",
            }
      );
    }, timeoutMs);

    function onMessage(event) {
      if (event.origin !== targetOrigin || event.source !== window) return;
      const data = event.data;
      if (
        !data ||
        data.type !== "WEDDING_PLANNER_IPLAN_SEATING_RESPONSE" ||
        data.requestId !== requestId
      ) {
        return;
      }
      if (
        !data.result?.ok &&
        /Extension context invalidated/i.test(String(data.result?.error || ""))
      ) {
        // Ignore error from an orphaned extension content script after reload; wait for the fresh one.
        sawInvalidatedContext = true;
        return;
      }
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(data.result || { ok: false, error: "לא התקבלה תשובה מהתוסף." });
    }

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        type: "WEDDING_PLANNER_IPLAN_SEATING_REQUEST",
        requestId,
        action,
        payload,
      },
      targetOrigin
    );
  });
}

let inFlightReadPromise = null;

function requestIplanSeatingState() {
  if (inFlightReadPromise) return inFlightReadPromise;
  inFlightReadPromise = sendSeatingRequest("READ_STATE", {}, 60_000).finally(() => {
    inFlightReadPromise = null;
  });
  return inFlightReadPromise;
}

function opKey(op) {
  return `${op.kind}:${op.invitationId}:${op.fromTableNum ?? ""}:${op.toTableNum ?? ""}`;
}

function OpBadge({ kind }) {
  if (kind === "assign") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
        <UserPlus size={12} /> שיבוץ
      </span>
    );
  }
  if (kind === "move") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-200">
        <ArrowLeftRight size={12} /> העברה
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
      <Trash2 size={12} /> הסרה
    </span>
  );
}

export function IplanSeatingPushModal(props) {
  if (!props.open) return null;
  return <IplanSeatingPushModalInner {...props} />;
}

function IplanSeatingPushModalInner({
  open,
  onClose,
  guests = [],
  tables = [],
  extensionAvailable = false,
  seatingPushCapable = false,
  onNotify = null,
}) {
  const dialogRef = useRef(null);
  const closeBtnRef = useRef(null);
  const cancelRef = useRef(false);

  const [iplanState, setIplanState] = useState(null);
  const [loadingState, setLoadingState] = useState(Boolean(extensionAvailable && seatingPushCapable));
  const [errorMsg, setErrorMsg] = useState("");
  const [includeRemovals, setIncludeRemovals] = useState(true);
  const [showOps, setShowOps] = useState(null);
  const [showSkipped, setShowSkipped] = useState(false);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, currentLabel: "", succeeded: 0, failed: 0 });
  const [completedKeys, setCompletedKeys] = useState(() => new Set());
  const [failedOps, setFailedOps] = useState([]);
  const [canaryResult, setCanaryResult] = useState(null);
  const [finalVerification, setFinalVerification] = useState(null);

  const requestClose = useCallback(() => {
    if (running) return;
    onClose?.();
  }, [running, onClose]);

  useAccessibleModal({
    open,
    containerRef: dialogRef,
    initialFocusRef: closeBtnRef,
    onRequestClose: requestClose,
  });

  const plan = useMemo(() => {
    if (!iplanState) return null;
    return reconcileSeatingPush({ guests, tables, iplanState, includeRemovals });
  }, [guests, tables, iplanState, includeRemovals]);

  const remainingOps = useMemo(() => {
    if (!plan) return [];
    return plan.operations.filter((op) => !completedKeys.has(opKey(op)));
  }, [plan, completedKeys]);

  const loadIplanState = useCallback(async () => {
    setLoadingState(true);
    setErrorMsg("");
    setFinalVerification(null);
    const res = await requestIplanSeatingState();
    setLoadingState(false);
    if (!res?.ok) {
      setErrorMsg(res?.error || "לא הצלחנו לקרוא את מצב ההושבה מ־iPlan.");
      return null;
    }
    setIplanState(res);
    setCompletedKeys(new Set());
    setFailedOps([]);
    setCanaryResult(null);
    return res;
  }, []);

  useEffect(() => {
    if (!extensionAvailable || !seatingPushCapable) return undefined;
    let active = true;
    cancelRef.current = false;
    requestIplanSeatingState().then((res) => {
      if (!active) return;
      setLoadingState(false);
      if (!res?.ok) {
        setErrorMsg(res?.error || "לא הצלחנו לקרוא את מצב ההושבה מ־iPlan.");
        return;
      }
      setIplanState(res);
    });
    return () => {
      active = false;
      cancelRef.current = true;
    };
  }, [extensionAvailable, seatingPushCapable]);

  const verifySingleOp = useCallback(async (op) => {
    const tableId = op.kind === "remove" ? op.fromTableId : op.toTableId;
    const tableNum = op.kind === "remove" ? op.fromTableNum : op.toTableNum;
    const verifyRes = await sendSeatingRequest("VERIFY_TABLE", { tableId }, 20_000);
    if (!verifyRes?.ok) {
      return { ok: false, message: verifyRes?.error || `לא הצלחנו לאמת את שולחן ${tableNum}` };
    }
    const found = (verifyRes.seatedGuests || []).some(
      (g) => String(g.invitationId) === String(op.invitationId)
    );
    const expected = op.kind !== "remove";
    if (found === expected) {
      return {
        ok: true,
        message: expected
          ? `אומת ב־table_popup: הרשומה מופיעה בשולחן ${tableNum}.`
          : `אומת ב־table_popup: הרשומה הוסרה משולחן ${tableNum}.`,
      };
    }
    return {
      ok: false,
      message: expected
        ? `אזהרה: הרשומה לא הופיעה עדיין בשולחן ${tableNum} לאחר האימות.`
        : `אזהרה: הרשומה עדיין הופיעה בשולחן ${tableNum} לאחר האימות.`,
    };
  }, []);

  const runCanary = useCallback(async () => {
    if (!remainingOps.length || running) return;
    const op = remainingOps[0];
    setRunning(true);
    setErrorMsg("");
    setFinalVerification(null);
    setProgress({ done: 0, total: 1, currentLabel: formatSeatingOpLabel(op), succeeded: 0, failed: 0 });

    const execRes = await sendSeatingRequest("EXECUTE_OP", { op }, 45_000);
    if (!execRes?.ok) {
      setRunning(false);
      setErrorMsg(execRes?.error || "בדיקת ה־Canary נכשלה.");
      setCanaryResult({ ok: false, verified: false, label: formatSeatingOpLabel(op), message: execRes?.error || "נכשל" });
      return;
    }

    const verify = await verifySingleOp(op);
    await sendSeatingRequest("REFRESH_STATS", {}, 15_000);

    setCompletedKeys((prev) => new Set([...prev, opKey(op)]));
    setProgress({ done: 1, total: 1, currentLabel: formatSeatingOpLabel(op), succeeded: 1, failed: 0 });
    setCanaryResult({
      ok: true,
      verified: verify.ok,
      usedFallback: Boolean(execRes.usedSeatingIdFallback),
      label: formatSeatingOpLabel(op),
      message: verify.message,
    });
    setRunning(false);

    if (remainingOps.length === 1) {
      const fresh = await sendSeatingRequest("READ_STATE", {}, 60_000);
      if (fresh?.ok) {
        setIplanState(fresh);
        const afterPlan = reconcileSeatingPush({ guests, tables, iplanState: fresh, includeRemovals });
        setFinalVerification({
          ok: afterPlan.stats.totalOperations === 0,
          remainingCount: afterPlan.stats.totalOperations,
        });
        setCompletedKeys(new Set());
      }
      onNotify?.("בדיקת ה־Canary הושלמה ואומתה מול iPlan", { tone: verify.ok ? "success" : "info" });
    }
  }, [remainingOps, running, verifySingleOp, guests, tables, includeRemovals, onNotify]);

  const runFullPush = useCallback(async () => {
    if (!remainingOps.length || running) return;
    cancelRef.current = false;
    setRunning(true);
    setErrorMsg("");
    setFinalVerification(null);

    const queue = [...remainingOps];
    let succeeded = 0;
    let failed = 0;
    const localFailures = [];
    setProgress({ done: 0, total: queue.length, currentLabel: "", succeeded: 0, failed: 0 });

    for (let i = 0; i < queue.length; i++) {
      if (cancelRef.current) break;
      const op = queue[i];
      const label = formatSeatingOpLabel(op);
      setProgress({ done: i, total: queue.length, currentLabel: label, succeeded, failed });

      const execRes = await sendSeatingRequest("EXECUTE_OP", { op }, 45_000);
      if (execRes?.ok) {
        succeeded++;
        setCompletedKeys((prev) => new Set([...prev, opKey(op)]));
      } else {
        failed++;
        localFailures.push({ op, label, error: execRes?.error || "נכשל" });
        setFailedOps([...localFailures]);
        if (execRes?.code === "SESSION_EXPIRED" || execRes?.code === "NO_IPLAN_TAB") {
          setErrorMsg(execRes.error);
          break;
        }
      }

      setProgress({ done: i + 1, total: queue.length, currentLabel: label, succeeded, failed });
      if (i + 1 < queue.length && !cancelRef.current) {
        await sleep(SERIAL_DELAY_MS, cancelRef);
      }
    }

    await sendSeatingRequest("REFRESH_STATS", {}, 15_000);
    const fresh = await sendSeatingRequest("READ_STATE", {}, 60_000);
    if (fresh?.ok) {
      setIplanState(fresh);
      const afterPlan = reconcileSeatingPush({ guests, tables, iplanState: fresh, includeRemovals });
      setFinalVerification({
        ok: failed === 0 && !cancelRef.current && afterPlan.stats.totalOperations === 0,
        stopped: cancelRef.current,
        succeeded,
        failed,
        remainingCount: afterPlan.stats.totalOperations,
      });
      setCompletedKeys(new Set());
    } else {
      setFinalVerification({
        ok: false,
        stopped: cancelRef.current,
        succeeded,
        failed,
        verifyError: fresh?.error || "לא הצלחנו להריץ אימות סופי.",
      });
    }

    setRunning(false);
    if (failed === 0 && !cancelRef.current) {
      onNotify?.(`דחיפת ההושבה ל־iPlan הושלמה (${succeeded} פעולות)`, { tone: "success" });
    }
  }, [remainingOps, running, guests, tables, includeRemovals, onNotify]);

  const canPush = extensionAvailable && seatingPushCapable;
  const hasCapacityOverflow = Boolean(plan && plan.capacityWarnings.length > 0);
  const canStartCanary = Boolean(plan && remainingOps.length > 0 && !hasCapacityOverflow && !running && !loadingState);
  const canaryVerified = Boolean(canaryResult?.ok && canaryResult?.verified);
  const canStartRemaining = Boolean(canStartCanary && canaryVerified && remainingOps.length > 0);
  const opsExpanded =
    showOps ?? (Boolean(plan) && plan.stats.totalOperations > 0 && plan.stats.totalOperations <= 10);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="iplan-seating-push-title"
        dir="rtl"
        className={`${MODAL_PANEL} flex max-h-[92dvh] w-full max-w-2xl flex-col rounded-b-none sm:rounded-b-3xl`}
      >
        <ModalHeader
          icon={Upload}
          title="דחיפת סידור הושבה ל־iPlan"
          subtitle="משווה את סידור ההושבה אצלנו מול iPlan ומעדכן רק את ההושבה ב־iPlan (ללא שינוי אצלנו וללא נגיעה באישורי הגעה)."
          titleId="iplan-seating-push-title"
          onClose={running ? undefined : requestClose}
        />

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-0.5 pb-1">
          {!canPush ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900">
              <div className="flex items-start gap-2.5">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
                <div className="space-y-2">
                  <p className="font-semibold">
                    {!extensionAvailable
                      ? "לא זוהה תוסף Chrome פעיל של iPlan בדפדפן הזה."
                      : "גרסת התוסף המותקנת ישנה (נדרשת גרסה 1.4.0 ומעלה לדחיפת הושבה)."}
                  </p>
                  <ol className="list-inside list-decimal space-y-1 text-xs leading-relaxed text-amber-800">
                    <li>פתחו את <code className="rounded bg-amber-100 px-1 py-0.5">chrome://extensions</code> ולחצו על כפתור הרענון בתוסף <strong>Wedding Planner — iPlan</strong>.</li>
                    <li>
                      פתחו והתחברו ללשונית{" "}
                      <a
                        href={IPLAN_SKETCH_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold underline"
                      >
                        מסך ההושבה של iPlan <ExternalLink size={12} />
                      </a>
                      .
                    </li>
                    <li>רעננו את עמוד המערכת שלנו ופתחו את החלונית מחדש.</li>
                  </ol>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 ring-1 ring-slate-200/80">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={15} className="shrink-0 text-emerald-600" />
                  <span>
                    הכתיבה יוצאת ישירות מלשונית iPlan פתוחה בדפדפן (ללא העברת עוגיות לשרת וללא דריסת RSVP).
                  </span>
                </div>
                <button
                  type="button"
                  onClick={loadIplanState}
                  disabled={loadingState || running}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-100 disabled:opacity-60"
                >
                  <RefreshCw size={13} className={loadingState ? "animate-spin" : ""} />
                  רענן מ־iPlan
                </button>
              </div>

              {loadingState && (
                <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-8 text-sm text-slate-600">
                  <Loader2 size={24} className="animate-spin text-gold-500" />
                  <p className="font-medium">קורא שולחנות, מזהים ושיבוצים נוכחיים מ־iPlan…</p>
                  <p className="text-xs text-slate-400">אין שום כתיבה בשלב הזה — בדיקה לקריאה בלבד.</p>
                </div>
              )}

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800">
                  <XCircle size={16} className="mt-0.5 shrink-0 text-rose-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {!loadingState && plan && (
                <>
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-600">
                      תצוגה מקדימה — מה יתעדכן ב־iPlan בלחיצה על הדחיפה:
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        { label: "ישובצו ב־iPlan", value: plan.stats.assignCount, tone: "bg-emerald-50/80 text-emerald-800 ring-emerald-200" },
                        { label: "יועברו שולחן", value: plan.stats.moveCount, tone: "bg-sky-50/80 text-sky-800 ring-sky-200" },
                        { label: "יוסרו משולחן", value: plan.stats.removeCount, tone: plan.stats.removeCount > 0 ? "bg-rose-50/80 text-rose-800 ring-rose-200" : "bg-slate-50 text-slate-600 ring-slate-200" },
                        { label: "כבר תואמים", value: plan.stats.unchangedCount, tone: "bg-linen-50 text-slate-700 ring-linen-300" },
                      ].map((tile) => (
                        <div key={tile.label} className={`rounded-2xl px-3 py-2.5 ring-1 ${tile.tone}`}>
                          <p className="text-2xl font-extrabold leading-none tabular-nums">{tile.value}</p>
                          <p className="mt-1 text-xs font-medium opacity-80">{tile.label}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-700">
                    <span>
                      <strong className="block text-slate-800">כלול הסרות משולחנות ב־iPlan (מומלץ — התאמה מלאה)</strong>
                      <span className="text-slate-500">
                        כשמסומן: אורח שהוצאת משולחן אצלנו יוסר מהשולחן גם ב־iPlan. לא משנה דבר אצלנו ולא נוגע באישורי ההגעה.
                        {!includeRemovals && plan.stats.keptInIplanCount > 0
                          ? ` (${plan.stats.keptInIplanCount} יושבים כרגע ב־iPlan ולא יוסרו)`
                          : ""}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={includeRemovals}
                      disabled={running}
                      onChange={(e) => {
                        setIncludeRemovals(e.target.checked);
                        setCanaryResult(null);
                      }}
                      className="h-4 w-4 shrink-0 rounded border-slate-300 text-gold-600 focus:ring-gold-400"
                    />
                  </label>

                  {hasCapacityOverflow && (
                    <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
                      <div className="flex items-start gap-2">
                        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-rose-600" />
                        <div className="space-y-1">
                          <p className="font-bold">הדחיפה חסומה: זוהתה חריגה מקיבולת השולחן ב־iPlan</p>
                          <ul className="space-y-0.5">
                            {plan.capacityWarnings.map((w) => (
                              <li key={w.tableNum}>
                                שולחן {w.tableNum}: צפי <strong>{w.projectedSeats}</strong> מתוך {w.seatsCount} מקומות (חריגה של {w.overflow}).
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}

                  {plan.stats.skippedCount > 0 && (
                    <div className="rounded-2xl border border-amber-200/80 bg-amber-50/60">
                      <button
                        type="button"
                        onClick={() => setShowSkipped((v) => !v)}
                        className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-amber-900"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <AlertTriangle size={14} className="text-amber-600" />
                          {plan.stats.skippedCount} רשומות דולגו או לא הותאמו (לא יידחפו אוטומטית)
                        </span>
                        {showSkipped ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </button>
                      {showSkipped && (
                        <ul className="max-h-40 space-y-1 overflow-y-auto border-t border-amber-200/60 px-3.5 py-2.5 text-xs text-amber-900">
                          {plan.skipped.map((s, idx) => (
                            <li key={`${s.guestId ?? s.invitationId ?? idx}-${idx}`} className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">
                                {s.guestName || s.iplanName}
                                {s.ourTableName ? ` (${s.ourTableName})` : ""}
                              </span>
                              <span className="text-[11px] text-amber-700">{s.reasonLabel}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {plan.stats.totalOperations > 0 && (
                    <div className="rounded-2xl border border-slate-200 bg-white">
                      <button
                        type="button"
                        onClick={() => setShowOps(!opsExpanded)}
                        className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-slate-700"
                      >
                        <span>פירוט פעולות לביצוע ({remainingOps.length} נותרו מתוך {plan.stats.totalOperations})</span>
                        {opsExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </button>
                      {opsExpanded && (
                        <ul className="max-h-52 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 px-3.5 py-1 text-xs">
                          {plan.operations.map((op) => {
                            const done = completedKeys.has(opKey(op));
                            return (
                              <li key={opKey(op)} className={`flex items-center justify-between gap-2 py-2 ${done ? "opacity-50 line-through" : ""}`}>
                                <span className="flex min-w-0 items-center gap-2">
                                  <OpBadge kind={op.kind} />
                                  <span className="truncate text-slate-700">{formatSeatingOpLabel(op)}</span>
                                </span>
                                <span className="shrink-0 tabular-nums text-[11px] text-slate-400">
                                  {op.iplanNeededSeats || op.seats} מק׳
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}

                  {canaryResult && (
                    <div
                      className={`rounded-2xl border px-3.5 py-3 text-xs ${
                        canaryResult.ok && canaryResult.verified
                          ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                          : "border-amber-200 bg-amber-50 text-amber-900"
                      }`}
                    >
                      <p className="font-bold">
                        {canaryResult.ok && canaryResult.verified ? "בדיקת Canary עברה ואומתה ✓" : "תוצאת Canary דורשת תשומת לב"}
                      </p>
                      <p className="mt-0.5">{canaryResult.label}</p>
                      <p className="mt-0.5 opacity-90">{canaryResult.message}</p>
                      {canaryResult.usedFallback && (
                        <p className="mt-1 text-[11px] opacity-80">השתמשנו במיחזור מזהה הושבה קיים (`table_seating_id`).</p>
                      )}
                    </div>
                  )}

                  {running && (
                    <div className="space-y-2 rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs text-sky-900">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Loader2 size={14} className="animate-spin text-sky-600" />
                          {progress.currentLabel || "מבצע דחיפה סדרתית…"}
                        </span>
                        <span className="tabular-nums font-bold">
                          {progress.done}/{progress.total}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-sky-100">
                        <div
                          className="h-full rounded-full bg-sky-600 transition-all duration-300"
                          style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {failedOps.length > 0 && (
                    <div className="rounded-2xl border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-800">
                      <p className="font-bold">שגיאות ({failedOps.length}):</p>
                      <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto">
                        {failedOps.map((f, idx) => (
                          <li key={idx}>• {f.label}: {f.error}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {finalVerification && (
                    <div
                      className={`flex items-start gap-2 rounded-2xl border px-3.5 py-3 text-xs ${
                        finalVerification.ok
                          ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                          : "border-amber-200 bg-amber-50 text-amber-900"
                      }`}
                    >
                      {finalVerification.ok ? (
                        <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                      )}
                      <div>
                        <p className="font-bold">
                          {finalVerification.ok
                            ? "אימות סופי הושלם: סידור ההושבה תואם ל־iPlan ✓"
                            : finalVerification.stopped
                            ? "הדחיפה נעצרה לבקשתך"
                            : "אימות סופי: עדיין נותרו פערים או שגיאות"}
                        </p>
                        <p className="mt-0.5">
                          {finalVerification.verifyError
                            ? finalVerification.verifyError
                            : `נותרו ${finalVerification.remainingCount ?? 0} פעולות ממתינות.`}
                        </p>
                      </div>
                    </div>
                  )}

                  {!finalVerification && plan.stats.totalOperations === 0 && (
                    !includeRemovals && plan.stats.keptInIplanCount > 0 ? (
                      <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs font-medium text-amber-900">
                        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                        <span>
                          {plan.stats.keptInIplanCount === 1
                            ? "יש רשומה אחת שמשובצת ב־iPlan ואינה משובצת אצלנו"
                            : `יש ${plan.stats.keptInIplanCount} רשומות שמשובצות ב־iPlan ואינן משובצות אצלנו`} — סמן למעלה &quot;כלול הסרות&quot; כדי להסיר {plan.stats.keptInIplanCount === 1 ? "אותה" : "אותן"} גם ב־iPlan.
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs font-medium text-emerald-800">
                        <CheckCircle2 size={16} className="shrink-0 text-emerald-600" />
                        אין שינויים לדחוף — ההושבה של הרשומות המותאמות כבר תואמת ל־iPlan!
                      </div>
                    )
                  )}
                </>
              )}
            </>
          )}
        </div>

        <footer className="mt-4 flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          {running ? (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
              }}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-rose-700 sm:w-auto"
            >
              <Square size={14} /> עצור
            </button>
          ) : (
            <>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={requestClose}
                className="btn-secondary min-h-11 w-full justify-center sm:w-auto"
              >
                סגירה
              </button>
              {canPush && plan && remainingOps.length > 0 && !canaryVerified && (
                <button
                  type="button"
                  onClick={runCanary}
                  disabled={!canStartCanary}
                  className="btn-primary min-h-11 w-full justify-center disabled:opacity-50 sm:w-auto"
                >
                  <FlaskConical size={16} />
                  {remainingOps.length === 1 ? "דחוף ואמת שינוי 1 ב־iPlan" : "בדיקה על שינוי 1 ואז אישור (Canary)"}
                </button>
              )}
              {canPush && plan && remainingOps.length > 0 && canaryVerified && (
                <button
                  type="button"
                  onClick={runFullPush}
                  disabled={!canStartRemaining}
                  className="btn-primary min-h-11 w-full justify-center disabled:opacity-50 sm:w-auto"
                >
                  <Play size={16} />
                  דחוף את כל השאר ({remainingOps.length})
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body
  );
}
