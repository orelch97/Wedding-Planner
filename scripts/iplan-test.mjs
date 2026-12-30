import assert from "node:assert/strict";
import {
  phoneKey,
  phoneKeys,
  parseIplanSheetRows,
  normalizeIplanRow,
  mergeIplanRows,
  buildIplanManagedRsvpMap,
  reconcileIplan,
  applyIplanUpdates,
  readIplanBuffer,
  formatRsvpLabel,
  dominantRsvp,
  splitRsvpNote,
  withSplitRsvpNote,
  isSplitRsvp,
  parseRsvpBreakdownText,
  computeGuestRsvpTotals,
  computeIplanRsvpTotals,
  auditRsvpParity,
} from "../src/lib/iplanSync.js";

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

console.log("\niPlan RSVP Reconciliation Tests\n");

await check("phoneKey normalizes Israeli mobile numbers across formats", () => {
  assert.equal(phoneKey("050-697-0046"), "506970046");
  assert.equal(phoneKey("0506970046"), "506970046");
  assert.equal(phoneKey("506970046"), "506970046");
  assert.equal(phoneKey("+972-50-697-0046"), "506970046");
  assert.equal(phoneKey("00972 50 697 0046"), "506970046");
  assert.equal(phoneKey("(052) 123.45.67"), "521234567");
});

await check("phoneKey normalizes landlines and rejects empty/short values", () => {
  assert.equal(phoneKey("03-1234567"), "31234567");
  assert.equal(phoneKey("+972-3-1234567"), "31234567");
  assert.equal(phoneKey(""), "");
  assert.equal(phoneKey("-"), "");
  assert.equal(phoneKey("12345"), "");
  assert.equal(phoneKey(null), "");
});

await check("parseIplanSheetRows parses iPlan double-header export structure", () => {
  const matrix = [
    ["", "", "שיוך", "", "פרטי התקשרות", "", "", "כתובת", "", "", "", "", "", "", "", ""],
    [
      "הזמנה לכבוד",
      "מס' אורחים שהוזמנו",
      "צד",
      "קבוצה",
      "סלולרי",
      "טלפון רגיל",
      "אימייל",
      "עיר",
      "רחוב",
      "מיקוד",
      "תא דואר",
      "",
      "אישרו שיגיעו",
      "מתלבטים",
      "מספר שולחן",
      "הגיעו",
    ],
    ["ליאור אלעזרי", "2", "חתן", "משפחה", "050-1112222", "", "", "", "", "", "", "", "2", "", "", ""],
    ["דנה כהן", "3", "כלה", "חברים", "052-3334444", "", "", "", "", "", "", "", "0", "", "", ""],
    ["יוסי לוי", "2", "חתן", "עבודה", "054-5556666", "", "", "", "", "", "", "", "", "2", "", ""],
    ["רונית אברהם", "1", "כלה", "משפחה", "053-7778888", "", "", "", "", "", "", "", "", "", "", ""],
  ];

  const rows = parseIplanSheetRows(matrix);
  assert.equal(rows.length, 4);

  assert.equal(rows[0].name, "ליאור אלעזרי");
  assert.equal(rows[0].rsvp, "confirmed");
  assert.equal(rows[0].attendingCount, 2);
  assert.equal(rows[0].hasResponse, true);

  assert.equal(rows[1].name, "דנה כהן");
  assert.equal(rows[1].rsvp, "declined");
  assert.equal(rows[1].attendingCount, 0);
  assert.equal(rows[1].hasResponse, true);

  assert.equal(rows[2].name, "יוסי לוי");
  assert.equal(rows[2].rsvp, "maybe");
  assert.equal(rows[2].attendingCount, 0);
  assert.equal(rows[2].hasResponse, true);
  assert.equal(rows[2].rawStatus, "considering");

  assert.equal(rows[3].name, "רונית אברהם");
  assert.equal(rows[3].rsvp, "pending");
  assert.equal(rows[3].hasResponse, false);
});

await check("reconcileIplan detects confirmed, declined, considering, and partial attendance", () => {
  const guests = [
    { id: 1, name: "ליאור", phone: "0501112222", seats: 2, rsvp: "pending", attendingCount: null },
    { id: 2, name: "דנה", phone: "+972-52-333-4444", seats: 2, rsvp: "pending", attendingCount: null },
    { id: 3, name: "יוסי", phone: "054-5556666", seats: 3, rsvp: "confirmed", attendingCount: 3 },
    { id: 4, name: "עמית (חלקי)", phone: "058-9990000", seats: 4, rsvp: "pending", attendingCount: null },
    { id: 5, name: "ללא שינוי", phone: "050-2223333", seats: 2, rsvp: "confirmed", attendingCount: 2 },
  ];

  const rows = [
    { name: "ליאור אלעזרי", phone: "050-111-2222", invited: 2, confirmed: "2" },
    { name: "דנה כהן", phone: "0523334444", invited: 2, confirmed: "0" },
    { name: "יוסי לוי", phone: "545556666", invited: 3, confirmed: "", considering: "3" },
    { name: "עמית", phone: "0589990000", invited: 4, confirmed: "2" },
    { name: "ללא שינוי", phone: "0502223333", invited: 2, confirmed: "2" },
  ];

  const result = reconcileIplan({ guests, rows });
  assert.equal(result.unchangedCount, 1);
  assert.equal(result.updates.length, 4);

  const u1 = result.updates.find((u) => u.guestId === 1);
  assert.equal(u1.toRsvp, "confirmed");
  assert.equal(u1.toAttendingCount, 2);

  const u2 = result.updates.find((u) => u.guestId === 2);
  assert.equal(u2.toRsvp, "declined");
  assert.equal(u2.toAttendingCount, 0);

  const u3 = result.updates.find((u) => u.guestId === 3);
  assert.equal(u3.fromRsvp, "confirmed");
  assert.equal(u3.toRsvp, "maybe");
  assert.equal(u3.toAttendingCount, 0);

  const u4 = result.updates.find((u) => u.guestId === 4);
  assert.equal(u4.toRsvp, "confirmed");
  assert.equal(u4.toAttendingCount, 2);
});

