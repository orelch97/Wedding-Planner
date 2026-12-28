import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  Image as ImageIcon,
  Loader2,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  HALL_WORLD,
  TABLE_FINISHES,
  TABLE_SHAPES,
  computeBackgroundClipRect,
  normalizeTableFinish,
  normalizeTableRotation,
  normalizeTableShape,
} from "../lib/hallLayout.js";
import {
  HALL_SKETCH_MODEL,
  analyzeDraftTables,
  planAiSketchApply,
} from "../lib/hallSketchAi.js";
import { prepareSketchImageFile } from "../lib/sketchImagePrep.js";

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

const FLAG_LABELS = {
  missing_label: "ללא מספר",
  duplicate: "מספר כפול",
  low_confidence: "ביטחון נמוך",
  chair_mismatch: "הפרש כיסאות",
  overlap: "חפיפה / קרוב מדי",
  invalid_box: "מיקום לא תקין",
};

function mapAiErrorMessage(err) {
  const raw = String(err?.message || "");
  if (raw === "unsupported_type") return "סוג קובץ לא נתמך — יש להעלות תמונה מסוג PNG, JPG או WEBP.";
  if (raw === "file_too_large") return "הקובץ גדול מדי (עד 10MB).";
  if (raw === "invalid_dimensions") return "התמונה קטנה מדי (נדרשים לפחות 100×100 פיקסלים).";
  if (raw === "decode_failed" || raw === "read_failed" || raw === "encode_failed") {
    return "לא ניתן לקרוא את קובץ התמונה. נסו להעלות תמונה אחרת.";
  }
  if (raw && /[\u0590-\u05FF]/.test(raw)) return raw;
  return "ניתוח הסקיצה נכשל. בדקו את החיבור ונסו שוב.";
}

