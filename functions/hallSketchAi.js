/* =============================================================================
 *  functions/hallSketchAi.js — Server-side Gemini vision analyzer for wedding
 *  hall seating sketches. Uses the exact schema & prompt validated in Step 0b
 *  (gemini-4-hydrogen, thinkingLevel: MEDIUM).
 * ========================================================================== */

const { GoogleGenAI, MediaResolution, ThinkingLevel, Type } = require("@google/genai");

const BOX = (description) => ({
  type: Type.ARRAY,
  items: { type: Type.INTEGER },
  minItems: 4,
  maxItems: 4,
  description,
});

const SKETCH_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  required: ["hall", "tables", "elements", "notes"],
  propertyOrdering: ["hall", "tables", "elements", "notes"],
  properties: {
    hall: {
      type: Type.OBJECT,
      required: ["box_2d"],
      properties: {
        box_2d: BOX("Inner walls of the hall: [ymin, xmin, ymax, xmax], normalized 0-1000"),
      },
    },
    tables: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ["label", "shape", "box_2d", "rotation", "seats", "seatsSource", "finish", "confidence"],
        propertyOrdering: ["label", "shape", "box_2d", "rotation", "seats", "seatsSource", "chairsCounted", "finish", "confidence"],
        properties: {
          label: { type: Type.STRING, description: 'Table number exactly as written, e.g. "18"' },
          shape: { type: Type.STRING, enum: ["round", "square", "rect", "knight"] },
          box_2d: BOX("Tabletop only (no chairs): [ymin, xmin, ymax, xmax], normalized 0-1000"),
          rotation: { type: Type.INTEGER, description: "Degrees. 0 = long side horizontal, 90 = long side vertical" },
          seats: { type: Type.INTEGER, description: 'N from an "x/N" label if visible; otherwise 24 for knight, 12 for any other shape' },
          seatsSource: { type: Type.STRING, enum: ["text", "shape_default"] },
          chairsCounted: { type: Type.INTEGER, description: "Optional: number of chairs drawn around the table, if countable" },
          finish: { type: Type.STRING, enum: ["linen", "wood", "unknown"] },
          confidence: { type: Type.STRING, enum: ["high", "medium", "low"] },
        },
      },
    },
    elements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ["kind", "label", "box_2d", "rotation"],
        properties: {
          kind: {
            type: Type.STRING,
            enum: ["bar", "stage", "dance_floor", "dj", "buffet", "chuppah", "entrance", "stairs", "deck", "pillar", "other"],
          },
          label: { type: Type.STRING, description: "Visible text on the element, as written (may be Hebrew); empty string if none" },
          box_2d: BOX("[ymin, xmin, ymax, xmax], normalized 0-1000"),
          rotation: { type: Type.INTEGER, description: "Degrees, 0 if axis-aligned" },
        },
      },
    },
    notes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "Anything ambiguous the user should double-check",
    },
  },
};

function redactSecret(text, secret) {
  const s = String(text || "");
  return secret ? s.split(secret).join("***") : s;
}

/**
 * Calls Gemini with structured JSON output and runs the shared deterministic post-processor.
 */
async function analyzeSketchWithGemini({
  apiKey,
  imageBase64,
  mimeType,
  width,
  height,
  model = null,
}) {
  const key = String(apiKey || "").trim();
  if (!key) {
    const err = new Error("missing_api_key");
    err.code = "missing_api_key";
    throw err;
  }

  const { HALL_SKETCH_MODEL, HALL_SKETCH_PROMPT, postProcessAiSketch } = await import(
    "./shared/hallSketchAi.js"
  );
  const selectedModel = model || HALL_SKETCH_MODEL;
  const ai = new GoogleGenAI({ apiKey: key, httpOptions: { timeout: 150_000 } });

  const baseConfig = {
    responseMimeType: "application/json",
    responseSchema: SKETCH_RESPONSE_SCHEMA,
  };
  if (Math.max(Number(width) || 0, Number(height) || 0) >= 1200) {
    baseConfig.mediaResolution = MediaResolution.MEDIA_RESOLUTION_HIGH;
  }

  const attempts = [
    { label: "thinkingLevel MEDIUM", thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } },
    { label: "thinkingBudget -1", thinkingConfig: { thinkingBudget: -1 } },
    { label: "model default", thinkingConfig: null },
  ];

  const t0 = Date.now();
  let rawText = "";
  let usage = null;
  let thinkingUsed = null;
  let finishReason = null;

  for (const attempt of attempts) {
    const config = attempt.thinkingConfig
      ? { ...baseConfig, thinkingConfig: attempt.thinkingConfig }
      : baseConfig;
    try {
      const response = await ai.models.generateContent({
        model: selectedModel,
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType, data: imageBase64 } },
              { text: HALL_SKETCH_PROMPT },
            ],
          },
        ],
        config,
      });
      rawText = response.text ?? "";
      usage = response.usageMetadata ?? null;
      finishReason = response.candidates?.[0]?.finishReason ?? null;
      thinkingUsed = attempt.label;
      break;
    } catch (err) {
      const msg = redactSecret(err?.message || err, key);
      if (/thinking/i.test(msg) && attempt !== attempts[attempts.length - 1]) {
        continue;
      }
      const wrapped = new Error(msg);
      wrapped.status = err?.status || err?.code || null;
      wrapped.rawMessage = msg;
      throw wrapped;
    }
  }

  const ms = Date.now() - t0;
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const parseErr = new Error(`invalid_json (finishReason=${finishReason || "unknown"})`);
    parseErr.code = "invalid_json";
    throw parseErr;
  }

  const draft = postProcessAiSketch(parsed, width, height);
  return {
    ok: true,
    model: selectedModel,
    width,
    height,
    draft,
    usage: usage
      ? {
          promptTokenCount: usage.promptTokenCount ?? null,
          candidatesTokenCount: usage.candidatesTokenCount ?? null,
          thoughtsTokenCount: usage.thoughtsTokenCount ?? null,
        }
      : null,
    ms,
    thinkingUsed,
  };
}

module.exports = { analyzeSketchWithGemini, SKETCH_RESPONSE_SCHEMA };
