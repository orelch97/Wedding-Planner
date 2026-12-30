import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Banknote,
  ChevronLeft,
  CreditCard,
  FileText,
  Gift,
  HelpCircle,
  Smartphone,
  Tag,
} from "lucide-react";
import ModalHeader, { MODAL_PANEL } from "./ModalHeader.jsx";
import { summarizeGifts } from "../lib/giftStatus.js";

const currencyFmt = new Intl.NumberFormat("he-IL", {
  style: "currency",
  currency: "ILS",
  maximumFractionDigits: 0,
});

const METHOD_STYLE = {
  "Credit Card": {
    icon: CreditCard,
    bar: "bg-sky-500",
    dot: "bg-sky-500",
    iconWrap: "bg-sky-50 text-sky-700 ring-sky-200",
    pill: "bg-sky-50 text-sky-800 ring-sky-200",
  },
  Cash: {
    icon: Banknote,
    bar: "bg-sage-500",
    dot: "bg-sage-500",
    iconWrap: "bg-sage-50 text-sage-600 ring-sage-200",
    pill: "bg-sage-50 text-sage-600 ring-sage-200",
  },
  Bit: {
    icon: Smartphone,
    bar: "bg-gold-500",
    dot: "bg-gold-500",
    iconWrap: "bg-gold-50 text-gold-700 ring-gold-200",
    pill: "bg-gold-50 text-gold-700 ring-gold-200",
  },
  Check: {
    icon: FileText,
    bar: "bg-amber-500",
    dot: "bg-amber-500",
    iconWrap: "bg-amber-50 text-amber-800 ring-amber-200",
    pill: "bg-amber-50 text-amber-800 ring-amber-200",
  },
  Other: {
    icon: Gift,
    bar: "bg-slate-400",
    dot: "bg-slate-400",
    iconWrap: "bg-slate-100 text-slate-600 ring-slate-200",
    pill: "bg-slate-100 text-slate-700 ring-slate-200",
  },
  "": {
    icon: HelpCircle,
    bar: "bg-linen-400",
    dot: "bg-linen-400",
    iconWrap: "bg-linen-100 text-slate-600 ring-linen-300",
    pill: "bg-linen-100 text-slate-600 ring-linen-300",
  },
};

export function GiftSummaryModal(props) {
  if (!props.open) return null;
  return <GiftSummaryModalBody {...props} />;
}