export function HallSketchAiModal({
  open,
  onClose,
  existingTables = [],
  guests = [],
  onAnalyzeSketch,
  onUploadBackground = null,
  onApply,
}) {
  const fileInputRef = useRef(null);
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const addedSeqRef = useRef(1);

  const [step, setStep] = useState("upload"); // "upload" | "analyzing" | "review"
  const [prepared, setPrepared] = useState(null); // { file, imageBase64, mimeType, width, height, previewDataUrl }
  const [saveAsBg, setSaveAsBg] = useState(true);
  const [error, setError] = useState("");
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [draftTables, setDraftTables] = useState([]);
  const [draftDecor, setDraftDecor] = useState([]);
  const [suggestedCrop, setSuggestedCrop] = useState(null);
  const [aiNotes, setAiNotes] = useState([]);
  const [aiMeta, setAiMeta] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [removeMissing, setRemoveMissing] = useState(false);
  const [applying, setApplying] = useState(false);

  const resetState = () => {
    setStep("upload");
    setPrepared(null);
    setSaveAsBg(Boolean(onUploadBackground));
    setError("");
    setIsDraggingFile(false);
    setDraftTables([]);
    setDraftDecor([]);
    setSuggestedCrop(null);
    setAiNotes([]);
    setAiMeta(null);
    setSelectedId(null);
    setRemoveMissing(false);
    setApplying(false);
    dragRef.current = null;
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && step !== "analyzing" && !applying) {
        e.preventDefault();
        setStep("upload");
        setPrepared(null);
        setSaveAsBg(Boolean(onUploadBackground));
        setError("");
        setIsDraggingFile(false);
        setDraftTables([]);
        setDraftDecor([]);
        setSuggestedCrop(null);
        setAiNotes([]);
        setAiMeta(null);
        setSelectedId(null);
        setRemoveMissing(false);
        setApplying(false);
        dragRef.current = null;
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, step, applying, onUploadBackground, onClose]);

  const handleClose = () => {
    if (step === "analyzing" || applying) return;
    resetState();
    onClose?.();
  };

  const handleSelectFile = async (file) => {
    if (!file) return;
    setError("");
    try {
      const prep = await prepareSketchImageFile(file);
      setPrepared(prep);
    } catch (err) {
      setError(mapAiErrorMessage(err));
    }
  };

  const handleAnalyze = async () => {
    if (!prepared || !onAnalyzeSketch) return;
    setError("");
    setStep("analyzing");
    try {
      const res = await onAnalyzeSketch({
        imageBase64: prepared.imageBase64,
        mimeType: prepared.mimeType,
        width: prepared.width,
        height: prepared.height,
      });
      const draft = res?.draft;
      if (!draft || !Array.isArray(draft.tables)) {
        throw new Error("לא התקבלה תשובה תקינה משירות הזיהוי.");
      }
      setDraftTables(draft.tables);
      setDraftDecor(Array.isArray(draft.decor) ? draft.decor : []);
      setSuggestedCrop(draft.suggestedCrop || null);
      setAiNotes(Array.isArray(draft.notes) ? draft.notes : []);
      setAiMeta({
        model: res.model || HALL_SKETCH_MODEL,
        ms: res.ms || 0,
        width: res.width || prepared.width,
        height: res.height || prepared.height,
      });
      const firstFlagged = draft.needsReviewIds?.[0] || draft.tables[0]?.draftId || null;
      setSelectedId(firstFlagged);
      setStep("review");
    } catch (err) {
      setError(mapAiErrorMessage(err));
      setStep("upload");
    }
  };

  const previewClipRect = useMemo(
    () => computeBackgroundClipRect(suggestedCrop, HALL_WORLD),
    [suggestedCrop]
  );

  const analysis = useMemo(() => analyzeDraftTables(draftTables), [draftTables]);

  const applyPlan = useMemo(
    () =>
      step === "review"
        ? planAiSketchApply({
            draftTables,
            draftDecor,
            existingTables,
            guests,
            removeMissingTables: removeMissing,
          })
        : null,
    [step, draftTables, draftDecor, existingTables, guests, removeMissing]
  );

  const selectedTable = useMemo(
    () => draftTables.find((t) => t.draftId === selectedId) || null,
    [draftTables, selectedId]
  );

  const updateSelected = (patch) => {
    if (!selectedId) return;
    setDraftTables((prev) =>
      prev.map((t) => {
        if (t.draftId !== selectedId) return t;
        const next = { ...t, ...patch };
        if (patch.shape) {
          next.shape = normalizeTableShape(patch.shape, patch.shape === "knight" ? "knight" : "standard");
          if (next.seatsSource !== "text") {
            next.seats = next.shape === "knight" ? 24 : 12;
          }
          next.chairMismatch = next.chairsCounted != null && next.chairsCounted !== next.seats;
        }
        if (patch.label !== undefined && next.confidence === "low") {
          next.confidence = "high";
        }
        return next;
      })
    );
  };

  const handleNudge = (dx, dy) => {
    if (!selectedTable) return;
    updateSelected({
      x: clamp(Math.round(selectedTable.x + dx), 36, HALL_WORLD.width - 36),
      y: clamp(Math.round(selectedTable.y + dy), 36, HALL_WORLD.height - 36),
    });
  };

  const handleNextFlagged = () => {
    const ids = analysis.needsReviewIds;
    if (!ids.length) return;
    const idx = ids.indexOf(selectedId);
    const nextId = ids[(idx + 1) % ids.length];
    setSelectedId(nextId);
  };

  const handleAddMissingTable = () => {
    const existingNums = draftTables
      .map((t) => Number(String(t.label || "").match(/\d+/)?.[0]))
      .filter((n) => Number.isInteger(n) && n > 0);
    const nextNum = existingNums.length ? Math.max(...existingNums) + 1 : 1;
    const id = `manual-${addedSeqRef.current++}`;
    const newItem = {
      draftId: id,
      label: String(nextNum),
      shape: "square",
      finish: "linen",
      rotation: 0,
      seats: 12,
      seatsSource: "shape_default",
      chairsCounted: null,
      chairMismatch: false,
      confidence: "high",
      x: Math.round(HALL_WORLD.width / 2),
      y: Math.round(HALL_WORLD.height / 2),
      boxPx: null,
      invalidBox: false,
      flags: [],
    };
    setDraftTables((prev) => [...prev, newItem]);
    setSelectedId(id);
  };

  const handleDeleteSelected = () => {
    if (!selectedId) return;
    setDraftTables((prev) => {
      const next = prev.filter((t) => t.draftId !== selectedId);
      setSelectedId(next[0]?.draftId || null);
      return next;
    });
  };

  const toSvgPoint = (clientX, clientY) => {
    const svg = svgRef.current;
    if (!svg || !svg.getScreenCTM) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    return pt.matrixTransform(ctm.inverse());
  };

  const onTablePointerDown = (e, t) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.stopPropagation();
    const pt = toSvgPoint(e.clientX, e.clientY);
    setSelectedId(t.draftId);
    if (!pt) return;
    dragRef.current = {
      id: t.draftId,
      dx: t.x - pt.x,
      dy: t.y - pt.y,
    };
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore synthetic or already-released pointer */
    }
  };

  const onSvgPointerMove = (e) => {
    if (!dragRef.current) return;
    const pt = toSvgPoint(e.clientX, e.clientY);
    if (!pt) return;
    const nx = clamp(Math.round(pt.x + dragRef.current.dx), 36, HALL_WORLD.width - 36);
    const ny = clamp(Math.round(pt.y + dragRef.current.dy), 36, HALL_WORLD.height - 36);
    const id = dragRef.current.id;
    setDraftTables((prev) => prev.map((t) => (t.draftId === id ? { ...t, x: nx, y: ny } : t)));
  };

  const onSvgPointerUp = () => {
    dragRef.current = null;
  };

  const handleConfirmApply = async () => {
    if (!applyPlan?.canApply || applying) return;
    setApplying(true);
    setError("");
    try {
      let uploadedBgUrl = null;
      if (saveAsBg && prepared?.file && onUploadBackground) {
        uploadedBgUrl = await onUploadBackground(prepared.file);
      }
      await onApply?.({
        plan: applyPlan,
        backgroundUrl: uploadedBgUrl,
        backgroundCrop: uploadedBgUrl ? suggestedCrop : null,
        meta: aiMeta,
      });
      resetState();
      onClose?.();
    } catch (err) {
      setError(mapAiErrorMessage(err));
    } finally {
      setApplying(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hall-sketch-ai-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
        onClick={handleClose}
        aria-hidden="true"
      />
      <div className="relative z-10 flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl ring-1 ring-linen-300 sm:max-h-[92vh] sm:rounded-3xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-linen-200 bg-linen-50/80 px-4 py-3 sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-gold-100 to-gold-200 text-gold-700 ring-1 ring-gold-300">
              <Sparkles size={18} />
            </span>
            <div className="min-w-0">
              <h2 id="hall-sketch-ai-title" className="truncate font-display text-base font-bold text-slate-800 sm:text-lg">
                זיהוי סקיצת אולם באמצעות <bdi dir="ltr">AI</bdi>
              </h2>
              <p className="truncate text-[11px] text-slate-500 sm:text-xs">
                {step === "upload"
                  ? "העלו תמונת סקיצה והמערכת תזהה שולחנות, צורות, כיסאות ומיקומים"
                  : step === "analyzing"
                  ? "מנתח את התמונה עם Gemini…"
                  : `בדיקת טיוטה · ${draftTables.length} שולחנות זוהו`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={step === "analyzing" || applying}
            aria-label="סגירת חלון זיהוי סקיצה"
            className="btn-icon h-10 w-10 shrink-0 disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {error && (
            <div className="mb-3 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {step === "upload" && (
            <div className="mx-auto max-w-xl space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  handleSelectFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(false);
                  handleSelectFile(e.dataTransfer.files?.[0]);
                }}
                className={`flex w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed px-4 py-8 text-center transition ${
                  isDraggingFile
                    ? "border-gold-500 bg-gold-50"
                    : "border-linen-300 bg-linen-50/50 hover:border-gold-400 hover:bg-gold-50/40"
                }`}
              >
                {prepared ? (
                  <div className="w-full space-y-3">
                    <img
                      src={prepared.previewDataUrl}
                      alt="תצוגה מקדימה של הסקיצה"
                      className="mx-auto max-h-64 rounded-2xl border border-linen-300 object-contain shadow-sm"
                    />
                    <p className="text-xs font-semibold text-slate-700">
                      תמונה נבחרה (<bdi dir="ltr">{prepared.width}×{prepared.height}px</bdi>) · לחצו להחלפה
                    </p>
                  </div>
                ) : (
                  <>
                    <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-white text-gold-700 shadow-xs ring-1 ring-gold-200">
                      <Upload size={22} />
                    </span>
                    <p className="text-sm font-bold text-slate-800">
                      בחרו תמונת סקיצה מהמחשב או הנייד
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      צילום מסך מ־<bdi dir="ltr">iPlan</bdi> או תמונה מהאולם · PNG / JPG / WEBP (עד 10MB)
                    </p>
                  </>
                )}
              </button>

              {onUploadBackground && (
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-gold-300">
                  <input
                    type="checkbox"
                    checked={saveAsBg}
                    onChange={(e) => setSaveAsBg(e.target.checked)}
                    className="h-4 w-4 accent-gold-500"
                  />
                  <ImageIcon size={15} className="shrink-0 text-gold-600" />
                  <span>שמור את התמונה גם כרקע סקיצה במפה</span>
                </label>
              )}

              <p className="rounded-2xl bg-slate-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-600 ring-1 ring-slate-200/80">
                <strong className="font-semibold text-slate-800">פרטיות ובקרה:</strong> תמונת הסקיצה (ללא פרטי מוזמנים) נשלחת לניתוח ב־<bdi dir="ltr">Gemini AI</bdi> לצורך זיהוי שולחנות ומיקומים. שום דבר לא נשמר עד שתבדקו ותאשרו במסך הבא.
              </p>
            </div>
          )}

          {step === "analyzing" && (
            <div className="flex min-h-[280px] flex-col items-center justify-center gap-4 px-4 py-10 text-center">
              <div className="relative grid h-16 w-16 place-items-center rounded-3xl bg-gold-50 text-gold-600 ring-1 ring-gold-200">
                <Loader2 size={30} className="animate-spin" />
              </div>
              <div className="space-y-1">
                <p className="font-display text-lg font-bold text-slate-800">
                  מזהה שולחנות, צורות, כיסאות ואלמנטים…
                </p>
                <p className="text-xs text-slate-500">
                  התהליך לוקח בדרך כלל כ־15–35 שניות. אל תסגרו את החלון.
                </p>
              </div>
            </div>
          )}

          {step === "review" && prepared && applyPlan && (
            <div className="space-y-3">
              {/* Top review bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-linen-300 bg-linen-50/70 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-bold text-slate-800 ring-1 ring-linen-300 tabular-nums">
                    {draftTables.length} שולחנות
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-sage-50 px-2.5 py-1 font-semibold text-sage-600 ring-1 ring-sage-200 tabular-nums">
                    {applyPlan.summary.createdCount} חדשים · {applyPlan.summary.updatedCount} יעודכנו
                  </span>
                  {analysis.needsReviewIds.length > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 font-bold text-amber-900 tabular-nums">
                      <AlertTriangle size={12} />
                      {analysis.needsReviewIds.length} דורשים בדיקה
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-bold text-emerald-700 ring-1 ring-emerald-200">
                      <CheckCircle2 size={12} />
                      הכל תקין
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {analysis.needsReviewIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleNextFlagged}
                      className="btn-secondary min-h-10 px-3 text-xs sm:min-h-8"
                    >
                      הבא בתור <ChevronLeft size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleAddMissingTable}
                    className="btn-secondary min-h-10 px-3 text-xs sm:min-h-8"
                  >
                    <Plus size={14} /> הוסף שולחן חסר
                  </button>
                </div>
              </div>

              {/* Duplicate blocker */}
              {applyPlan.blockedReason === "duplicate_labels" && (
                <div
                  data-testid="ai-duplicate-blocker"
                  className="flex items-start gap-2 rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
                >
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-rose-600" />
                  <span>
                    זוהו מספרי שולחן כפולים ({applyPlan.summary.duplicateLabels.join(", ")}). יש לתקן את הכפילות לפני השמירה במפה.
                  </span>
                </div>
              )}

              {/* Split view: interactive SVG overlay + selected table inspector */}
              <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_310px]">
                {/* Overlay canvas */}
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900/5">
                  <svg
                    ref={svgRef}
                    viewBox={`0 0 ${HALL_WORLD.width} ${HALL_WORLD.height}`}
                    onPointerMove={onSvgPointerMove}
                    onPointerUp={onSvgPointerUp}
                    onPointerCancel={onSvgPointerUp}
                    className="block max-h-[48vh] w-full touch-none select-none bg-linen-100 lg:max-h-[50vh]"
                    aria-label="בדיקת טיוטת השולחנות מעל הסקיצה"
                  >
                    {previewClipRect.hasCrop && (
                      <defs>
                        <clipPath id="ai-bgClip">
                          <rect
                            x={previewClipRect.x}
                            y={previewClipRect.y}
                            width={previewClipRect.w}
                            height={previewClipRect.h}
                            rx="8"
                          />
                        </clipPath>
                      </defs>
                    )}
                    <image
                      href={prepared.previewDataUrl}
                      x="0"
                      y="0"
                      width={HALL_WORLD.width}
                      height={HALL_WORLD.height}
                      preserveAspectRatio="xMidYMid meet"
                      opacity="0.9"
                      clipPath={previewClipRect.hasCrop ? "url(#ai-bgClip)" : undefined}
                    />
                    {draftTables.map((t) => {
                      const flags = analysis.flagsById[t.draftId] || [];
                      const isDupOrBad =
                        flags.includes("duplicate") ||
                        flags.includes("missing_label") ||
                        flags.includes("low_confidence") ||
                        flags.includes("overlap") ||
                        flags.includes("invalid_box");
                      const isWarn = !isDupOrBad && flags.length > 0;
                      const stroke = isDupOrBad ? "#e11d48" : isWarn ? "#d97706" : "#16a34a";
                      const fill = isDupOrBad
                        ? "rgba(225, 29, 72, 0.25)"
                        : isWarn
                        ? "rgba(217, 119, 6, 0.25)"
                        : "rgba(22, 163, 74, 0.22)";
                      const isSel = t.draftId === selectedId;
                      const def = TABLE_SHAPES[t.shape] || TABLE_SHAPES.square;
                      const rot = normalizeTableRotation(t.rotation);
                      return (
                        <g
                          key={t.draftId}
                          data-draft-id={t.draftId}
                          transform={`translate(${t.x} ${t.y})`}
                          onPointerDown={(e) => onTablePointerDown(e, t)}
                          style={{ cursor: "move" }}
                        >
                          <g transform={`rotate(${rot})`}>
                            {isSel && (
                              t.shape === "round" ? (
                                <circle
                                  r={def.w / 2 + 8}
                                  fill="rgba(201,168,106,0.22)"
                                  stroke="#8f7136"
                                  strokeWidth="3"
                                />
                              ) : (
                                <rect
                                  x={-def.w / 2 - 8}
                                  y={-def.h / 2 - 8}
                                  width={def.w + 16}
                                  height={def.h + 16}
                                  rx="6"
                                  fill="rgba(201,168,106,0.22)"
                                  stroke="#8f7136"
                                  strokeWidth="3"
                                />
                              )
                            )}
                            {t.shape === "round" ? (
                              <circle r={def.w / 2} fill={fill} stroke={stroke} strokeWidth="2.4" />
                            ) : (
                              <rect
                                x={-def.w / 2}
                                y={-def.h / 2}
                                width={def.w}
                                height={def.h}
                                rx="4"
                                fill={fill}
                                stroke={stroke}
                                strokeWidth="2.4"
                              />
                            )}
                          </g>
                          <text
                            y="4"
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="800"
                            fill="#0f172a"
                            stroke="#ffffff"
                            strokeWidth="3"
                            paintOrder="stroke"
                          >
                            {t.label || "?"}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-600">
                    <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />תקין</span>
                    <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-amber-600" />אזהרת כיסאות</span>
                    <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-rose-600" />כפול / חפיפה / לבדיקה</span>
                    <span className="mr-auto text-slate-400">גררו שולחן לתיקון מיקום</span>
                  </div>
                </div>

                {/* Selected table inspector & diff */}
                <div className="space-y-3">
                  {selectedTable ? (
                    <div className="space-y-2.5 rounded-2xl border border-linen-300 bg-white p-3 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-800">עריכת שולחן נבחר</p>
                        <button
                          type="button"
                          onClick={handleDeleteSelected}
                          aria-label="מחיקת שולחן מהטיוטה"
                          className="btn-icon-danger h-9 w-9"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      {(analysis.flagsById[selectedTable.draftId] || []).length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {(analysis.flagsById[selectedTable.draftId] || []).map((f) => (
                            <span
                              key={f}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                f === "chair_mismatch"
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-rose-100 text-rose-800"
                              }`}
                            >
                              {FLAG_LABELS[f] || f}
                            </span>
                          ))}
                        </div>
                      )}

                      <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                        מספר / תיאור שולחן
                        <input
                          value={selectedTable.label}
                          onChange={(e) => updateSelected({ label: e.target.value })}
                          aria-label="מספר שולחן בטיוטה"
                          className="min-h-10 w-full rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-800 outline-none focus:border-gold-400"
                        />
                      </label>

                      <div>
                        <p className="mb-1 text-[11px] font-semibold text-slate-500">צורה</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {Object.entries(TABLE_SHAPES).map(([key, def]) => {
                            const active = normalizeTableShape(selectedTable.shape, selectedTable.shape === "knight" ? "knight" : "standard") === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => updateSelected({ shape: key })}
                                className={`min-h-10 rounded-xl border px-2 text-xs font-semibold transition sm:min-h-8 ${
                                  active
                                    ? "border-gold-500 bg-gold-50 text-gold-700"
                                    : "border-slate-200 bg-white text-slate-600 hover:border-gold-300"
                                }`}
                              >
                                {def.label} ({key === "knight" ? 24 : 12})
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <p className="mb-1 text-[11px] font-semibold text-slate-500">גימור</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {Object.entries(TABLE_FINISHES).map(([key, lbl]) => {
                            const active = normalizeTableFinish(selectedTable.finish) === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => updateSelected({ finish: key })}
                                className={`min-h-10 rounded-xl border px-2 text-xs font-semibold transition sm:min-h-8 ${
                                  active
                                    ? "border-gold-500 bg-gold-50 text-gold-700"
                                    : "border-slate-200 bg-white text-slate-600 hover:border-gold-300"
                                }`}
                              >
                                {lbl}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          {[0, 90].map((deg) => (
                            <button
                              key={deg}
                              type="button"
                              onClick={() => updateSelected({ rotation: deg })}
                              className={`inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold sm:min-h-8 ${
                                normalizeTableRotation(selectedTable.rotation) === deg
                                  ? "bg-gold-500 text-white"
                                  : "bg-linen-100 text-slate-700"
                              }`}
                            >
                              <RotateCw size={11} /> {deg}°
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1" aria-label="הזזה עדינה">
                          <button type="button" onClick={() => handleNudge(0, -4)} aria-label="למעלה" className="grid h-8 w-8 place-items-center rounded-lg bg-linen-100 text-slate-700 hover:bg-linen-200"><ArrowUp size={13} /></button>
                          <button type="button" onClick={() => handleNudge(0, 4)} aria-label="למטה" className="grid h-8 w-8 place-items-center rounded-lg bg-linen-100 text-slate-700 hover:bg-linen-200"><ArrowDown size={13} /></button>
                          <button type="button" onClick={() => handleNudge(4, 0)} aria-label="ימינה" className="grid h-8 w-8 place-items-center rounded-lg bg-linen-100 text-slate-700 hover:bg-linen-200"><ArrowRight size={13} /></button>
                          <button type="button" onClick={() => handleNudge(-4, 0)} aria-label="שמאלה" className="grid h-8 w-8 place-items-center rounded-lg bg-linen-100 text-slate-700 hover:bg-linen-200"><ArrowLeft size={13} /></button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-linen-300 bg-linen-50/50 p-4 text-center text-xs text-slate-500">
                      לחצו על שולחן בסקיצה כדי לערוך אותו.
                    </div>
                  )}

                  {/* Warnings & missing existing tables */}
                  {(applyPlan.summary.warnings.length > 0 || analysis.issues.length > 0 || aiNotes.length > 0) && (
                    <div className="space-y-1.5 rounded-2xl border border-amber-200 bg-amber-50/70 p-3 text-[11px] leading-relaxed text-amber-900">
                      <p className="font-bold">הערות ואזהרות</p>
                      <ul className="list-disc space-y-0.5 pr-4">
                        {applyPlan.summary.warnings.map((w, i) => <li key={`w-${i}`}>{w}</li>)}
                        {analysis.issues.map((w, i) => <li key={`i-${i}`}>{w}</li>)}
                        {aiNotes.slice(0, 4).map((w, i) => <li key={`n-${i}`}>{w}</li>)}
                      </ul>
                    </div>
                  )}

                  {applyPlan.summary.missingExistingTables.length > 0 && (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3 text-xs">
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={removeMissing}
                          onChange={(e) => setRemoveMissing(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-rose-600"
                        />
                        <span className="leading-snug text-slate-700">
                          הסר מהמערכת {applyPlan.summary.missingExistingTables.length} שולחנות שלא מופיעים בסקיצה החדשה
                          {removeMissing && applyPlan.summary.displacedGuestsCount > 0 && (
                            <strong className="mt-0.5 block text-rose-700">
                              זהירות: {applyPlan.summary.displacedGuestsCount} רשומות יחזרו לממתינים לשיבוץ.
                            </strong>
                          )}
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-linen-200 bg-linen-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          {step === "review" ? (
            <button
              type="button"
              disabled={applying}
              onClick={() => setStep("upload")}
              className="btn-secondary min-h-11 justify-center px-4 text-xs sm:min-h-10"
            >
              החלף תמונה
            </button>
          ) : (
            <button
              type="button"
              disabled={step === "analyzing"}
              onClick={handleClose}
              className="btn-secondary min-h-11 justify-center px-4 text-xs sm:min-h-10"
            >
              ביטול
            </button>
          )}

          {step === "upload" && (
            <button
              type="button"
              disabled={!prepared || !onAnalyzeSketch}
              onClick={handleAnalyze}
              className="btn-primary min-h-11 justify-center px-5 text-xs disabled:opacity-50 sm:min-h-10"
            >
              <Sparkles size={15} /> נתח סקיצה עם <bdi dir="ltr">AI</bdi>
            </button>
          )}

          {step === "review" && (
            <button
              type="button"
              disabled={!applyPlan?.canApply || applying}
              onClick={handleConfirmApply}
              className="btn-primary min-h-11 justify-center px-5 text-xs disabled:opacity-50 sm:min-h-10"
            >
              {applying ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
              <span>אשר והחל על מפת האולם</span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