await check("reconcileIplan flags duplicate phones as ambiguous and never auto-updates them", () => {
  const guests = [
    { id: 10, name: "אח א'", phone: "050-1234567", seats: 1, rsvp: "pending" },
    { id: 11, name: "אח ב'", phone: "0501234567", seats: 1, rsvp: "pending" },
  ];
  const rows = [{ name: "משפחת אחים", phone: "050-123-4567", invited: 2, confirmed: "2" }];

  const result = reconcileIplan({ guests, rows });
  assert.equal(result.updates.length, 0);
  assert.equal(result.ambiguous.length, 1);
  assert.equal(result.ambiguous[0].reason, "duplicate_guest_phone");
});

await check("reconcileIplan flags missing phones and guests not in our list as unmatched", () => {
  const guests = [{ id: 1, name: "ישראל ישראלי", phone: "050-1111111", seats: 2, rsvp: "pending" }];
  const rows = [
    { name: "אורח ללא נייד שאינו ברשימה", phone: "", invited: 2, confirmed: "2" },
    { name: "אורח חדש מ-iPlan", phone: "052-9999999", invited: 1, confirmed: "1" },
  ];

  const result = reconcileIplan({ guests, rows });
  assert.equal(result.updates.length, 0);
  assert.equal(result.unmatched.length, 2);
  assert.equal(result.unmatched[0].reason, "missing_phone");
  assert.equal(result.unmatched[1].reason, "not_in_guest_list");
});

await check("reconcileIplan matches unique guest by exact name when phone is missing in Wedding Planner", () => {
  const guests = [
    { id: 77, name: "נריה ושילת בחור", phone: "", seats: 2, category: "צד חתן - חברים", rsvp: "pending" },
  ];
  const rows = [
    { name: "נריה ושילת בחור", phone: "052-279-8717", invited: 2, confirmed: "2 מגיעים" },
  ];

  const result = reconcileIplan({ guests, rows });
  assert.equal(result.updates.length, 1);
  assert.equal(result.updates[0].guestId, 77);
  assert.equal(result.updates[0].toRsvp, "confirmed");
  assert.equal(result.updates[0].toAttendingCount, 2);
});

await check("phoneKeys and reconcileIplan match multi-phone guest records like שי ושקד אלעזרי (050-6970046 / 054-5666710)", () => {
  assert.deepEqual(phoneKeys("050-6970046 / 054-5666710"), ["506970046", "545666710"]);
  const guests = [
    {
      id: 222,
      name: "שי ושקד אלעזרי",
      phone: "050-6970046 / 054-5666710",
      seats: 2,
      category: "צד חתן - משפחה צד אמא",
      rsvp: "pending",
    },
    {
      id: 68,
      name: "אתי וקובי נעים",
      phone: "053-53338930",
      seats: 1,
      category: "צד חתן",
      rsvp: "pending",
    },
    {
      id: 29,
      name: "אורטל אלעזר(הבת של עופרה)",
      phone: "",
      seats: 1,
      category: "צד חתן",
      rsvp: "pending",
    },
  ];
  const rows = [
    { name: "שי ושקד אלעזרי", phone: "050-697-0046", invited: 2, confirmed: "2" },
    { name: "אתי וקובי נעים", phone: "053-533-8930", invited: 1, confirmed: "1" },
    { name: "אורטל אלעזר", phone: "", invited: 1, confirmed: "1" },
  ];

  const result = reconcileIplan({ guests, rows });
  assert.equal(result.updates.length, 3);
  const shay = result.updates.find((u) => u.guestId === 222);
  assert.ok(shay);
  assert.equal(shay.toRsvp, "confirmed");
  assert.equal(shay.toAttendingCount, 2);
});

await check("reconcileIplan protects manual local confirmations when iPlan row is unanswered unless requested", () => {
  const guests = [{ id: 1, name: "דוד כהן", phone: "050-7654321", seats: 2, rsvp: "confirmed", attendingCount: 2 }];
  const rows = [{ name: "דוד כהן", phone: "050-7654321", invited: 2, confirmed: "", considering: "" }];

  const safeResult = reconcileIplan({ guests, rows, includeUnansweredReset: false });
  assert.equal(safeResult.updates.length, 0);
  assert.equal(safeResult.unansweredLocals.length, 1);

  const resetResult = reconcileIplan({ guests, rows, includeUnansweredReset: true });
  assert.equal(resetResult.updates.length, 1);
  assert.equal(resetResult.updates[0].toRsvp, "pending");
  assert.equal(resetResult.updates[0].toAttendingCount, 0);
});

