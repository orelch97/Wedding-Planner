/* =========================================================================
 *  sketchImagePrep.js — Browser-side validation & smart resizing of hall
 *  sketch images before uploading to the analyzeHallSketch Cloud Function.
 *
 *  - Preserves exact pixel dimensions when max(w, h) <= 1800 (so 813x768
 *    iPlan screenshots map 1:1 with zero re-compression!).
 *  - Cleanly downscales larger phone photos to max 1800px on the long side.
 * ====================================================================== */

const ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_LONG_SIDE = 1800;

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("read_failed"));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(objectUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("decode_failed"));
    img.src = objectUrl;
  });
}

function stripDataUrlPrefix(dataUrl) {
  const idx = dataUrl.indexOf(",");
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

export async function prepareSketchImageFile(file) {
  if (!file) throw new Error("missing_file");
  const mimeType = String(file.type || "").toLowerCase();
  if (!ALLOWED_MIMES.has(mimeType)) {
    throw new Error("unsupported_type");
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error("file_too_large");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH || naturalW < 100 || naturalH < 100) {
      throw new Error("invalid_dimensions");
    }

    const longSide = Math.max(naturalW, naturalH);
    if (longSide <= MAX_LONG_SIDE && file.size <= 4 * 1024 * 1024) {
      const previewDataUrl = await readBlobAsDataUrl(file);
      return {
        file,
        imageBase64: stripDataUrlPrefix(previewDataUrl),
        mimeType,
        width: naturalW,
        height: naturalH,
        previewDataUrl,
      };
    }

    const scale = longSide > MAX_LONG_SIDE ? MAX_LONG_SIDE / longSide : 1;
    const outW = Math.max(100, Math.round(naturalW * scale));
    const outH = Math.max(100, Math.round(naturalH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    const outMime = mimeType === "image/png" && scale === 1 ? "image/png" : "image/jpeg";
    const quality = outMime === "image/jpeg" ? 0.9 : undefined;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, outMime, quality));
    if (!blob) throw new Error("encode_failed");
    const previewDataUrl = await readBlobAsDataUrl(blob);
    const ext = outMime === "image/png" ? "png" : "jpg";
    const resizedFile = new File([blob], `hall-sketch.${ext}`, { type: outMime });

    return {
      file: resizedFile,
      imageBase64: stripDataUrlPrefix(previewDataUrl),
      mimeType: outMime,
      width: outW,
      height: outH,
      previewDataUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
