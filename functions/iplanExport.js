/* iPlan export parsing for the server-side sync. Same rules as iplan-extension/background.js
 * (parseExportBytes / parseStatusFromCells / breakdownFromCells) — keep both in step. */

function normalizePhone(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (!/^\d+$/.test(s)) return s;
  if (s.startsWith("0")) return s;
  if (/^[57]\d{8}$/.test(s)) return "0" + s;
  if (/^[23489]\d{7}$/.test(s)) return "0" + s;
  return s;
}

function parseStatusFromCells({ confirmedRaw, consideringRaw, declinedRaw }) {
  const confText = String(confirmedRaw ?? "").trim();
  const consText = String(consideringRaw ?? "").trim();
  const declText = String(declinedRaw ?? "").trim();

  if (consText !== "") {
    const num = Number(consText.replace(/[,\s]/g, ""));
    if (
      (Number.isFinite(num) && num > 0) ||
      /^(כן|מתלבט|מתלבטים|לא החליט|לא החליטו|אולי|maybe|considering|v|✓|\?)$/i.test(consText)
    ) {
      return { rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering" };
    }
  }

  if (confText !== "") {
    if (/מתלבט|לא החליט|אולי|maybe|considering|\?/i.test(confText)) {
      return { rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering" };
    }
    if (/^(0|לא|לא יגיעו|לא מגיעים|לא מגיע|סירבו?|declined|no)$/i.test(confText)) {
      return { rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" };
    }
    const num = Number(confText.replace(/[,\s]/g, ""));
    if (Number.isFinite(num)) {
      if (num > 0) {
        return { rsvp: "confirmed", attendingCount: Math.round(num), hasResponse: true, rawStatus: "confirmed" };
      }
      if (num === 0) {
        return { rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" };
      }
    }
  }

  if (declText !== "") {
    const num = Number(declText.replace(/[,\s]/g, ""));
    if ((Number.isFinite(num) && num > 0) || /^(כן|לא יגיעו|לא מגיעים|v|✓)$/i.test(declText)) {
      return { rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" };
    }
  }

  return { rsvp: "pending", attendingCount: 0, hasResponse: false, rawStatus: "unanswered" };
}

function breakdownFromCells({ confirmedRaw, consideringRaw, declinedRaw }) {
  const values = [confirmedRaw, consideringRaw, declinedRaw].map((v) => String(v ?? "").trim());
  const numeric = values.filter((v) => /^\d+$/.test(v));
  if (numeric.length < 2) return null;
  const count = (v) => (/^\d+$/.test(v) ? Number(v) : 0);
  const breakdown = { confirmed: count(values[0]), maybe: count(values[1]), declined: count(values[2]) };
  return breakdown.confirmed + breakdown.maybe + breakdown.declined > 0 ? breakdown : null;
}

function isSpreadsheet(bytes) {
  const isOle2 = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
  return isOle2 || isZip;
}

function parseExportBytes(XLSX, bytes) {
  if (!isSpreadsheet(bytes)) return [];

  const wb = XLSX.read(bytes, { type: "array" });
  const sheetName = wb.SheetNames.find((n) => /הזמנות|מוזמנ|אורח|invit/i.test(n)) || wb.SheetNames[0];
  const matrix = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "", raw: false });
  const nonEmpty = matrix.filter((r) => Array.isArray(r) && r.some((c) => String(c ?? "").trim() !== ""));

  let headerRowIdx = 1;
  for (let i = 0; i < Math.min(5, nonEmpty.length); i++) {
    const joined = nonEmpty[i].join(" ");
    if (joined.includes("הזמנה לכבוד") || joined.includes("סלולרי")) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = (nonEmpty[headerRowIdx] || []).map((h) => String(h ?? "").trim());
  const colOf = (pred) => headers.findIndex((h) => pred(h));
  const nameCol = colOf((h) => h.includes("הזמנה לכבוד") || h === "שם");
  const invitedCol = colOf((h) => h.includes("אורחים שהוזמנו") || h.includes("מוזמנים"));
  const phoneCol = colOf((h) => h.includes("סלולרי") || h.includes("נייד"));
  const landlineCol = colOf((h) => h.includes("טלפון רגיל"));
  const confirmedCol = colOf((h) => h.includes("אישרו שיגיעו") || h.includes("אישרו"));
  const consideringCol = colOf((h) => h.includes("מתלבטים"));
  const declinedCol = colOf((h) => h.includes("לא יגיעו") || h.includes("לא מגיעים"));

  const get = (row, col) => (col >= 0 ? String(row[col] ?? "").trim() : "");
  const rows = [];
  for (let i = headerRowIdx + 1; i < nonEmpty.length; i++) {
    const r = nonEmpty[i];
    const name = get(r, nameCol);
    const phone = normalizePhone(get(r, phoneCol));
    const landline = normalizePhone(get(r, landlineCol));
    if (!name && !phone && !landline) continue;

    const invitedNum = Number(get(r, invitedCol).replace(/[,\s]/g, ""));
    const invited = Number.isFinite(invitedNum) && invitedNum > 0 ? Math.round(invitedNum) : 1;
    const cells = {
      confirmedRaw: get(r, confirmedCol),
      consideringRaw: get(r, consideringCol),
      declinedRaw: get(r, declinedCol),
      invited,
    };
    const status = parseStatusFromCells(cells);
    const breakdown = breakdownFromCells(cells);
    rows.push({
      name,
      phone: phone || landline,
      landline,
      invited,
      rsvp: status.rsvp,
      attendingCount: status.attendingCount,
      hasResponse: status.hasResponse,
      rawStatus: status.rawStatus,
      ...(breakdown ? { breakdown } : {}),
    });
  }
  return rows;
}

module.exports = { parseExportBytes, isSpreadsheet };
