/* Server-side iPlan sync: uses the iPlan session the Chrome extension last shared, so RSVPs keep
 * syncing while no computer is on. iPlan's sign-in is protected by reCAPTCHA, so the server never
 * signs in by itself; when the session ends it reports that and waits for a fresh one. */
const { parseExportBytes, isSpreadsheet } = require("./iplanExport.js");

const IPLAN_ORIGIN = "https://app.iplan.co.il";
const IPLAN_SESSION_COOKIE = "_production_iplan_app_session";

function sessionExpired() {
  return Object.assign(new Error("The iPlan session has ended."), { code: "session_expired" });
}

async function downloadIplanRows({ cookie, eventId, fetchImpl = fetch }) {
  const url = `${IPLAN_ORIGIN}/he-IL/client/events/${encodeURIComponent(eventId)}/invitations/export.xls`;
  const res = await fetchImpl(url, {
    redirect: "manual",
    headers: {
      Cookie: `${IPLAN_SESSION_COOKIE}=${cookie}`,
      Accept: "application/vnd.ms-excel,application/octet-stream,*/*",
    },
    signal: AbortSignal.timeout(30_000),
  });
  const refreshedCookie =
    (res.headers.getSetCookie?.() || [])
      .map((value) => value.split(";")[0])
      .find((value) => value.startsWith(`${IPLAN_SESSION_COOKIE}=`))
      ?.slice(IPLAN_SESSION_COOKIE.length + 1) || null;
  if ([301, 302, 303, 307, 308, 401, 403].includes(res.status)) throw sessionExpired();
  if (!res.ok) throw new Error(`iPlan export failed (${res.status}).`);

  const bytes = new Uint8Array(await res.arrayBuffer());
  //  A sign-in page served with 200 instead of the spreadsheet means the session is gone.
  if (!isSpreadsheet(bytes)) throw sessionExpired();
  const XLSX = await import("./vendor/xlsx.mjs");
  const rows = parseExportBytes(XLSX, bytes);
  if (!rows.length) throw new Error("The iPlan export had no invitations.");
  return { rows, refreshedCookie };
}

const toIso = (value) => (value?.toDate ? value.toDate().toISOString() : value ? String(value) : null);

/** Same selection the app uses, run against the stored guests and approval log. */
async function planAutoChanges(weddingDocRef, rows, capturedAt) {
  const [{ selectAutoIplanChanges }, { ENTITIES }] = await Promise.all([
    import("./shared/iplanSync.js"),
    import("./shared/entityMap.js"),
  ]);
  const [guestSnap, activitySnap] = await Promise.all([
    weddingDocRef.collection("guests").get(),
    weddingDocRef.collection("activity").get(),
  ]);
  const guests = guestSnap.docs
    .map((doc) => doc.data())
    .filter((data) => !data.deletedAt)
    .map((data) => ENTITIES.guests.fromDoc(data));
  const activity = activitySnap.docs.map((doc) => ({ ...doc.data(), at: toIso(doc.get("at")) }));
  return selectAutoIplanChanges({ guests, rows, activity, capturedAt: capturedAt.toISOString() });
}

module.exports = { downloadIplanRows, planAutoChanges, IPLAN_SESSION_COOKIE };