await check("applyIplanUpdates ONLY modifies rsvp and attendingCount and preserves all other fields", () => {
  const originalGuest = {
    id: 42,
    name: "משפחת אלעזרי",
    phone: "050-697-0046",
    category: "משפחה צד אמא",
    seats: 4,
    mention: "הערה אישית חשובה שלנו",
    source: "חתן",
    probablyComing: true,
    considering: true,
    glatt: true,
    drinkers: 3,
    rsvp: "pending",
    gift: 1000,
    attendingCount: null,
  };

  const { nextGuests, changes } = applyIplanUpdates(
    [originalGuest],
    [{ guestId: 42, toRsvp: "confirmed", toAttendingCount: 3 }]
  );

  assert.equal(changes.length, 1);
  const updated = nextGuests[0];
  assert.equal(updated.rsvp, "confirmed");
  assert.equal(updated.attendingCount, 3);

  // וידוא מוחלט שאף שדה אחר לא השתנה:
  for (const key of [
    "id",
    "name",
    "phone",
    "category",
    "seats",
    "mention",
    "source",
    "probablyComing",
    "considering",
    "glatt",
    "drinkers",
    "gift",
  ]) {
    assert.deepEqual(updated[key], originalGuest[key], `Field ${key} must not change`);
  }
});

await check("readIplanBuffer reads binary .xls / .xlsx buffers via SheetJS", async () => {
  const mod = await import("xlsx");
  const XLSX = mod.default || mod;
  const ws = XLSX.utils.aoa_to_sheet([
    ["", "", "שיוך", "", "פרטי התקשרות"],
    ["הזמנה לכבוד", "מס' אורחים שהוזמנו", "צד", "קבוצה", "סלולרי", "אישרו שיגיעו", "מתלבטים"],
    ["אורח בדיקה", "2", "חתן", "חברים", "050-8887777", "2", ""],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "הזמנות");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "biff8" });

  const rows = await readIplanBuffer(buf, "export.xls");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "אורח בדיקה");
  assert.equal(rows[0].rsvp, "confirmed");
  assert.equal(rows[0].attendingCount, 2);
});

await check("formatRsvpLabel formats Hebrew status labels with count", () => {
  assert.equal(formatRsvpLabel("confirmed", 3, 4), "אישרו הגעה (3)");
  assert.equal(formatRsvpLabel("maybe", 0, 2), "מתלבטים");
  assert.equal(formatRsvpLabel("declined", 0, 2), "לא מגיעים");
  assert.equal(formatRsvpLabel("pending", 0, 2), "ממתין");
  assert.equal(normalizeIplanRow({ name: "בדיקה", phone: "0501234567", confirmed: "1" }).rsvp, "confirmed");
});

await check("reconcileIplan detects transition from pending ('ממתין') to maybe ('מתלבטים') and applyIplanUpdates applies it", () => {
  const guests = [
    { id: 88, name: "אופיר ושרון", phone: "050-4445566", seats: 2, rsvp: "pending", attendingCount: null },
  ];
  // גם כאשר בייצוא מופיע 0 ב"אישרו שיגיעו" ו-2 ב"מתלבטים", וגם כאשר מגיע מהתוסף כ-rsvp="maybe"
  const rows = [
    { name: "אופיר ושרון", phone: "050-444-5566", invited: 2, confirmed: "0", considering: "2" },
  ];

  const result = reconcileIplan({ guests, rows });
  assert.equal(result.updates.length, 1);
  assert.equal(result.updates[0].guestId, 88);
  assert.equal(result.updates[0].fromRsvp, "pending");
  assert.equal(result.updates[0].toRsvp, "maybe");
  assert.equal(result.updates[0].toAttendingCount, 0);

  const { nextGuests, changes } = applyIplanUpdates(guests, result.updates);
  assert.equal(changes.length, 1);
  assert.equal(nextGuests[0].rsvp, "maybe");
  assert.equal(nextGuests[0].attendingCount, 0);
});

await check("iplan-extension content-iplan.js limits exports to once a minute, pulls the export after edits, and guards its context", async () => {
  const fs = await import("node:fs");
  const contentScript = fs.readFileSync(new URL("../iplan-extension/content-iplan.js", import.meta.url), "utf8");
  assert.ok(contentScript.includes("EXPORT_FETCH_COOLDOWN_MS = 60_000"), "Must enforce a 1-minute export cooldown");
  assert.ok(contentScript.includes("function isContextValid()"), "Must guard against invalidated extension context");
  assert.ok(contentScript.includes("window.__wpIplanCleanup = cleanup"), "Must clean up previous content-script instances");
  assert.ok(
    contentScript.includes('runSync({ includeExport: !isSearchFilterActiveOnPage(), forceExport: false, source: "iplan-dom-change" })'),
    "Edits must pull the full export (with cooldown) unless a search filter is active"
  );
  assert.ok(contentScript.includes('source: "iplan-new-row"'), "An unknown on-screen invitation must force the export");
  assert.ok(
    contentScript.includes("function isSearchFilterActiveOnPage()"),
    "Must detect active search filter to avoid unnecessary export.xls requests"
  );
});

