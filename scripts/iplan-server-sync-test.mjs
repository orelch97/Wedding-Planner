// Emulator-only test of the server-side iPlan sync (fake iPlan responses, no network).
import { createRequire } from "node:module";
import path from "node:path";

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run inside firebase emulators:exec only.");
process.env.IPLAN_SERVER_SYNC_TEST = "1";
const require = createRequire(path.resolve("functions/index.js"));
const functions = require("./index.js");
const { runIplanServerSync, runIplanSeatingServerSync } = functions.__test;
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

/* --------------------------------------------------------------------------
 *  Server-side iPlan Seating Push Tests (assign, move, remove, whole-table delete, Cloudflare, lock)
 * ----------------------------------------------------------------------- */
const seatWeddingId = `seating-sync-${Date.now()}`;
const seatWedding = db.collection("envs").doc(env).collection("weddings").doc(seatWeddingId);
await seatWedding.set({ id: seatWeddingId, ownerId: "owner" });
await seatWedding.collection("guests").doc("1").set(guest(1, "רשומה א", "050-1000001", "confirmed"));
await seatWedding.collection("guests").doc("2").set(guest(2, "רשומה ב", "050-1000002", "confirmed"));
await seatWedding.collection("guests").doc("3").set(guest(3, "רשומה ג", "050-1000003", "confirmed"));
await seatWedding.collection("tables").doc("10").set({
  id: 10,
  name: "שולחן 5",
  subtitle: "חברים מהצבא 2",
  type: "standard",
  guestIds: [1, 2],
  revision: 1,
  deletedAt: null,
});
await seatWedding.collection("tables").doc("11").set({
  id: 11,
  name: "שולחן 6",
  subtitle: "משפחה",
  type: "standard",
  guestIds: [],
  revision: 1,
  deletedAt: null,
});
const seatSessionRef = seatWedding.collection("iplan").doc("serverSession");
await seatSessionRef.set({ cookie: "seat_cookie_1", eventId: "284821", expired: false });

// Mock iPlan server state: inv1 unseated, inv2 at table 6, inv3 at table 6.
const mockIplanSeating = { inv1: null, inv2: 6, inv3: 6 };
const mockIplanOptioned = { inv1: 0, inv2: 0, inv3: 0 };
const seatingWrites = [];

