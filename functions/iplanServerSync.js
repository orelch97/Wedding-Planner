/* Server-side iPlan sync: uses the iPlan session the Chrome extension last shared, so RSVPs keep
 * syncing while no computer is on. iPlan's sign-in is protected by reCAPTCHA, so the server never
 * signs in by itself; when the session ends it reports that and waits for a fresh one. */
const { parseExportBytes, isSpreadsheet } = require("./iplanExport.js");

const IPLAN_ORIGIN = "https://app.iplan.co.il";
const IPLAN_SESSION_COOKIE = "_production_iplan_app_session";

function sessionExpired() {
  return Object.assign(new Error("The iPlan session has ended."), { code: "session_expired" });
}

function sessionCookieFrom(res) {
  return (res.headers.getSetCookie?.() || [])
    .map((value) => value.split(";")[0])
    .find((value) => value.startsWith(`${IPLAN_SESSION_COOKIE}=`))
    ?.slice(IPLAN_SESSION_COOKIE.length + 1) || null;
}

const decodeHtml = (text) => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/** Reads the CSRF token and the grid parameters iPlan's own "export to Excel" button posts. */
function exportFormFromPage(html) {
  const csrfParam = html.match(/<meta name="csrf-param" content="([^"]+)"/)?.[1];
  const csrfToken = html.match(/<meta name="csrf-token" content="([^"]+)"/)?.[1];
  const decoded = decodeHtml(html);
  const start = decoded.indexOf("{", decoded.indexOf('"server_params":'));
  if (!csrfParam || !csrfToken || decoded.indexOf('"server_params":') < 0 || start < 0) return null;
  let depth = 0;
  let end = start;
  for (; end < decoded.length; end++) {
    if (decoded[end] === "{") depth++;
    else if (decoded[end] === "}" && --depth === 0) break;
  }
  let params;
  try {
    params = JSON.parse(decoded.slice(start, end + 1));
  } catch {
    return null;
  }
  //  A search left active in iPlan would export only part of the list.
  for (const key of Object.keys(params)) {
    if (key.startsWith("filter_")) params[key] = params[key] === "all" ? "all" : "";
  }
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, [csrfParam]: csrfToken, _method: "POST" })) {
    body.append(key, value == null ? "" : String(value));
  }
  return body;
}

async function downloadIplanRows({ cookie, eventId, fetchImpl = fetch }) {
  const eventPath = `${IPLAN_ORIGIN}/he-IL/client/events/${encodeURIComponent(eventId)}/invitations`;
  //  iPlan serves the invitations grid (and its export form) only to desktop-browser user agents.
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept-Language": "he-IL,he;q=0.9",
  };
  const pageRes = await fetchImpl(eventPath, {
    redirect: "manual",
    headers: { ...headers, Cookie: `${IPLAN_SESSION_COOKIE}=${cookie}`, Accept: "text/html" },
    signal: AbortSignal.timeout(30_000),
  });
  if ([301, 302, 303, 307, 308, 401, 403].includes(pageRes.status)) throw sessionExpired();
  if (!pageRes.ok) throw new Error(`iPlan page failed (${pageRes.status}).`);
  let currentCookie = sessionCookieFrom(pageRes) || cookie;
  const form = exportFormFromPage(await pageRes.text());
  if (!form) throw sessionExpired();

  //  iPlan answers GET export.xls with 500; its export button posts a form.
  const res = await fetchImpl(`${eventPath}/export.xls`, {
    method: "POST",
    redirect: "manual",
    headers: {
      ...headers,
      Cookie: `${IPLAN_SESSION_COOKIE}=${currentCookie}`,
      Accept: "application/vnd.ms-excel,application/octet-stream,*/*",
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: eventPath,
    },
    body: form.toString(),
    signal: AbortSignal.timeout(60_000),
  });
  currentCookie = sessionCookieFrom(res) || currentCookie;
  const refreshedCookie = currentCookie !== cookie ? currentCookie : null;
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