function GiftSummaryModalBody({
  onClose,
  guests = [],
  onFilterByMethod = null,
  onFilterByCategory = null,
}) {
  const [tab, setTab] = useState("method"); // "method" | "category"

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

  const summary = useMemo(() => summarizeGifts(guests), [guests]);
  const nonZeroMethods = summary.byMethod.filter((m) => m.amount > 0);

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
        aria-label="פירוט מתנות לפי אמצעי קבלה וקטגוריה"
        data-testid="gift-summary-modal"
        className={`${MODAL_PANEL} flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl sm:max-h-[85dvh] sm:rounded-3xl`}
      >
        <ModalHeader
          icon={Gift}
          title="פירוט מתנות"
          subtitle="חישוב אוטומטי לפי אמצעי קבלה ולפי קטגוריה"
          onClose={onClose}
        />

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {/* Hero KPI strip */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl border border-gold-200 bg-gradient-to-b from-gold-50 to-white p-2.5 text-center sm:p-3">
              <p className="text-[11px] font-medium text-slate-500">סה״כ מתנות</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-slate-900 sm:text-xl">
                {currencyFmt.format(summary.totalAmount)}
              </p>
            </div>
            <div className="rounded-2xl border border-sage-200 bg-gradient-to-b from-sage-50 to-white p-2.5 text-center sm:p-3">
              <p className="text-[11px] font-medium text-slate-500">רשומות שנתנו</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-slate-900 sm:text-xl">
                {summary.giverCount}
              </p>
            </div>
            <div className="rounded-2xl border border-linen-300 bg-gradient-to-b from-linen-50 to-white p-2.5 text-center sm:p-3">
              <p className="text-[11px] font-medium text-slate-500">ממוצע למתנה</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-slate-900 sm:text-xl">
                {currencyFmt.format(summary.avgPerGiver)}
              </p>
              {summary.totalPeople > 0 && (
                <p className="mt-0.5 text-[10px] font-medium tabular-nums text-slate-500">
                  {currencyFmt.format(summary.avgPerPerson)} לאדם
                </p>
              )}
            </div>
          </div>

          {summary.totalAmount === 0 ? (
            <div className="rounded-3xl border border-dashed border-linen-300 bg-linen-50/50 px-5 py-10 text-center">
              <Gift size={32} className="mx-auto mb-2 text-gold-500" />
              <p className="text-sm font-bold text-slate-800">עדיין לא הוזנו מתנות</p>
              <p className="mt-1 text-xs text-slate-500">
                ברגע שתזינו סכום ואמצעי קבלה למוזמנים, הפירוט המלא יחושב כאן אוטומטית.
              </p>
            </div>
          ) : (
            <>
              {/* Segmented Tab Switcher */}
              <div
                role="tablist"
                aria-label="חיתוך פירוט מתנות"
                className="grid grid-cols-2 rounded-2xl bg-linen-100 p-1 ring-1 ring-linen-200"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "method"}
                  onClick={() => setTab("method")}
                  className={`min-h-10 rounded-xl text-xs font-bold transition sm:min-h-9 ${
                    tab === "method"
                      ? "bg-white text-slate-900 shadow-xs ring-1 ring-linen-300"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  לפי אמצעי קבלה
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "category"}
                  onClick={() => setTab("category")}
                  className={`min-h-10 rounded-xl text-xs font-bold transition sm:min-h-9 ${
                    tab === "category"
                      ? "bg-white text-slate-900 shadow-xs ring-1 ring-linen-300"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  לפי קטגוריה ({summary.byCategory.length})
                </button>
              </div>

              {tab === "method" ? (
                <div className="space-y-3" data-testid="gift-summary-methods-tab">
                  {/* Proportional stacked bar */}
                  <div className="space-y-2 rounded-2xl border border-linen-200 bg-linen-50/60 p-3">
                    <div
                      className="flex h-3 w-full overflow-hidden rounded-full bg-linen-200"
                      aria-hidden="true"
                    >
                      {nonZeroMethods.map((m) => {
                        const style = METHOD_STYLE[m.key] || METHOD_STYLE[""];
                        const widthPct = (m.amount / summary.totalAmount) * 100;
                        return (
                          <span
                            key={m.key || "none"}
                            className={`h-full transition-all ${style.bar}`}
                            style={{ width: `${widthPct}%` }}
                            title={`${m.label}: ${currencyFmt.format(m.amount)} (${m.pct}%)`}
                          />
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-600">
                      {nonZeroMethods.map((m) => {
                        const style = METHOD_STYLE[m.key] || METHOD_STYLE[""];
                        return (
                          <span key={m.key || "none"} className="inline-flex items-center gap-1.5">
                            <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                            <span>{m.label}</span>
                            <span className="tabular-nums text-slate-400">{m.pct}%</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {/* Method breakdown list */}
                  <ul className="space-y-2">
                    {summary.byMethod.map((m) => {
                      const style = METHOD_STYLE[m.key] || METHOD_STYLE[""];
                      const Icon = style.icon;
                      const clickable = Boolean(onFilterByMethod) && m.count > 0;
                      const rowContent = (
                        <>
                          <div className="flex items-center justify-between gap-2.5">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 ${style.iconWrap}`}
                              >
                                <Icon size={18} />
                              </span>
                              <div className="min-w-0 text-right">
                                <p className="truncate text-sm font-bold text-slate-800">{m.label}</p>
                                <p className="text-[11px] text-slate-500">
                                  {m.count === 0
                                    ? "אין מתנות"
                                    : `${m.count} ${m.count === 1 ? "מתנה" : "מתנות"} · ${m.pct}%`}
                                </p>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="text-base font-extrabold tabular-nums text-slate-900">
                                {currencyFmt.format(m.amount)}
                              </span>
                              {clickable && (
                                <ChevronLeft size={16} className="text-slate-400" aria-hidden="true" />
                              )}
                            </div>
                          </div>
                          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-linen-100">
                            <div
                              className={`h-full rounded-full transition-all ${style.bar}`}
                              style={{
                                width: `${summary.totalAmount > 0 ? (m.amount / summary.totalAmount) * 100 : 0}%`,
                              }}
                            />
                          </div>
                        </>
                      );

                      return (
                        <li key={m.key || "none"}>
                          {clickable ? (
                            <button
                              type="button"
                              onClick={() => onFilterByMethod(m.key)}
                              title={`סנן את רשימת המוזמנים לפי ${m.label}`}
                              className="block min-h-14 w-full rounded-2xl border border-slate-200 bg-white p-3 transition hover:border-gold-400 hover:bg-gold-50/30 hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400"
                            >
                              {rowContent}
                            </button>
                          ) : (
                            <div className="rounded-2xl border border-slate-200/80 bg-white/75 p-3 opacity-75">
                              {rowContent}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {onFilterByMethod && (
                    <p className="text-center text-[11px] text-slate-400">
                      לחצו על אמצעי קבלה כדי לסנן את רשימת המוזמנים לפיו.
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5" data-testid="gift-summary-categories-tab">
                  {summary.byCategory.map((c) => {
                    const clickable = Boolean(onFilterByCategory) && Boolean(c.rawCategory);
                    const inner = (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 text-right">
                            <p className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                              <Tag size={13} className="shrink-0 text-gold-600" />
                              <span className="truncate">{c.category}</span>
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {c.count} {c.count === 1 ? "מתנה" : "מתנות"} · ממוצע{" "}
                              <span className="tabular-nums font-semibold text-slate-700">
                                {currencyFmt.format(c.avg)}
                              </span>
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <div className="text-left">
                              <p className="text-base font-extrabold tabular-nums text-slate-900">
                                {currencyFmt.format(c.amount)}
                              </p>
                              <p className="text-[10px] font-bold tabular-nums text-slate-400">
                                {c.pct}% מהסך
                              </p>
                            </div>
                            {clickable && (
                              <ChevronLeft size={16} className="text-slate-400" aria-hidden="true" />
                            )}
                          </div>
                        </div>

                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-linen-100">
                          <div
                            className="h-full rounded-full bg-gold-500 transition-all"
                            style={{
                              width: `${summary.totalAmount > 0 ? (c.amount / summary.totalAmount) * 100 : 0}%`,
                            }}
                          />
                        </div>

                        {/* Method pills inside this category */}
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {c.methods.map((cm) => {
                            const style = METHOD_STYLE[cm.key] || METHOD_STYLE[""];
                            return (
                              <span
                                key={cm.key || "none"}
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${style.pill}`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                                <span>{cm.label}</span>
                                <span className="tabular-nums">{currencyFmt.format(cm.amount)}</span>
                                <span className="tabular-nums opacity-70">({cm.count})</span>
                              </span>
                            );
                          })}
                        </div>
                      </>
                    );

                    return clickable ? (
                      <button
                        key={c.category}
                        type="button"
                        onClick={() => onFilterByCategory(c.rawCategory)}
                        title={`סנן את רשימת המוזמנים לפי קטגוריה "${c.category}" שנתנו מתנה`}
                        className="block w-full rounded-2xl border border-slate-200 bg-white p-3.5 text-right transition hover:border-gold-400 hover:bg-gold-50/30 hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400"
                      >
                        {inner}
                      </button>
                    ) : (
                      <div
                        key={c.category}
                        className="rounded-2xl border border-slate-200 bg-white p-3.5"
                      >
                        {inner}
                      </div>
                    );
                  })}
                  {onFilterByCategory && (
                    <p className="text-center text-[11px] text-slate-400">
                      לחצו על קטגוריה כדי לראות את כל הרשומות בה שנתנו מתנה.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
