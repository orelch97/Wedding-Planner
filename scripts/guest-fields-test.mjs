// scripts/guest-fields-test.mjs — couple-defined guest fields: config, values, Firestore mapping, Excel, import, backup.
// Run: npm run test:fields

import {
  BUILTIN_GUEST_FIELDS,
  normalizeGuestFields,
  activeGuestFields,
  newCustomFieldKey,
  guestFieldValue,
  withGuestFieldValue,
  guestHasField,
  sanitizeCustomValues,
} from "../src/lib/guestFields.js";
import { ENTITIES } from "../src/lib/entityMap.js";
import { buildSheets, validateBackupPayload } from "../src/lib/excelExport.js";
import { rowsToGuests } from "../src/lib/guestImport.js";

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

console.log("\nGuest fields\n");

// Config normalization
const empty = normalizeGuestFields(null);
check("default config lists every built-in, all shown", empty.fields.length === BUILTIN_GUEST_FIELDS.length && empty.fields.every((f) => f.builtin && !f.hidden));
const config = normalizeGuestFields({
  fields: [
    { key: "glatt", hidden: true },
    { key: "c_vegan01", label: "  טבעוני  ", type: "bool" },
    { key: "c_kids001", label: "מספר ילדים", type: "number" },
    { key: "c_vegan01", label: "duplicate", type: "bool" },
    { key: "c_bad", label: "short key", type: "bool" },
    { key: "c_nolabel1", label: "   ", type: "bool" },
    { key: "c_weird001", label: "x", type: "text" },
    { key: "c_gone0001", label: "ישן", type: "bool", deleted: true },
    "garbage",
  ],
});
const byKey = Object.fromEntries(config.fields.map((f) => [f.key, f]));
check("built-in hidden flag is kept", byKey.glatt.hidden === true);
check("custom label is trimmed", byKey.c_vegan01?.label === "טבעוני");
check("duplicate keys keep the first definition", config.fields.filter((f) => f.key === "c_vegan01").length === 1);
check("invalid keys, empty labels and unknown types are dropped", !byKey.c_bad && !byKey.c_nolabel1 && !byKey.c_weird001);
check("deleted custom fields are kept for restore", byKey.c_gone0001?.deleted === true);
const active = activeGuestFields(config).map((f) => f.key);
check("active fields exclude hidden and deleted", !active.includes("glatt") && !active.includes("c_gone0001") && active.includes("c_kids001"));
const key = newCustomFieldKey(config.fields);
check("new keys are unique and valid", /^c_[a-z0-9]{4,16}$/.test(key) && !byKey[key]);

// Values
const vegan = byKey.c_vegan01;
const kids = byKey.c_kids001;
const glatt = byKey.glatt;
let guest = { id: 1, name: "דנה", seats: 3, glatt: false };
guest = withGuestFieldValue(guest, vegan, true);
guest = withGuestFieldValue(guest, kids, "2.6");
guest = withGuestFieldValue(guest, glatt, true);
check("custom yes/no and number are stored under custom", guest.custom.c_vegan01 === true && guest.custom.c_kids001 === 3);
check("built-in values stay on the guest", guest.glatt === true && !("glatt" in guest.custom));
check("reading values", guestFieldValue(guest, vegan) === true && guestFieldValue(guest, kids) === 3 && guestHasField(guest, kids));
const cleared = withGuestFieldValue(withGuestFieldValue(guest, vegan, false), kids, 0);
check("false and zero remove the stored value", !("c_vegan01" in cleared.custom) && !("c_kids001" in cleared.custom));
check("sanitize keeps only valid entries", JSON.stringify(sanitizeCustomValues({ c_vegan01: true, c_kids001: 2, c_x: true, c_neg00001: -1, c_str00001: "yes", other: true })) === JSON.stringify({ c_vegan01: true, c_kids001: 2 }));

// Firestore mapping
const roundTrip = ENTITIES.guests.fromDoc(ENTITIES.guests.toDoc({ ...guest, custom: { ...guest.custom, bogus: true } }));
check("custom values survive the Firestore round trip", roundTrip.custom.c_vegan01 === true && roundTrip.custom.c_kids001 === 3 && !("bogus" in roundTrip.custom));
check("guests without custom values load with an empty map", JSON.stringify(ENTITIES.guests.fromDoc({ id: 2, name: "x" }).custom) === "{}");

// Excel
const guests = [guest, { id: 2, name: "אבי", seats: 1 }];
const legacySheet = buildSheets({ guests }).find((s) => s.name === "מוזמנים");
check("without a config every built-in column is exported", ["glatt", "drinkers", "probablyComing", "considering"].every((k) => legacySheet.columns.some((c) => c.key === k)));
const sheet = buildSheets({ guests, guestFields: config }).find((s) => s.name === "מוזמנים");
const headers = sheet.columns.map((c) => c.header);
check("hidden built-in column is left out", !sheet.columns.some((c) => c.key === "glatt"));
check("custom columns use the field names", headers.includes("טבעוני") && headers.includes("מספר ילדים") && !headers.includes("ישן"));
check("custom values are exported", sheet.rows[0].c_vegan01 === "כן" && sheet.rows[0].c_kids001 === 3 && sheet.rows[1].c_vegan01 !== "כן");

// Import
const imported = rowsToGuests(
  [
    ["שם", "נייד", "טבעוני", "מספר ילדים", "גלאט"],
    ["רות", "0501234567", "כן", "2", "כן"],
    ["גיל", "0507654321", "", "0", ""],
  ],
  { customFields: [vegan, kids] }
);
check("import maps custom columns by exact name", imported.guests[0].custom?.c_vegan01 === true && imported.guests[0].custom?.c_kids001 === 2);
check("import leaves empty custom values out", JSON.stringify(imported.guests[1].custom) === "{}");
check("built-in columns still import", imported.guests[0].glatt === true);
const noFields = rowsToGuests([["שם", "טבעוני"], ["רות", "כן"]]);
check("without custom fields the extra column is ignored", noFields.guests[0].custom === undefined);
const source = { key: "c_source01", label: "מקור ההזמנה", type: "bool" };
const reserved = rowsToGuests([["שם", "נייד", "מקור ההזמנה"], ["רות", "0501111111", "כן"]], { customFields: [source] });
check("a custom column wins over a built-in partial alias", reserved.guests[0].custom?.c_source01 === true && reserved.guests[0].source === "");
const quoted = { key: "c_quote001", label: 'חברים, "קרובים"', type: "bool" };
const quotedImport = rowsToGuests([["שם", "נייד", quoted.label], ["רות", "0501111111", "כן"]], { customFields: [quoted] });
check("labels with commas and quotes still match on import", quotedImport.guests[0].custom?.c_quote001 === true);

// Many deleted fields never crowd out live ones.
const crowded = normalizeGuestFields({ fields: [
  ...Array.from({ length: 40 }, (_, i) => ({ key: `c_old${String(i).padStart(4, "0")}`, label: `ישן ${i}`, type: "bool", deleted: true })),
  { key: "c_live0001", label: "פעיל", type: "bool" },
] });
check("live fields survive a long deleted history", crowded.fields.some((f) => f.key === "c_live0001") && crowded.fields.filter((f) => f.deleted).length === 24);

// Backup
const payload = { app: "wedding-planner", version: 3, guests, settings: { guestFields: config } };
check("backup with guestFields validates", validateBackupPayload(payload));
check("backup with a malformed guestFields is rejected", !validateBackupPayload({ ...payload, settings: { guestFields: "bad" } }));

console.log(`\nGuest fields: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
