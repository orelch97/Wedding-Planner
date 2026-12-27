// scripts/gift-status-test.mjs — who gave a gift, who didn't, and when "didn't give" is shown.
// Run: npm run test:gifts

import { giftTrackingStarted, guestGiftStatus, giftTotals, giftStatusLabel } from "../src/lib/giftStatus.js";
import { buildSheets } from "../src/lib/excelExport.js";

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } else {
    failed++;
    console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? `  — ${detail}` : ""}`);
  }
}

console.log("\nGift status\n");

// From the wedding day on
const wedding = new Date(2027, 0, 6, 19, 0, 0);
check("not started before the wedding day", !giftTrackingStarted(wedding, new Date(2027, 0, 5, 23, 59)));
check("started from the start of the wedding day", giftTrackingStarted(wedding, new Date(2027, 0, 6, 0, 0)));
check("started after the wedding", giftTrackingStarted(wedding, new Date(2027, 2, 1)));
check("accepts a YYYY-MM-DD date", giftTrackingStarted("2027-01-06", new Date(2027, 0, 6, 8)));
check("without a date it never starts", !giftTrackingStarted(null, new Date(2030, 0, 1)));
check("an invalid date never starts", !giftTrackingStarted("not a date", new Date(2030, 0, 1)));

// Per-guest status
const confirmed = { rsvp: "confirmed", seats: 2, attendingCount: null, gift: 0 };
check("confirmed without a gift: nothing before the wedding day", guestGiftStatus(confirmed, false) === null);
check("confirmed without a gift: missing from the wedding day", guestGiftStatus(confirmed, true) === "missing");
check("confirmed with a gift: given", guestGiftStatus({ ...confirmed, gift: 500 }, false) === "given");
check("declined with a gift: given", guestGiftStatus({ ...confirmed, rsvp: "declined", gift: 300 }, true) === "given");
check("pending with a gift: given", guestGiftStatus({ ...confirmed, rsvp: "pending", gift: 300 }, false) === "given");
check("maybe with a gift: given", guestGiftStatus({ ...confirmed, rsvp: "maybe", gift: 250 }, true) === "given");
check("declined without a gift: never missing", guestGiftStatus({ ...confirmed, rsvp: "declined" }, true) === null);
check("pending without a gift: never missing", guestGiftStatus({ ...confirmed, rsvp: "pending" }, true) === null);
check("maybe without a gift: never missing", guestGiftStatus({ ...confirmed, rsvp: "maybe" }, true) === null);
check("confirmed with 0 coming: not expected", guestGiftStatus({ ...confirmed, attendingCount: 0 }, true) === null);
check("negative amount is not a gift", guestGiftStatus({ ...confirmed, gift: -50 }, true) === "missing");

// Totals
const list = [
  { ...confirmed, id: 1, gift: 500 },
  { ...confirmed, id: 2 },
  { ...confirmed, id: 3, gift: 800 },
  { ...confirmed, id: 4, rsvp: "declined", gift: 300 },
  { ...confirmed, id: 5, rsvp: "pending" },
  { ...confirmed, id: 6, attendingCount: 0 },
];
const t = giftTotals(list);
check("totals: given counts every gift", t.given === 3, JSON.stringify(t));
check("totals: expected skips declined, pending and 0 coming", t.expected === 3, JSON.stringify(t));
check("totals: expectedGiven and missing", t.expectedGiven === 2 && t.missing === 1, JSON.stringify(t));
check("totals: given without confirming", t.givenNotConfirmed === 1, JSON.stringify(t));

// Export labels
check("label: given", giftStatusLabel({ ...confirmed, gift: 1 }) === "נתנו");
check("label: confirmed without a gift", giftStatusLabel(confirmed) === "לא נתנו");
check("label: not expected", giftStatusLabel({ ...confirmed, rsvp: "pending" }) === "");

// Excel
const sheet = buildSheets({ guests: list }).find((s) => s.name === "מוזמנים");
const statusColumn = sheet?.columns.find((c) => c.key === "giftStatus");
check("Excel has a gift status column", statusColumn?.header === "מצב מתנה");
const statuses = sheet?.rows.map((r) => r.giftStatus).join(",");
check("Excel gift status values", statuses === "נתנו,לא נתנו,נתנו,נתנו,,", statuses);

console.log(`\n${failed === 0 ? "\x1b[32m" : "\x1b[31m"}${passed}/${passed + failed} passed\x1b[0m\n`);
process.exit(failed === 0 ? 0 : 1);