function buildMockSeatingFetch({ cfBlock = false, rotateCookie = false, rejectPlainSeat = false, hiddenPopupGuest = null } = {}) {
  return async (url, init = {}) => {
    const u = String(url);
    if (cfBlock) {
      return {
        status: 403,
        ok: false,
        headers: {
          get: (k) => (k.toLowerCase() === "cf-mitigated" ? "challenge" : null),
          getSetCookie: () => [],
        },
        text: async () => "<html>Just a moment...</html>",
      };
    }

    const setCookie = rotateCookie ? ["_production_iplan_app_session=seat_cookie_2; path=/; HttpOnly"] : [];

    if (u.endsWith("/sketch")) {
      const countAt = (n) =>
        Object.values(mockIplanSeating).filter((v) => v === n).length * 2 +
        (hiddenPopupGuest && hiddenPopupGuest.tableNum === n ? hiddenPopupGuest.seats : 0);
      const html = `
        <html><head><meta name="csrf-token" content="seat_csrf_1" /></head><body>
        <g class="sketch_shape" data-init_model="{&quot;id&quot;:&quot;s5&quot;,&quot;table_id&quot;:905,&quot;table&quot;:{&quot;id&quot;:905,&quot;num&quot;:5,&quot;seats_count&quot;:12,&quot;seated_total_guests_count&quot;:${countAt(5)}}}"></g>
        <g class="sketch_shape" data-init_model="{&quot;id&quot;:&quot;s6&quot;,&quot;table_id&quot;:906,&quot;table&quot;:{&quot;id&quot;:906,&quot;num&quot;:6,&quot;seats_count&quot;:12,&quot;seated_total_guests_count&quot;:${countAt(6)}}}"></g>
        </body></html>`;
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => setCookie }, text: async () => html };
    }

    if (u.endsWith("/invitations")) {
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => [] }, text: async () => invitationsPage };
    }

    if (u.includes("/invitations/grid_api")) {
      const js = `$('tbody').html("<tr class=\\"grid_row\\" data-id=\\"inv_1\\" data-row_title=\\"רשומה א\\"><td></td><td>רשומה א</td><td data-invited_guests_count=\\"2\\">2</td><td></td><td></td><td>050-1000001</td></tr><tr class=\\"grid_row\\" data-id=\\"inv_2\\" data-row_title=\\"רשומה ב\\"><td></td><td>רשומה ב</td><td data-invited_guests_count=\\"2\\">2</td><td></td><td></td><td>050-1000002</td></tr><tr class=\\"grid_row\\" data-id=\\"inv_3\\" data-row_title=\\"רשומה ג\\"><td></td><td>רשומה ג</td><td data-invited_guests_count=\\"2\\">2</td><td></td><td></td><td>050-1000003</td></tr>");`;
      // Use numeric invitation IDs matching seating-parsers regex (\d+)
      const numericJs = js.replace(/inv_(\d)/g, "700$1");
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => [] }, text: async () => numericJs };
    }

    if (u.includes("/sketch/filter_invitations")) {
      const mapKey = { 7001: "inv1", 7002: "inv2", 7003: "inv3" };
      const blocks = Object.entries(mapKey)
        .map(([numId, key], idx) => {
          const tbl = mockIplanSeating[key];
          const opt = mockIplanOptioned[key] || 0;
          const seatedCls = tbl != null ? "seated" : "not_seated";
          const tblText = tbl != null ? String(tbl) : "?";
          const optBox = opt > 0 ? `<td class=\\'optioned_guests\\'><span class=\\'vmiddle\\'>${opt}</span></td>` : "";
          const qtip = opt > 0 ? `<div class=\\'qtipContents\\'><span class=\\'lbl\\'>רזרבות:</span><span class=\\'value\\'>${opt}</span></div>` : "";
          return `<div class=\\'invitation ${seatedCls} unsplitted\\' data-id=\\'${numId}\\' data-needed_seats=\\'2\\'><table><tr><td class=\\'title\\'>${key}</td>${optBox}</tr></table><table class=\\'seatings\\'><tr class=\\'table_seating ${seatedCls}\\' data-id=\\'800${idx + 1}\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>${tblText}</span></span></td><td class=\\'extra_details\\'>${qtip}</td></tr></table></div>`;
        })
        .join("");
      const js = `controller.onAjaxSearchResultsProgress('${blocks}');\ncontroller.onAjaxSearchResults();`;
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => [] }, text: async () => js };
    }

    const seatMatch = u.match(/\/invitations\/(\d+)\/table_seatings\/seat_on_table/);
    if (seatMatch && init.method === "POST") {
      const numId = seatMatch[1];
      const params = new URLSearchParams(String(init.body || ""));
      if (rejectPlainSeat && !params.get("table_seating_id") && !params.get("id")) {
        seatingWrites.push(`seat-422-plain:${numId}`);
        return { status: 422, ok: false, headers: { get: () => null, getSetCookie: () => [] }, text: async () => "Unprocessable Entity" };
      }
      const targetTbl = params.get("table_id") === "905" ? 5 : 6;
      const key = numId === "7001" ? "inv1" : numId === "7002" ? "inv2" : "inv3";
      mockIplanSeating[key] = targetTbl;
      seatingWrites.push(`seat:${numId}->${targetTbl}`);
      const js = `controller.onAjaxInvitationUpdate('${numId}', '<div class=\\'invitation seated unsplitted\\' data-id=\\'${numId}\\' data-needed_seats=\\'2\\'><tr class=\\'table_seating seated\\' data-id=\\'999\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>${targetTbl}</span></span></td></tr></div>');`;
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => [] }, text: async () => js };
    }

    const remMatch = u.match(/\/invitations\/(\d+)\/table_seatings\/(\d+)\/remove_from_table/);
    if (remMatch && init.method === "POST") {
      const numId = remMatch[1];
      const key = numId === "7001" ? "inv1" : numId === "7002" ? "inv2" : "inv3";
      mockIplanSeating[key] = null;
      seatingWrites.push(`remove:${numId}`);
      const js = `controller.onAjaxInvitationUpdate('${numId}', '<div class=\\'invitation not_seated unsplitted\\' data-id=\\'${numId}\\' data-needed_seats=\\'2\\'><tr class=\\'table_seating not_seated\\' data-id=\\'${remMatch[2]}\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>?</span></span></td></tr></div>');`;
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => [] }, text: async () => js };
    }

    const optMatch = u.match(/\/invitations\/(\d+)\/table_seatings\/(\d+)\/update_special_marking/);
    if (optMatch && init.method === "POST") {
      const numId = optMatch[1];
      const params = new URLSearchParams(String(init.body || ""));
      const count = Number(params.get("table_seating[optioned_seats]") || 0);
      const key = numId === "7001" ? "inv1" : numId === "7002" ? "inv2" : "inv3";
      mockIplanOptioned[key] = count;
      seatingWrites.push(`reserve:${numId}=${count}`);
      const inner = count > 0 ? `<div class=\\'table_seating\\'><span class=\\'count\\'>${count}</span></div>` : "";
      const js = `var html = $('<div class=\\'renderer special_marking\\'>${inner}</div>'); apiDataGrid.onAjaxUpdateRows([${numId}], html); $.bsRemoteModal.hide();`;
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => [] }, text: async () => js };
    }

    if (u.includes("/sketch/tables/") && u.includes("/table_popup")) {
      const tMatch = u.match(/\/sketch\/tables\/(\d+)\/table_popup/);
      const tblNum = tMatch && tMatch[1] === "905" ? 5 : 6;
      const keyToId = { inv1: "7001", inv2: "7002", inv3: "7003" };
      const keyToTsId = { inv1: "8001", inv2: "8002", inv3: "8003" };
      const rows = Object.entries(mockIplanSeating)
        .filter(([, tbl]) => tbl === tblNum)
        .map(([key]) => {
          const id = keyToId[key];
          const tsId = keyToTsId[key];
          return `<div class='table_seating' data-id='${tsId}'><td class='guests'><span class='count'>2</span></td><div class='title'>${key}</div><a data-href='/he-IL/client/events/284821/invitations/${id}/table_seatings/${tsId}/remove_from_table?table_id=${tblNum === 5 ? 905 : 906}'></a></div>`;
        });
      if (hiddenPopupGuest && hiddenPopupGuest.tableNum === tblNum) {
        rows.push(
          `<div data-id='9901' class='table_seating'><td class='guests'><span class='count'>${hiddenPopupGuest.seats}</span></td><div class='title'>${hiddenPopupGuest.name}</div><a data-href='/he-IL/client/events/284821/invitations/7999/table_seatings/9901/remove_from_table?table_id=${tblNum === 5 ? 905 : 906}'></a></div>`
        );
      }
      const js = `$('popup').html("<h4>שולחן <span class='num'>#${tblNum}</span></h4>${rows.join("")}");`;
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => [] }, text: async () => js };
    }

    if (u.includes("/sketch/refresh_stats")) {
      return { status: 200, ok: true, headers: { get: () => null, getSetCookie: () => [] }, text: async () => "" };
    }

    throw new Error(`Unexpected URL in mock seating fetch: ${u}`);
  };
}

