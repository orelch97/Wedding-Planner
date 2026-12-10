// Emulator-only test of the server-side iPlan sync (fake iPlan responses, no network).
import { createRequire } from "node:module";
import path from "node:path";

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run inside firebase emulators:exec only.");
process.env.IPLAN_SERVER_SYNC_TEST = "1";
const require = createRequire(path.resolve("functions/index.js"));
const functions = require("./index.js");
const { runIplanServerSync } = functions.__test;
const { getFirestore } = require("firebase-admin/firestore");
const XLSX = await import(path.resolve("functions/vendor/xlsx.mjs").replace(/^/, "file:///").replace(/\\/g, "/"));
const db = getFirestore();

let failed = 0;
const check = (label, ok) => { console.log(`${ok ? "PASS" : "FAIL"} ${label}`); if (!ok) failed += 1; };

function exportBytes(rows) {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["", "", "שיוך"],
    ["הזמנה לכבוד", "מס' אורחים שהוזמנו", "צד", "קבוצה", "סלולרי", "טלפון רגיל", "אישרו שיגיעו", "מתלבטים", "לא יגיעו"],
    ...rows,
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, "הזמנות");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xls" }));
}
const invitationsPage = `<html><head><meta name="csrf-param" content="authenticity_token" />
<meta name="csrf-token" content="tok123" /></head><body><div data-config="{&quot;server_params&quot;:{&quot;grid_id&quot;:&quot;grid_1&quot;,&quot;filter_free_text&quot;:&quot;לוי&quot;,&quot;filter_side&quot;:&quot;all&quot;}}"></div></body></html>`;
const posts = [];
const fakeFetch = (bytes, { status = 200, setCookie = [], page = invitationsPage, pageStatus = 200 } = {}) => async (url, init = {}) => {
  const isExport = String(url).endsWith("/export.xls");
  if (isExport) posts.push({ method: init.method, body: String(init.body || "") });
  const body = isExport ? bytes : new TextEncoder().encode(page);
  const code = isExport ? status : pageStatus;
  return {
    status: code,
    ok: code >= 200 && code < 300,
    headers: { getSetCookie: () => (isExport ? setCookie : []) },
    text: async () => new TextDecoder().decode(body),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
  };
};

const env = "test";
const weddingId = `server-sync-${Date.now()}`;
const wedding = db.collection("envs").doc(env).collection("weddings").doc(weddingId);
await wedding.set({ id: weddingId, ownerId: "owner" });
const guest = (id, name, phone, rsvp = "pending") => ({ id, name, phone, seats: 2, rsvp, attendingCount: rsvp === "confirmed" ? 2 : null, revision: 1, deletedAt: null, mention: "keep" });
await wedding.collection("guests").doc("1").set(guest(1, "משפחת לוי", "050-111-2222"));
await wedding.collection("guests").doc("2").set(guest(2, "ידני", "050-333-4444", "declined"));
const sessionRef = wedding.collection("iplan").doc("serverSession");
await sessionRef.set({ cookie: "abc", eventId: "284821", expired: false });

const bytes = exportBytes([
  ["משפחת לוי", 2, "חתן", "משפחה", "0501112222", "", "2", "", ""],
  ["ידני", 2, "כלה", "חברים", "0503334444", "", "2", "", ""],
]);
let status = await runIplanServerSync(env, weddingId, await sessionRef.get(), { fetchImpl: fakeFetch(bytes, { setCookie: ["_production_iplan_app_session=rotated; path=/; HttpOnly"] }) });
check("download succeeds", status.ok === true && status.rowCount === 2);
const sent = new URLSearchParams(posts[0]?.body || "");
check("export is posted with CSRF token and an unfiltered grid", posts[0]?.method === "POST" && sent.get("authenticity_token") === "tok123" && sent.get("grid_id") === "grid_1" && sent.get("filter_free_text") === "" && sent.get("filter_side") === "all");
let snap = await wedding.collection("iplan").doc("snapshot").get();
check("snapshot stored from server", snap.get("rowCount") === 2 && snap.get("source") === "server" && snap.get("serverSync")?.ok === true);
const g1 = (await wedding.collection("guests").doc("1").get()).data();
const g2 = (await wedding.collection("guests").doc("2").get()).data();
check("pending guest confirmed automatically", g1.rsvp === "confirmed" && g1.attendingCount === 2 && g1.mention === "keep");
check("manually declined guest untouched", g2.rsvp === "declined");
const activity = await wedding.collection("activity").get();
check("activity logged as automatic server update", activity.size === 1 && activity.docs[0].get("source") === "iplan-auto" && activity.docs[0].get("byUid") === "server");
check("rotated session cookie saved", (await sessionRef.get()).get("cookie") === "rotated");

status = await runIplanServerSync(env, weddingId, await sessionRef.get(), { fetchImpl: fakeFetch(bytes) });
check("second run applies nothing new", status.ok && status.appliedCount === 0 && (await wedding.collection("activity").get()).size === 1);

status = await runIplanServerSync(env, weddingId, await sessionRef.get(), { fetchImpl: fakeFetch(new Uint8Array([60, 104, 116, 109, 108]), { status: 302 }) });
snap = await wedding.collection("iplan").doc("snapshot").get();
check("expired session reported", status.ok === false && snap.get("serverSync")?.error === "session_expired" && (await sessionRef.get()).get("expired") === true);
check("expired run keeps the last good rows", snap.get("rowCount") === 2);

const htmlLogin = new TextEncoder().encode("<html>sign in</html>");
await sessionRef.update({ expired: false });
status = await runIplanServerSync(env, weddingId, await sessionRef.get(), { fetchImpl: fakeFetch(htmlLogin) });
check("sign-in page instead of spreadsheet counts as expired", status.error === "session_expired");

await sessionRef.update({ expired: false });
status = await runIplanServerSync(env, weddingId, await sessionRef.get(), { fetchImpl: fakeFetch(bytes, { pageStatus: 302 }) });
check("redirect from the invitations page counts as expired", status.error === "session_expired");

await sessionRef.update({ expired: false });
status = await runIplanServerSync(env, weddingId, await sessionRef.get(), { fetchImpl: fakeFetch(bytes, { page: "<html>sign in</html>" }) });
check("invitations page without export form counts as expired", status.error === "session_expired");

process.exit(failed ? 1 : 0);