await check("mergeIplanRows merges a partial 95-row filtered extension sync into a full 538-row cloud snapshot so all 7 updates are preserved", () => {
  const guests = [
    { id: 1, name: "אופיר קוזי", phone: "052-558-5956", seats: 1, rsvp: "pending" },
    { id: 2, name: "שיי-לי מדמוני", phone: "052-538-1648", seats: 1, rsvp: "pending" },
    { id: 3, name: "מור דוידי", phone: "050-216-9499", seats: 1, rsvp: "pending" },
    { id: 4, name: "שי ושקד אלעזרי", phone: "050-6970046 / 054-5666710", seats: 2, rsvp: "pending" },
    { id: 5, name: "נריה ושילת בחור", phone: "", seats: 2, rsvp: "pending" },
    { id: 6, name: "אתי וקובי נעים", phone: "053-53338930", seats: 1, rsvp: "pending" },
    { id: 7, name: "אורטל אלעזר(הבת של עופרה)", phone: "", seats: 1, rsvp: "pending" },
    { id: 8, name: "מנשה בן ברוך", phone: "", seats: 1, rsvp: "pending" },
  ];

  // תמונת מצב מלאה בענן (עם כל המוזמנים ו-7 עדכונים):
  const fullCloudRows = [
    { name: "אופיר קוזי", phone: "052-558-5956", invited: 1, rsvp: "confirmed", attendingCount: 1, hasResponse: true, rawStatus: "confirmed" },
    { name: "שיי-לי מדמוני", phone: "052-538-1648", invited: 1, rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" },
    { name: "מור דוידי", phone: "050-216-9499", invited: 1, rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering" },
    { name: "שי ושקד אלעזרי", phone: "050-697-0046", invited: 2, rsvp: "confirmed", attendingCount: 2, hasResponse: true, rawStatus: "confirmed" },
    { name: "נריה ושילת בחור", phone: "052-279-8717", invited: 2, rsvp: "confirmed", attendingCount: 2, hasResponse: true, rawStatus: "confirmed" },
    { name: "אתי וקובי נעים", phone: "053-533-8930", invited: 1, rsvp: "confirmed", attendingCount: 1, hasResponse: true, rawStatus: "confirmed" },
    { name: "אורטל אלעזר", phone: "", invited: 1, rsvp: "confirmed", attendingCount: 1, hasResponse: true, rawStatus: "confirmed" },
    { name: "מנשה בן ברוך", phone: "", invited: 1, rsvp: "pending", attendingCount: 0, hasResponse: false, rawStatus: "unanswered" },
  ];

  // משיכה חלקית/מסוננת מהתוסף (למשל 95 הזמנות מתוך 538, שמכילה רק 3 מתוך 7 העדכונים):
  const partialExtensionRows = [
    { name: "אופיר קוזי", phone: "052-558-5956", invited: 1, rsvp: "confirmed", attendingCount: 1, hasResponse: true, rawStatus: "confirmed" },
    { name: "שיי-לי מדמוני", phone: "052-538-1648", invited: 1, rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" },
    { name: "מור דוידי", phone: "050-216-9499", invited: 1, rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering" },
  ];

  // ללא מיזוג, המשיכה החלקית הייתה מציגה רק 3 עדכונים:
  assert.equal(reconcileIplan({ guests, rows: partialExtensionRows }).updates.length, 3);

  // עם mergeIplanRows (בשני הכיוונים: ענן כבסיס ותוסף כעדכון, או להפך), כל 8 השורות וכל 7 העדכונים נשמרים במלואם!
  const merged = mergeIplanRows(fullCloudRows, partialExtensionRows);
  assert.equal(merged.length, 8);
  const reconciled = reconcileIplan({ guests, rows: merged });
  assert.equal(reconciled.updates.length, 7);
});

await check("Reset in iPlan (answered -> unanswered) returns an iPlan-sourced guest to 'pending', but protects manual local statuses", () => {
  const guests = [
    // הסטטוס הגיע מ-iPlan (מופיע ביומן הפעילות) ואז אופס ב-iPlan
    { id: 1, name: "דנה כהן", phone: "050-1111111", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    // אופס ב-iPlan מ"מתלבטים"
    { id: 2, name: "יוסי לוי", phone: "050-2222222", seats: 1, rsvp: "maybe", attendingCount: 0 },
    // סטטוס שהוזן ידנית אצלנו (לא דרך iPlan) — מוגן
    { id: 3, name: "רונית אברהם", phone: "050-3333333", seats: 1, rsvp: "confirmed", attendingCount: 1 },
    // הגיע מ-iPlan כ"אישרו", אבל אחר כך שונה אצלנו ידנית ל"לא מגיעים" — מוגן
    { id: 4, name: "משה דוד", phone: "050-4444444", seats: 1, rsvp: "declined", attendingCount: 0 },
  ];
  const activity = [
    { at: "2026-10-20T10:00:00Z", changes: [{ guestId: 1, toRsvp: "confirmed" }, { guestId: 4, toRsvp: "confirmed" }] },
    { at: "2026-10-21T10:00:00Z", changes: [{ guestId: 2, toRsvp: "maybe" }] },
  ];
  const unanswered = (name, phone) => ({
    name, phone, invited: 1, rsvp: "pending", attendingCount: 0, hasResponse: false, rawStatus: "unanswered",
  });
  const rows = [
    unanswered("דנה כהן", "050-1111111"),
    unanswered("יוסי לוי", "050-2222222"),
    unanswered("רונית אברהם", "050-3333333"),
    unanswered("משה דוד", "050-4444444"),
  ];

  const managed = buildIplanManagedRsvpMap(activity);
  const result = reconcileIplan({ guests, rows, iplanManagedRsvp: managed });
  assert.deepEqual(result.updates.map((u) => u.guestId).sort(), [1, 2]);
  for (const u of result.updates) {
    assert.equal(u.toRsvp, "pending");
    assert.equal(u.toAttendingCount, 0);
    assert.equal(u.isReset, true);
  }
  assert.deepEqual(result.unansweredLocals.map((u) => u.guestId).sort(), [3, 4]);

  // החלת האיפוס מחזירה ל"ממתין" ומעדכנת רק rsvp + attendingCount
  const { nextGuests, changes } = applyIplanUpdates(guests, result.updates);
  assert.equal(changes.length, 2);
  assert.equal(nextGuests[0].rsvp, "pending");
  assert.equal(nextGuests[0].attendingCount, 0);
  assert.equal(nextGuests[0].name, "דנה כהן");
  assert.equal(nextGuests[2].rsvp, "confirmed");
});

await check("mergeIplanRows lets a newer unanswered row override an older answered row (so iPlan resets propagate)", () => {
  const older = [{ name: "דנה כהן", phone: "050-1111111", invited: 2, rsvp: "confirmed", attendingCount: 2, hasResponse: true, rawStatus: "confirmed" }];
  const newer = [{ name: "דנה כהן", phone: "050-1111111", invited: 2, rsvp: "pending", attendingCount: 0, hasResponse: false, rawStatus: "unanswered" }];
  const merged = mergeIplanRows(older, newer);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].rsvp, "pending");
  assert.equal(merged[0].hasResponse, false);
});

await check("dominantRsvp: any confirmed wins, then maybe, then declined; attendingCount is the confirmed count only", () => {
  assert.deepEqual(dominantRsvp({ confirmed: 1, maybe: 1, declined: 0 }), { rsvp: "confirmed", attendingCount: 1, split: true });
  assert.deepEqual(dominantRsvp({ confirmed: 1, maybe: 0, declined: 2 }), { rsvp: "confirmed", attendingCount: 1, split: true });
  assert.deepEqual(dominantRsvp({ confirmed: 0, maybe: 1, declined: 1 }), { rsvp: "maybe", attendingCount: 0, split: true });
  assert.deepEqual(dominantRsvp({ confirmed: 0, maybe: 0, declined: 3 }), { rsvp: "declined", attendingCount: 0, split: false });
  assert.deepEqual(dominantRsvp({ confirmed: 2, maybe: 0, declined: 0 }), { rsvp: "confirmed", attendingCount: 2, split: false });
  assert.equal(dominantRsvp({ confirmed: 0, maybe: 0, declined: 0 }), null);
  assert.equal(dominantRsvp(null), null);
});

await check("splitRsvpNote writes a Hebrew summary with correct singular/plural forms", () => {
  assert.equal(splitRsvpNote({ confirmed: 1, maybe: 1, declined: 0 }), "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט");
  assert.equal(splitRsvpNote({ confirmed: 2, maybe: 0, declined: 1 }), "⚠️ פיצול אישורים: 2 מגיעים, 1 לא מגיע");
  assert.equal(splitRsvpNote({ confirmed: 0, maybe: 2, declined: 3 }), "⚠️ פיצול אישורים: 2 מתלבטים, 3 לא מגיעים");
  assert.equal(splitRsvpNote({ confirmed: 2, maybe: 0, declined: 0 }), "");
});

await check("withSplitRsvpNote prepends once, replaces on re-sync, keeps other notes and removes itself when resolved", () => {
  const first = withSplitRsvpNote("", "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט");
  assert.equal(first, "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט");
  // Re-syncing the same split must not stack a second copy.
  assert.equal(withSplitRsvpNote(first, "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט"), first);
  // A changed split replaces the old line instead of adding another.
  const withOther = `${first}\nלבדוק הסעה`;
  assert.equal(
    withSplitRsvpNote(withOther, "⚠️ פיצול אישורים: 2 מגיעים, 1 לא מגיע"),
    "⚠️ פיצול אישורים: 2 מגיעים, 1 לא מגיע\nלבדוק הסעה"
  );
  // Once everyone answered the same way the warning disappears, other notes stay.
  assert.equal(withSplitRsvpNote(withOther, ""), "לבדוק הסעה");
  assert.equal(isSplitRsvp({ iplanNotes: first }), true);
  assert.equal(isSplitRsvp({ iplanNotes: "לבדוק הסעה" }), false);
  assert.equal(isSplitRsvp({}), false);
});

await check("parseRsvpBreakdownText reads iPlan's per-status count pairs from a table cell", () => {
  assert.deepEqual(parseRsvpBreakdownText("1 מגיעים 1 לא החליטו"), { confirmed: 1, maybe: 1, declined: 0 });
  assert.deepEqual(parseRsvpBreakdownText("2 מגיעים"), { confirmed: 2, maybe: 0, declined: 0 });
  assert.deepEqual(parseRsvpBreakdownText("1 מגיעים 2 לא מגיעים"), { confirmed: 1, maybe: 0, declined: 2 });
  assert.deepEqual(parseRsvpBreakdownText("3 מתלבטים"), { confirmed: 0, maybe: 3, declined: 0 });
  // "לא מגיעים" must never be counted as "מגיעים".
  assert.deepEqual(parseRsvpBreakdownText("2 לא מגיעים"), { confirmed: 0, maybe: 0, declined: 2 });
  assert.equal(parseRsvpBreakdownText(""), null);
  assert.equal(parseRsvpBreakdownText("ללא מענה"), null);
});

await check("split export row (1 confirmed + 1 maybe) is CONFIRMED with attendingCount 1 — not maybe", () => {
  const matrix = [
    ["הזמנה לכבוד", "מס' אורחים שהוזמנו", "סלולרי", "אישרו שיגיעו", "מתלבטים"],
    ["שחר דלל", "2", "054-482-6052", "1", "1"],
  ];
  const [row] = parseIplanSheetRows(matrix);
  assert.equal(row.rsvp, "confirmed");
  assert.equal(row.attendingCount, 1);
  assert.deepEqual(row.breakdown, { confirmed: 1, maybe: 1, declined: 0 });
});

await check("reconcileIplan marks a split update, sets confirmed/1 and carries the split note", () => {
  const guests = [{ id: 501, name: "שחר דלל", phone: "054-482-6052", seats: 2, rsvp: "pending", attendingCount: null }];
  const rows = [{ name: "שחר דלל", phone: "0544826052", invited: 2, breakdown: { confirmed: 1, maybe: 1, declined: 0 } }];
  const result = reconcileIplan({ guests, rows });
  assert.equal(result.updates.length, 1);
  const u = result.updates[0];
  assert.equal(u.toRsvp, "confirmed");
  assert.equal(u.toAttendingCount, 1);
  assert.equal(u.isSplitRsvp, true);
  assert.equal(u.toIplanNotes, "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט");
});

await check("a breakdown always overrides a stale resolved rsvp sent by an older extension", () => {
  const guests = [{ id: 502, name: "שחר דלל", phone: "054-482-6052", seats: 2, rsvp: "pending" }];
  // The extension used to resolve this split to "maybe"; the breakdown is the truth.
  const rows = [{
    name: "שחר דלל", phone: "0544826052", invited: 2,
    rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering",
    breakdown: { confirmed: 1, maybe: 1, declined: 0 },
  }];
  const u = reconcileIplan({ guests, rows }).updates[0];
  assert.equal(u.toRsvp, "confirmed");
  assert.equal(u.toAttendingCount, 1);
});

await check("an unchanged status whose split note changed is still offered as an update", () => {
  const guests = [{ id: 503, name: "שחר דלל", phone: "054-482-6052", seats: 3, rsvp: "confirmed", attendingCount: 1, iplanNotes: "" }];
  const rows = [{ name: "שחר דלל", phone: "0544826052", invited: 3, breakdown: { confirmed: 1, maybe: 2, declined: 0 } }];
  const result = reconcileIplan({ guests, rows });
  assert.equal(result.updates.length, 1);
  assert.equal(result.updates[0].toIplanNotes, "⚠️ פיצול אישורים: 1 מגיע, 2 מתלבטים");
});

await check("a fully resolved family clears the split note and leaves an identical guest unchanged", () => {
  const note = "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט";
  const resolving = reconcileIplan({
    guests: [{ id: 504, name: "שחר דלל", phone: "054-482-6052", seats: 2, rsvp: "confirmed", attendingCount: 1, iplanNotes: note }],
    rows: [{ name: "שחר דלל", phone: "0544826052", invited: 2, breakdown: { confirmed: 2, maybe: 0, declined: 0 } }],
  });
  assert.equal(resolving.updates.length, 1);
  assert.equal(resolving.updates[0].toAttendingCount, 2);
  assert.equal(resolving.updates[0].toIplanNotes, "");
  assert.equal(resolving.updates[0].isSplitRsvp, false);

  const settled = reconcileIplan({
    guests: [{ id: 505, name: "שחר דלל", phone: "054-482-6052", seats: 2, rsvp: "confirmed", attendingCount: 1, iplanNotes: note }],
    rows: [{ name: "שחר דלל", phone: "0544826052", invited: 2, breakdown: { confirmed: 1, maybe: 1, declined: 0 } }],
  });
  assert.equal(settled.updates.length, 0);
  assert.equal(settled.unchangedCount, 1);
});

await check("applyIplanUpdates writes iplanNotes for split updates and still never touches the manual note (mention)", () => {
  const guest = { id: 506, name: "שחר דלל", phone: "054-482-6052", seats: 2, mention: "הערה ידנית שלנו", rsvp: "pending", attendingCount: null };
  const { nextGuests, changes } = applyIplanUpdates([guest], [{
    guestId: 506, toRsvp: "confirmed", toAttendingCount: 1, toIplanNotes: "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט",
  }]);
  assert.equal(changes.length, 1);
  assert.equal(nextGuests[0].rsvp, "confirmed");
  assert.equal(nextGuests[0].attendingCount, 1);
  assert.equal(nextGuests[0].iplanNotes, "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט");
  assert.equal(nextGuests[0].mention, "הערה ידנית שלנו");
  assert.equal(changes[0].toIplanNotes, "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט");
});

await check("mergeIplanRows keeps the newest breakdown when a later sync overlays the row", () => {
  const older = [{ name: "שחר דלל", phone: "0544826052", invited: 2, breakdown: { confirmed: 0, maybe: 2, declined: 0 } }];
  const newer = [{ name: "שחר דלל", phone: "0544826052", invited: 2, breakdown: { confirmed: 1, maybe: 1, declined: 0 } }];
  const [merged] = mergeIplanRows(older, newer);
  assert.deepEqual(merged.breakdown, { confirmed: 1, maybe: 1, declined: 0 });
  assert.equal(merged.rsvp, "confirmed");
});

await check("reconcileIplan & applyIplanUpdates allow attendingCount greater than guest seats (e.g. 2 seats -> 4 confirmed) without modifying seats", () => {
  const guests = [
    {
      id: 601,
      name: "משפחת מור",
      phone: "050-601-0001",
      seats: 2,
      category: "חברים",
      mention: "הזמנה לזוג",
      rsvp: "pending",
      attendingCount: null,
      gift: 400,
    },
    {
      id: 602,
      name: "כבר אושרו 2 ועכשיו 4",
      phone: "050-601-0002",
      seats: 2,
      rsvp: "confirmed",
      attendingCount: 2,
    },
    {
      id: 603,
      name: "כבר עודכנו ל-4 ללא שינוי",
      phone: "050-601-0003",
      seats: 2,
      rsvp: "confirmed",
      attendingCount: 4,
    },
    {
      id: 604,
      name: "יורדים מ-4 ל-3 (עדיין מעל הכיסאות)",
      phone: "050-601-0004",
      seats: 2,
      rsvp: "confirmed",
      attendingCount: 4,
    },
    {
      id: 605,
      name: "פיצול מעל הכיסאות",
      phone: "050-601-0005",
      seats: 2,
      rsvp: "pending",
      attendingCount: null,
    },
  ];

  const rows = [
    { name: "משפחת מור", phone: "0506010001", invited: 2, confirmed: "4" },
    { name: "כבר אושרו 2 ועכשיו 4", phone: "0506010002", invited: 2, confirmed: "4" },
    { name: "כבר עודכנו ל-4 ללא שינוי", phone: "0506010003", invited: 2, confirmed: "4" },
    { name: "יורדים מ-4 ל-3 (עדיין מעל הכיסאות)", phone: "0506010004", invited: 2, confirmed: "3" },
    { name: "פיצול מעל הכיסאות", phone: "0506010005", invited: 2, breakdown: { confirmed: 3, maybe: 1, declined: 0 } },
  ];

  const result = reconcileIplan({ guests, rows });
  // 603 is already confirmed with 4 -> must be unchanged (no repeated notification loop)
  assert.equal(result.unchangedCount, 1);
  assert.equal(result.updates.length, 4);

  const u601 = result.updates.find((u) => u.guestId === 601);
  assert.equal(u601.toRsvp, "confirmed");
  assert.equal(u601.toAttendingCount, 4);
  assert.equal(u601.seats, 2);

  const u602 = result.updates.find((u) => u.guestId === 602);
  assert.equal(u602.fromAttendingCount, 2);
  assert.equal(u602.toAttendingCount, 4);

  const u604 = result.updates.find((u) => u.guestId === 604);
  assert.equal(u604.fromAttendingCount, 4);
  assert.equal(u604.toAttendingCount, 3);

  const u605 = result.updates.find((u) => u.guestId === 605);
  assert.equal(u605.toRsvp, "confirmed");
  assert.equal(u605.toAttendingCount, 3);
  assert.equal(u605.toIplanNotes, "⚠️ פיצול אישורים: 3 מגיעים, 1 מתלבט");

  const { nextGuests, changes } = applyIplanUpdates(guests, result.updates);
  assert.equal(changes.length, 4);

  const g601 = nextGuests.find((g) => g.id === 601);
  assert.equal(g601.rsvp, "confirmed");
  assert.equal(g601.attendingCount, 4);
  assert.equal(g601.seats, 2);
  assert.equal(g601.mention, "הזמנה לזוג");
  assert.equal(g601.gift, 400);

  const g602 = nextGuests.find((g) => g.id === 602);
  assert.equal(g602.attendingCount, 4);
  assert.equal(g602.seats, 2);

  const g604 = nextGuests.find((g) => g.id === 604);
  assert.equal(g604.attendingCount, 3);
  assert.equal(g604.seats, 2);

  // Re-running reconcileIplan after applying must produce 0 updates (fully idempotent)
  const afterApply = reconcileIplan({ guests: nextGuests, rows });
  assert.equal(afterApply.updates.length, 0);
  assert.equal(afterApply.unchangedCount, 5);

  // Resetting a guest with attendingCount > seats back to unanswered must still work
  const managed = buildIplanManagedRsvpMap([
    { at: "2026-11-29T10:00:00.000Z", changes: [{ guestId: 601, toRsvp: "confirmed" }] },
  ]);
  const resetResult = reconcileIplan({
    guests: [g601],
    rows: [{ name: "משפחת מור", phone: "0506010001", invited: 2, rsvp: "pending", attendingCount: 0, hasResponse: false, rawStatus: "unanswered" }],
    iplanManagedRsvp: managed,
  });
  assert.equal(resetResult.updates.length, 1);
  assert.equal(resetResult.updates[0].isReset, true);
  assert.equal(resetResult.updates[0].fromAttendingCount, 4);
  assert.equal(resetResult.updates[0].toRsvp, "pending");
  assert.equal(resetResult.updates[0].toAttendingCount, 0);
});

await check("reconcileIplan lists guests missing from iPlan and seat counts that differ from iPlan", () => {
  const guests = [
    { id: 1, name: "הילה אלון", phone: "050-111-0001", seats: 1, rsvp: "confirmed", attendingCount: 1 },
    { id: 2, name: "זוג תואם", phone: "050-111-0002", seats: 2, rsvp: "pending" },
    { id: 3, name: "רק אצלנו", phone: "050-111-0003", seats: 1, rsvp: "pending" },
  ];
  const rows = [
    { name: "הילה אלון", phone: "0501110001", invited: 4, rsvp: "confirmed", attendingCount: 1, hasResponse: true },
    { name: "זוג תואם", phone: "0501110002", invited: 2, rsvp: "pending", attendingCount: 0, hasResponse: false },
  ];
  const result = reconcileIplan({ guests, rows });
  assert.deepEqual(result.seatMismatches.map((m) => [m.guestId, m.ourSeats, m.iplanInvited]), [[1, 1, 4]]);
  assert.deepEqual(result.missingInIplan.map((g) => g.id), [3]);
});

await check("computeGuestRsvpTotals counts split RSVP maybe seats under maybePeople instead of declinedPeople", () => {
  const guests = [
    { id: 1, name: "קרן וקובי כהן", seats: 2, rsvp: "confirmed", attendingCount: 1, iplanNotes: "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט" },
    { id: 2, name: "זוג חלקי", seats: 2, rsvp: "confirmed", attendingCount: 1, iplanNotes: "" },
    { id: 3, name: "מתלבט רגיל", seats: 2, rsvp: "maybe" },
    { id: 4, name: "לא מגיעים", seats: 3, rsvp: "declined" },
    { id: 5, name: "ממתינים", seats: 1, rsvp: "pending" },
  ];
  const t = computeGuestRsvpTotals(guests);
  assert.equal(t.confirmedPeople, 2);
  assert.equal(t.maybePeople, 3); // 2 regular + 1 split
  assert.equal(t.declinedPeople, 4); // 3 declined + 1 from partial non-split
  assert.equal(t.pendingPeople, 1);
  assert.equal(t.totalSeats, 10);
});

await check("auditRsvpParity detects exact match and reports all discrepancy types with exact deltas", () => {
  const exactGuests = [
    { id: 1, name: "קרן וקובי כהן", phone: "050-111-1111", seats: 2, rsvp: "confirmed", attendingCount: 1, iplanNotes: "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט" },
    { id: 2, name: "ממתין", phone: "050-222-2222", seats: 1, rsvp: "pending" },
  ];
  const exactRows = [
    { name: "קרן וקובי כהן", phone: "0501111111", invited: 2, rsvp: "confirmed", attendingCount: 1, hasResponse: true, breakdown: { confirmed: 1, maybe: 1, declined: 0 } },
    { name: "ממתין", phone: "0502222222", invited: 1, rsvp: "pending", attendingCount: 0, hasResponse: false },
  ];
  const exactAudit = auditRsvpParity({ guests: exactGuests, rows: exactRows });
  assert.equal(exactAudit.exactMatch, true);
  assert.equal(exactAudit.totalIssues, 0);
  assert.equal(exactAudit.splitGuests.length, 1);
  assert.equal(exactAudit.deltas.confirmed, 0);
  assert.equal(exactAudit.deltas.maybe, 0);
  assert.equal(exactAudit.deltas.declined, 0);
  assert.equal(exactAudit.deltas.pending, 0);

  const driftGuests = [
    ...exactGuests,
    { id: 3, name: "רק אצלנו מאושר", phone: "050-333-3333", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 4, name: "עדכון ממתין", phone: "050-444-4444", seats: 2, rsvp: "pending" },
    { id: 5, name: "ידני אצלנו", phone: "050-555-5555", seats: 1, rsvp: "declined" },
  ];
  const driftRows = [
    ...exactRows,
    { name: "עדכון ממתין", phone: "0504444444", invited: 3, rsvp: "confirmed", attendingCount: 2, hasResponse: true },
    { name: "ידני אצלנו", phone: "0505555555", invited: 1, rsvp: "pending", attendingCount: 0, hasResponse: false },
    { name: "רק ב-iPlan", phone: "0509999999", invited: 2, rsvp: "maybe", attendingCount: 0, hasResponse: true },
  ];
  const driftAudit = auditRsvpParity({ guests: driftGuests, rows: driftRows });
  assert.equal(driftAudit.exactMatch, false);
  assert.equal(driftAudit.onlyInOurs.length, 1);
  assert.equal(driftAudit.onlyInOurs[0].name, "רק אצלנו מאושר");
  assert.equal(driftAudit.onlyInIplan.length, 1);
  assert.equal(driftAudit.onlyInIplan[0].invited, 2);
  assert.equal(driftAudit.seatMismatches.length, 1);
  assert.equal(driftAudit.statusDiffs.length, 2);
  assert.equal(driftAudit.deltas.confirmed, 0); // +2 onlyInOurs vs -2 pending update
  assert.equal(driftAudit.deltas.maybe, -2);
  assert.equal(driftAudit.deltas.declined, 0); // +1 ידני אצלנו vs -1 partial decline (2/3) on עדכון ממתין
  assert.equal(driftAudit.deltas.pending, 1); // +2 עדכון ממתין vs -1 ידני אצלנו
  assert.equal(computeIplanRsvpTotals(driftRows).maybePeople, 3);
});

await check("two-pass reconcileIplan matches ALL phones first so row order never creates duplicate-name ambiguity", () => {
  const guests = [
    { id: 1, name: "דני כהן", phone: "050-111-1111", seats: 2, rsvp: "pending" },
    { id: 2, name: "דני כהן", phone: "", seats: 1, rsvp: "pending" },
  ];
  // Phone-less row intentionally placed FIRST in iPlan rows
  const rows = [
    { name: "דני כהן", phone: "", invited: 1, rsvp: "confirmed", attendingCount: 1, hasResponse: true },
    { name: "דני כהן", phone: "0501111111", invited: 2, rsvp: "declined", attendingCount: 0, hasResponse: true },
  ];
  const result = reconcileIplan({ guests, rows });
  assert.equal(result.ambiguous.length, 0);
  assert.equal(result.unmatched.length, 0);
  assert.equal(result.missingInIplan.length, 0);
  assert.equal(result.matchedCount, 2);
  const byId = Object.fromEntries(result.updates.map((u) => [u.guestId, u]));
  assert.equal(byId[1].toRsvp, "declined");
  assert.equal(byId[2].toRsvp, "confirmed");
  assert.equal(byId[2].toAttendingCount, 1);
});

await check("two-pass reconcileIplan falls back to unique name and name-without-parens when phone differs or is missing", () => {
  const guests = [
    { id: 10, name: "אורטל אלעזר (הבת של עופרה)", phone: "052-000-0000", seats: 2, rsvp: "pending" },
    { id: 11, name: "רועי לוי", phone: "", seats: 1, rsvp: "pending" },
  ];
  const rows = [
    { name: "אורטל אלעזר", phone: "054-999-9999", invited: 2, rsvp: "confirmed", attendingCount: 2, hasResponse: true },
    { name: "רועי לוי", phone: "", invited: 1, rsvp: "maybe", attendingCount: 0, hasResponse: true },
  ];
  const result = reconcileIplan({ guests, rows });
  assert.equal(result.matchedCount, 2);
  assert.equal(result.unmatched.length, 0);
  assert.equal(result.missingInIplan.length, 0);
  const byId = Object.fromEntries(result.updates.map((u) => [u.guestId, u]));
  assert.equal(byId[10].toRsvp, "confirmed");
  assert.equal(byId[11].toRsvp, "maybe");
});

console.log(`\niPlan checks: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