const fastOpts = { sleepImpl: async () => {}, opDelayMs: 0 };

// 1. Assign + Move + Remove + Subtitle with digit ("חברים מהצבא 2") + Cookie rotation
let seatRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch({ rotateCookie: true }),
  source: "test",
});
check(
  "seating server sync applies remove, move, and assign serially",
  seatRes.ok === true && seatRes.assignCount === 1 && seatRes.moveCount === 1 && seatRes.removeCount === 1
);
check(
  "seating writes ordered remove -> move(remove+seat) -> assign",
  JSON.stringify(seatingWrites) === JSON.stringify(["remove:7003", "remove:7002", "seat:7002->5", "seat:7001->5"])
);
check(
  "rotated session cookie saved during seating sync",
  (await seatSessionRef.get()).get("cookie") === "seat_cookie_2"
);
const seatSnap = await seatWedding.collection("iplan").doc("snapshot").get();
check(
  "seatingSync status written to iplan/snapshot",
  seatSnap.get("seatingSync")?.ok === true && seatSnap.get("seatingSync")?.appliedCount === 3
);
check(
  "post-write parity audit saved to iplan/snapshot with exactMatch=true",
  seatSnap.get("seatingAudit")?.exactMatch === true &&
    seatSnap.get("seatingAudit")?.summary?.matchedRecords === 2 &&
    seatSnap.get("seatingAudit")?.summary?.totalDiscrepancies === 0 &&
    String(seatSnap.get("seatingAudit")?.tablesSignature || "").startsWith("v1:")
);

