import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  HelpCircle,
  RefreshCw,
  Search,
  Split,
  Users,
  XCircle,
} from "lucide-react";
import ModalHeader, { MODAL_PANEL } from "./ModalHeader.jsx";
import { formatRsvpLabel } from "../lib/iplanSync.js";

const STATUS_META = {
  confirmed: {
    label: "אישרו הגעה",
    badge: "bg-sage-50 text-sage-600 ring-sage-200",
    icon: CheckCircle2,
    activeCard: "border-sage-500 bg-sage-50 ring-2 ring-sage-200",
  },
  maybe: {
    label: "מתלבטים",
    badge: "bg-sky-50 text-sky-700 ring-sky-200",
    icon: HelpCircle,
    activeCard: "border-sky-500 bg-sky-50 ring-2 ring-sky-200",
  },
  declined: {
    label: "לא מגיעים",
    badge: "bg-rose-50 text-rose-700 ring-rose-200",
    icon: XCircle,
    activeCard: "border-rose-500 bg-rose-50 ring-2 ring-rose-200",
  },
  pending: {
    label: "ממתינים",
    badge: "bg-amber-50 text-amber-800 ring-amber-200",
    icon: Clock,
    activeCard: "border-amber-500 bg-amber-50 ring-2 ring-amber-200",
  },
};