// 1b. verifyOnly=true performs ZERO writes and detects manual drift in iPlan!
mockIplanSeating.inv2 = 6; // Simulate external manual change in iPlan (should be on table 5)
seatingWrites.length = 0;
const verifyRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch(),
  source: "verify",
  verifyOnly: true,
});
check(
  "verifyOnly detects external iPlan drift with ZERO write requests",
  verifyRes.ok === true &&
    verifyRes.verifyOnly === true &&
    seatingWrites.length === 0 &&
    verifyRes.audit?.exactMatch === false &&
    verifyRes.audit?.summary?.wrongTableCount === 1
);
const driftSnap = await seatWedding.collection("iplan").doc("snapshot").get();
check(
  "verifyOnly persists drift audit to Firestore without overwriting seatingSync",
  driftSnap.get("seatingAudit")?.exactMatch === false &&
    driftSnap.get("seatingAudit")?.summary?.wrongTableCount === 1 &&
    driftSnap.get("seatingSync")?.appliedCount === 3
);
// Restore inv2 for subsequent idempotency check
mockIplanSeating.inv2 = 5;

// 2. Idempotency: second run does 0 writes
seatingWrites.length = 0;
seatRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch(),
});
check("second seating sync run is a clean no-op", seatRes.ok === true && seatRes.appliedCount === 0 && seatingWrites.length === 0);

// 2b. seat_mismatch detected when Firestore attendingCount differs from iPlan needed_seats
await seatWedding.collection("guests").doc("1").update({ attendingCount: 4 });
const mismatchRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch(),
  source: "verify",
  verifyOnly: true,
});
check(
  "verifyOnly detects seat_mismatch when attendingCount differs from iPlan",
  mismatchRes.ok === true &&
    mismatchRes.audit?.exactMatch === false &&
    mismatchRes.audit?.summary?.seatMismatchCount === 1
);
await seatWedding.collection("guests").doc("1").update({ attendingCount: 2 });

// 2c. Hidden guest present ONLY in table_popup (absent from filter_invitations) is caught by verifyOnly!
const hiddenPopupRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch({
    hiddenPopupGuest: { tableNum: 5, seats: 1, name: "אורחת נסתרת" },
  }),
  source: "verify",
  verifyOnly: true,
});
check(
  "verifyOnly catches hidden table_popup-only guest as extra_in_iplan",
  hiddenPopupRes.ok === true &&
    hiddenPopupRes.audit?.exactMatch === false &&
    hiddenPopupRes.audit?.summary?.extraCount === 1 &&
    hiddenPopupRes.audit?.discrepancies?.some((d) => d.kind === "extra_in_iplan" && d.iplanName === "אורחת נסתרת" && d.iplanTableNum === 5)
);

// 3. Whole-table soft-delete (`deletedAt`) in Firestore removes ALL seated guests from Table 5 in iPlan!
await seatWedding.collection("tables").doc("10").update({ deletedAt: new Date() });
seatRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch(),
});
check(
  "soft-deleting entire Table 5 in Firestore removes all its seated guests in iPlan",
  seatRes.ok === true &&
    seatRes.removeCount === 2 &&
    mockIplanSeating.inv1 === null &&
    mockIplanSeating.inv2 === null
);

// 3b. Move fallback: if iPlan rejects plain seat_on_table with HTTP 422, server falls back to table_seating_id
await seatWedding.collection("tables").doc("10").update({ deletedAt: null, guestIds: [2] });
await seatWedding.collection("tables").doc("11").update({ guestIds: [] });
mockIplanSeating.inv1 = null;
mockIplanSeating.inv2 = 6;
mockIplanSeating.inv3 = null;
seatingWrites.length = 0;
seatRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch({ rejectPlainSeat: true }),
});
check(
  "move succeeds via table_seating_id fallback when plain seat_on_table returns 422",
  seatRes.ok === true &&
    seatRes.moveCount === 1 &&
    mockIplanSeating.inv2 === 5 &&
    JSON.stringify(seatingWrites) === JSON.stringify(["remove:7002", "seat-422-plain:7002", "seat:7002->5"])
);

// 3c. Per-guest reserve sync: mark guest 2 as reserve -> set_reserve=2, then remove -> clears reserve=0!
await seatWedding.collection("tables").doc("10").update({ deletedAt: null, guestIds: [2], reserveGuestIds: [2] });
mockIplanSeating.inv1 = null;
mockIplanSeating.inv2 = 5;
mockIplanSeating.inv3 = null;
mockIplanOptioned.inv2 = 0;
seatingWrites.length = 0;
seatRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch(),
});
check(
  `server sync sends update_special_marking(2) when guest is marked as reserve (res=${JSON.stringify({ ok: seatRes.ok, reserveCount: seatRes.reserveCount, err: seatRes.error, firstError: seatRes.firstError, opt: mockIplanOptioned.inv2, writes: seatingWrites, exact: seatRes.audit?.exactMatch, discs: seatRes.audit?.discrepancies })})`,
  seatRes.ok === true &&
    seatRes.reserveCount === 1 &&
    mockIplanOptioned.inv2 === 2 &&
    seatRes.audit?.exactMatch === true &&
    JSON.stringify(seatingWrites) === JSON.stringify(["reserve:7002=2"])
);

await seatWedding.collection("tables").doc("10").update({ guestIds: [], reserveGuestIds: [] });
seatingWrites.length = 0;
seatRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch(),
});
check(
  "removing a reserve guest removes from table AND resets optioned_seats=0",
  seatRes.ok === true &&
    seatRes.removeCount === 1 &&
    mockIplanSeating.inv2 === null &&
    mockIplanOptioned.inv2 === 0 &&
    JSON.stringify(seatingWrites) === JSON.stringify(["remove:7002", "reserve:7002=0"])
);

// 4. Cloudflare 403 challenge reports cloudflare_blocked WITHOUT expiring serverSession
seatRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch({ cfBlock: true }),
});
check(
  "Cloudflare 403 preserves serverSession.expired === false",
  seatRes.ok === false &&
    seatRes.error === "cloudflare_blocked" &&
    (await seatSessionRef.get()).get("expired") === false
);

// 5. Active seatingLock skips concurrent run cleanly
await seatWedding.collection("iplan").doc("seatingLock").set({
  runId: "other-worker",
  lockedAt: Date.now(),
  expiresAt: Date.now() + 60_000,
});
seatingWrites.length = 0;
seatRes = await runIplanSeatingServerSync(env, seatWeddingId, {
  ...fastOpts,
  fetchImpl: buildMockSeatingFetch(),
});
check("concurrent run skipped when seatingLock is active", seatRes.ok === true && seatRes.skippedBusy === true);

process.exit(failed ? 1 : 0);