function StatusPill({ rsvp, attendingCount, seats }) {
  const meta = STATUS_META[rsvp] || STATUS_META.pending;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${meta.badge}`}
    >
      {formatRsvpLabel(rsvp, attendingCount, seats)}
    </span>
  );
}

export function IplanRsvpAuditModal(props) {
  if (!props.open || !props.audit) return null;
  return <IplanRsvpAuditModalBody {...props} />;
}

function IplanRsvpAuditModalBody({
  onClose,
  audit,
  onOpenSyncModal = null,
  onApplySeats = null,
  onFilterGuest = null,
}) {
  const [statusFilter, setStatusFilter] = useState("all");

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const {
    exactMatch,
    totalIssues = 0,
    ours,
    iplan,
    deltas,
    statusDiffs = [],
    onlyInOurs = [],
    onlyInIplan = [],
    ambiguous = [],
    seatMismatches = [],
    splitGuests = [],
    capturedAt,
    serverSync,
  } = audit;

  const whenStr = (() => {
    const t = Date.parse(capturedAt || "");
    if (!Number.isFinite(t)) return "";
    return new Date(t).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
  })();

  const pendingUpdateCount = statusDiffs.filter((u) => u.kind !== "manual_local_only").length;

  const filteredStatusDiffs =
    statusFilter === "all"
      ? statusDiffs
      : statusDiffs.filter((u) => u.fromRsvp === statusFilter || u.toRsvp === statusFilter);
  const filteredOnlyInOurs =
    statusFilter === "all" ? onlyInOurs : onlyInOurs.filter((g) => g.rsvp === statusFilter);
  const filteredOnlyInIplan =
    statusFilter === "all" ? onlyInIplan : onlyInIplan.filter((r) => r.rsvp === statusFilter);

  const tiles = [
    { key: "confirmed", our: ours.confirmedPeople, ip: iplan.confirmedPeople, delta: deltas.confirmed },
    { key: "maybe", our: ours.maybePeople, ip: iplan.maybePeople, delta: deltas.maybe },
    { key: "declined", our: ours.declinedPeople, ip: iplan.declinedPeople, delta: deltas.declined },
    { key: "pending", our: ours.pendingPeople, ip: iplan.pendingPeople, delta: deltas.pending },
  ];

  const hasVisibleInFilter =
    filteredStatusDiffs.length > 0 ||
    filteredOnlyInOurs.length > 0 ||
    filteredOnlyInIplan.length > 0 ||
    (statusFilter === "all" && (ambiguous.length > 0 || seatMismatches.length > 0));

  return createPortal(
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="דוח התאמת אישורי הגעה מול iPlan"
        data-testid="rsvp-audit-modal"
        className={`${MODAL_PANEL} flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl sm:max-h-[86dvh] sm:rounded-3xl`}
      >
        <ModalHeader
          icon={exactMatch ? CheckCircle2 : AlertTriangle}
          title="דוח התאמת אישורי הגעה"
          subtitle="השוואה מלאה בין המערכת שלנו לבין iPlan (אנשים, רשומות וסטטוסים)"
          onClose={onClose}
        />

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {/* Overall Status Banner */}
          <div
            className={`rounded-2xl border p-3.5 text-xs leading-relaxed ${
              exactMatch
                ? "border-sage-200 bg-sage-50 text-sage-600"
                : "border-amber-200 bg-amber-50/90 text-amber-950"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-sm font-bold">
                {exactMatch ? (
                  <>
                    <CheckCircle2 size={17} className="shrink-0 text-sage-600" />
                    אישורי ההגעה תואמים 100% מול <bdi dir="ltr">iPlan</bdi>
                  </>
                ) : (
                  <>
                    <AlertTriangle size={17} className="shrink-0 text-amber-600" />
                    {totalIssues > 0
                      ? `נמצאו ${totalIssues} פערים מול iPlan`
                      : "נמצא הפרש בספירת האנשים מול iPlan"}
                  </>
                )}
              </p>
              {whenStr && (
                <span className="text-[11px] font-medium text-slate-600">
                  נקרא מ־<bdi dir="ltr">iPlan</bdi>: <bdi dir="ltr">{whenStr}</bdi>
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-slate-700">
              סה״כ רשומות: אצלנו <strong className="tabular-nums">{ours.totalRecords}</strong> ({ours.totalSeats} כיסאות) · ב־<bdi dir="ltr">iPlan</bdi>{" "}
              <strong className="tabular-nums">{iplan.totalRecords}</strong> ({iplan.totalSeats} מוזמנים)
            </p>
            {serverSync && !serverSync.ok && (
              <p className="mt-2 rounded-xl bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
                {serverSync.error === "session_expired"
                  ? "החיבור האוטומטי של השרת ל־iPlan פג תוקף — פתחו את iPlan פעם אחת במחשב עם התוסף לחידוש."
                  : "הבדיקה האחרונה של השרת מול iPlan נכשלה — יבוצע ניסיון חוזר בעוד מספר דקות."}
              </p>
            )}
          </div>

          {/* 4 Status Comparison Tiles (click to filter!) */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-700">
                השוואת כמויות אנשים (לחצו על כרטיס לסינון):
              </p>
              {statusFilter !== "all" && (
                <button
                  type="button"
                  onClick={() => setStatusFilter("all")}
                  className="text-xs font-semibold text-gold-700 hover:underline"
                >
                  הצג הכל
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {tiles.map((t) => {
                const meta = STATUS_META[t.key];
                const Icon = meta.icon;
                const active = statusFilter === t.key;
                const isMatch = t.delta === 0;
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(active ? "all" : t.key)}
                    className={`flex min-h-24 flex-col justify-between rounded-2xl border p-3 text-right transition ${
                      active
                        ? meta.activeCard
                        : isMatch
                        ? "border-slate-200 bg-white hover:border-sage-300"
                        : "border-amber-300 bg-amber-50/40 hover:border-amber-400"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-slate-800">{meta.label}</span>
                      <Icon size={14} className="shrink-0 text-slate-500" />
                    </div>
                    <div className="mt-1.5 space-y-0.5 text-[11px] tabular-nums text-slate-600">
                      <p className="flex items-baseline justify-between gap-1">
                        <span>אצלנו</span>
                        <strong className="text-sm text-slate-900">{t.our}</strong>
                      </p>
                      <p className="flex items-baseline justify-between gap-1">
                        <bdi dir="ltr">iPlan</bdi>
                        <strong className="text-sm text-slate-900">{t.ip}</strong>
                      </p>
                    </div>
                    <span
                      className={`mt-2 inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                        isMatch
                          ? "bg-sage-100 text-sage-600"
                          : "bg-amber-100 text-amber-900 ring-1 ring-amber-300"
                      }`}
                    >
                      {t.delta === 0 ? "✓ תואם" : (
                        <>
                          <bdi dir="ltr">{t.delta > 0 ? `+${t.delta}` : t.delta}</bdi>&nbsp;אצלנו
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Pending / Manual Status Diffs */}
          {filteredStatusDiffs.length > 0 && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-800">
                  הפרשי סטטוס / כמות ({filteredStatusDiffs.length})
                </h4>
                {pendingUpdateCount > 0 && onOpenSyncModal && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose?.();
                      onOpenSyncModal();
                    }}
                    className="btn-primary min-h-9 px-3 text-xs"
                  >
                    <RefreshCw size={13} /> פתח עדכון מ־<bdi dir="ltr">iPlan</bdi> ({pendingUpdateCount})
                  </button>
                )}
              </div>
              <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
                {filteredStatusDiffs.map((u) => (
                  <li
                    key={u.guestId}
                    className="flex flex-col gap-2 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800">{u.guestName}</p>
                      <p className="text-[11px] text-slate-500">
                        {u.kind === "manual_local_only"
                          ? "עודכן ידנית אצלנו (ב־iPlan עדיין טרם השיבו)"
                          : u.kind === "reset_in_iplan"
                          ? "אופס ב־iPlan — ממתין לאישור עדכון"
                          : "ממתין לסנכרון / אישור עדכון"}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusPill rsvp={u.fromRsvp} attendingCount={u.fromAttendingCount} seats={u.seats} />
                      <ArrowLeft size={13} className="shrink-0 text-slate-400" />
                      <StatusPill rsvp={u.toRsvp} attendingCount={u.toAttendingCount} seats={u.seats} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Guests Only in Wedding Planner */}
          {filteredOnlyInOurs.length > 0 && (
            <section data-testid="rsvp-audit-only-ours" className="space-y-2">
              <h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Users size={14} className="text-amber-600" />
                קיימים רק במערכת שלנו ({filteredOnlyInOurs.length})
              </h4>
              <p className="text-[11px] text-slate-500">
                רשומות אלו לא נמצאו ב־<bdi dir="ltr">iPlan</bdi> ולכן משפיעות על סה״כ האנשים אצלנו לעומת <bdi dir="ltr">iPlan</bdi>.
              </p>
              <ul className="divide-y divide-slate-100 rounded-2xl border border-amber-200 bg-white">
                {filteredOnlyInOurs.map((g) => (
                  <li
                    key={g.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-slate-800">
                        {g.name}{" "}
                        <span className="font-normal text-slate-500">({g.seats} כיסאות)</span>
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <StatusPill rsvp={g.rsvp} attendingCount={g.attendingCount} seats={g.seats} />
                        {g.category && (
                          <span className="text-[11px] text-slate-500">· {g.category}</span>
                        )}
                      </div>
                    </div>
                    {onFilterGuest && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose?.();
                          onFilterGuest(g.name);
                        }}
                        className="btn-secondary min-h-9 shrink-0 px-2.5 text-[11px]"
                      >
                        <Search size={12} /> חפש ברשימה
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Rows Only in iPlan */}
          {filteredOnlyInIplan.length > 0 && (
            <section data-testid="rsvp-audit-only-iplan" className="space-y-2">
              <h4 className="text-xs font-bold text-slate-800">
                קיימים רק ב־<bdi dir="ltr">iPlan</bdi> ({filteredOnlyInIplan.length})
              </h4>
              <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
                {filteredOnlyInIplan.map((r, idx) => (
                  <li
                    key={`${r.name}-${r.phone}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-bold text-slate-800">
                        {r.name}{" "}
                        <span className="font-normal text-slate-500">({r.invited} מוזמנים)</span>
                      </p>
                      {r.phone && (
                        <p className="text-[11px] text-slate-500">
                          <bdi dir="ltr">{r.phone}</bdi>
                        </p>
                      )}
                    </div>
                    <StatusPill rsvp={r.rsvp} attendingCount={r.attendingCount} seats={r.invited} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Ambiguous / Duplicates */}
          {statusFilter === "all" && ambiguous.length > 0 && (
            <section className="space-y-2">
              <h4 className="text-xs font-bold text-amber-800">
                כפילויות שלא הותאמו ({ambiguous.length})
              </h4>
              <ul className="divide-y divide-amber-100 rounded-2xl border border-amber-200 bg-amber-50/40">
                {ambiguous.map((a, idx) => (
                  <li key={`${a.phoneKey}-${idx}`} className="px-3.5 py-2.5 text-xs">
                    <p className="font-bold text-slate-800">
                      <bdi dir="ltr">{a.phone}</bdi>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      אצלנו: {a.guests.map((g) => g.name).join(", ") || "—"} · ב־<bdi dir="ltr">iPlan</bdi>:{" "}
                      {a.iplanRows.map((r) => r.name).join(", ") || "—"}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Seat Mismatches */}
          {statusFilter === "all" && seatMismatches.length > 0 && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-amber-800">
                  הפרשי כמות מוזמנים ברשומה ({seatMismatches.length})
                </h4>
                {onApplySeats && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose?.();
                      onApplySeats(seatMismatches);
                    }}
                    className="btn-secondary min-h-9 px-3 text-[11px]"
                  >
                    עדכן כיסאות לפי <bdi dir="ltr">iPlan</bdi>
                  </button>
                )}
              </div>
              <ul className="divide-y divide-amber-100 rounded-2xl border border-amber-200 bg-white">
                {seatMismatches.map((m) => (
                  <li
                    key={m.guestId}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                  >
                    <span className="font-bold text-slate-800">{m.guestName}</span>
                    <span className="tabular-nums text-slate-600">
                      אצלנו <strong>{m.ourSeats}</strong> · ב־<bdi dir="ltr">iPlan</bdi>{" "}
                      <strong>{m.iplanInvited}</strong>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Empty filtered message */}
          {!hasVisibleInFilter && (
            <div className="rounded-2xl border border-sage-200 bg-sage-50/50 px-4 py-6 text-center text-xs font-semibold text-sage-600">
              {statusFilter === "all"
                ? "לא נמצאו פערים כלל — כל הסטטוסים והכמויות זהים לחלוטין ✓"
                : `אין פערים בסטטוס ״${STATUS_META[statusFilter]?.label || statusFilter}״ ✓`}
            </div>
          )}

          {/* Informative split invitations card */}
          {splitGuests.length > 0 && (
            <section
              data-testid="rsvp-audit-split-guests"
              className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-950"
            >
              <p className="flex items-center gap-1.5 font-bold text-sky-900">
                <Split size={14} className="shrink-0 text-sky-600" />
                הזמנות עם פיצול אישורים ({splitGuests.length}):
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-sky-800">
                המערכת משייכת כעת כל אדם לסטטוס המדויק שלו (מגיע / מתלבט / לא מגיע) כדי שהסיכומים יהיו תואמים ל־<bdi dir="ltr">iPlan</bdi>.
              </p>
              <ul className="mt-2 space-y-1 text-[11px]">
                {splitGuests.map((s, idx) => {
                  const parts = [];
                  if (s.breakdown.confirmed) parts.push(`${s.breakdown.confirmed} מגיע`);
                  if (s.breakdown.maybe) parts.push(`${s.breakdown.maybe} מתלבט`);
                  if (s.breakdown.declined) parts.push(`${s.breakdown.declined} לא מגיע`);
                  return (
                    <li
                      key={`${s.name}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-2.5 py-1.5 ring-1 ring-sky-200/80"
                    >
                      <span className="font-bold text-slate-800">{s.name}</span>
                      <span className="font-semibold text-sky-800">{parts.join(" · ")}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
