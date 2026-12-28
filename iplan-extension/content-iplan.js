// content-iplan.js — רץ בתוך לשונית app.iplan.co.il (Same-Origin).
// עקרונות יציבות כדי לעולם לא להעמיס על שרת iPlan ולא לגרום לשגיאות סנכרון:
// 1. בעת עריכת אישורי הגעה בטבלה של iPlan — סורקים פסיבית רק את ה-DOM של הטבלה (0 בקשות רשת לשרת iPlan!).
// 2. משיכת קובץ ה-export.xls מתבצעת אך ורק בטעינה ראשונית (לאחר השהיה שקטה) או בלחיצה מפורשת של המשתמש,
//    עם הגבלת קצב (Cooldown), כדי לא להתנגש בבקשות השמירה של iPlan עצמה.
// 3. בדיקת תקינות הקשר (isContextValid) מונעת מסקריפטים ישנים (לאחר רענון תוסף) להקפיץ הודעות שגיאה.

(function initIplanAutoSync() {
  if (!location.hostname.includes("iplan.co.il")) return;
  if (location.pathname.includes("sign_in")) return;

  function isContextValid() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  if (!isContextValid()) return;

  // אם הוזרק סקריפט חדש לאחר רענון התוסף, ננקה מאזינים של מופע קודם
  if (typeof window.__wpIplanCleanup === "function") {
    try {
      window.__wpIplanCleanup();
    } catch {
      // ignore
    }
  }

  let badge = document.getElementById("wp-iplan-sync-badge");
  if (!badge) {
    badge = document.createElement("div");
    badge.id = "wp-iplan-sync-badge";
    badge.dir = "rtl";
    document.body.appendChild(badge);
  }

  Object.assign(badge.style, {
    position: "fixed",
    bottom: "16px",
    left: "16px",
    zIndex: "999999",
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "8px 14px",
    borderRadius: "12px",
    background: "#1e293b",
    color: "#ffffff",
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    fontSize: "12px",
    fontWeight: "600",
    boxShadow: "0 8px 20px rgba(15, 23, 42, 0.22)",
    transition: "all 0.25s ease",
    cursor: "pointer",
    userSelect: "none",
  });

  function normalizePhone(raw) {
    const s = String(raw ?? "").trim();
    if (!s) return "";
    const match = s.match(/0[2345789][\d\s-]{7,11}/);
    if (match) return match[0].replace(/\s+/g, "");
    if (/^[57]\d{8}$/.test(s)) return "0" + s;
    return s;
  }

  //  קורא זוגות "מספר + סטטוס" (למשל "1 מגיעים 1 לא החליטו"). זהה ל-parseRsvpBreakdownText באפליקציה.
  function parseRsvpBreakdownText(text) {
    const b = { confirmed: 0, maybe: 0, declined: 0 };
    let found = false;
    const pattern = /(\d+)\s*(לא\s*מגיעי?ם?|לא\s*יגיעו|סירבו?|לא\s*החליטו?|מתלבטי?ם?|אולי|מגיעי?ם?|יגיעו|אישרו)/g;
    for (const [, count, label] of String(text || "").matchAll(pattern)) {
      const n = Number(count);
      if (!n) continue;
      found = true;
      if (/^לא\s*(מגיע|יגיעו)|^סירב/.test(label)) b.declined += n;
      else if (/החליט|מתלבט|אולי/.test(label)) b.maybe += n;
      else b.confirmed += n;
    }
    return found ? b : null;
  }

  function parseRsvpFromDomCell(cell) {
    if (!cell) {
      return { rsvp: "pending", attendingCount: 0, hasResponse: false, rawStatus: "unanswered" };
    }

    //  הזמנה אחת יכולה להציג כמה זוגות (מגיעים + לא החליטו). הפירוק נשלח כמות שהוא
    //  והאפליקציה קובעת ממנו את הסטטוס, במקום ש"מתלבטים" יבלע את מי שאישר.
    const breakdown = parseRsvpBreakdownText(
      (cell.innerText || cell.textContent || "").replace(/\s+/g, " ").trim()
    );
    if (breakdown) {
      const rsvp = breakdown.confirmed ? "confirmed" : breakdown.maybe ? "maybe" : "declined";
      return {
        rsvp,
        attendingCount: breakdown.confirmed,
        hasResponse: true,
        rawStatus: rsvp === "maybe" ? "considering" : rsvp,
        breakdown,
      };
    }

    // אם התא מכיל אלמנט נבחר או פעיל מפורש (למשל תפריט נפתח או כפתור סטטוס פעיל ב-iPlan)
    const activeEls = Array.from(
      cell.querySelectorAll(".active, .selected, [aria-selected='true'], option:checked")
    );
    const activeText = activeEls
      .map((el) => (el.innerText || el.textContent || el.value || "").trim())
      .filter(Boolean)
      .join(" ");

    const inputs = Array.from(cell.querySelectorAll("input, select")).filter(
      (el) => !["hidden", "checkbox", "radio", "submit", "button"].includes(el.type)
    );
    const inputValues = inputs.map((el) => String(el.value ?? "").trim()).filter((v) => v !== "");
    const cellText = (cell.innerText || cell.textContent || "").replace(/\s+/g, " ").trim();
    const rawText = [activeText, cellText, ...inputValues]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (!rawText) {
      return { rsvp: "pending", attendingCount: 0, hasResponse: false, rawStatus: "unanswered" };
    }

    // נבדוק קודם את הטקסט הפעיל/הגלוי לפני מספרי ברירת מחדל של שדות קלט מוסתרים
    const primaryText = (activeText || cellText || rawText).trim();

    if (/מתלבט|לא החליט|אולי|\?/i.test(primaryText)) {
      return { rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering" };
    }
    if (/לא מגיע|לא יגיע|סירב/i.test(primaryText)) {
      return { rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" };
    }

    if (/מתלבט|לא החליט|אולי|\?/i.test(rawText)) {
      return { rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering" };
    }
    if (/לא מגיע|לא יגיע|סירב/i.test(rawText)) {
      return { rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" };
    }

    const comingMatch =
      rawText.match(/(\d+)\s*מגיע/) ||
      rawText.match(/מגיעים\s*(\d+)/) ||
      rawText.match(/אישרו\s*(\d+)/);
    if (comingMatch) {
      const count = Number(comingMatch[1]);
      if (count > 0) {
        return { rsvp: "confirmed", attendingCount: count, hasResponse: true, rawStatus: "confirmed" };
      }
      return { rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" };
    }

    if (/^\d+$/.test(rawText)) {
      const count = Number(rawText);
      if (count > 0) {
        return { rsvp: "confirmed", attendingCount: count, hasResponse: true, rawStatus: "confirmed" };
      }
      return { rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" };
    }

    if (/מגיעים|מגיע|אישרו|אישר/i.test(rawText) && !/לא\s*אישר/i.test(rawText)) {
      const numMatch = rawText.match(/(\d+)/);
      const count = numMatch ? Number(numMatch[1]) : 1;
      if (count > 0) {
        return { rsvp: "confirmed", attendingCount: count, hasResponse: true, rawStatus: "confirmed" };
      }
      return { rsvp: "declined", attendingCount: 0, hasResponse: true, rawStatus: "declined" };
    }

    return { rsvp: "pending", attendingCount: 0, hasResponse: false, rawStatus: "unanswered" };
  }

  function scrapeDomInvitationsTable() {
    const domRows = [];
    const tables = Array.from(document.querySelectorAll("table"));

    for (const table of tables) {
      const tableText = table.innerText || "";
      if (
        !tableText.includes("הזמנה עבור") &&
        !tableText.includes("פרטי התקשרות") &&
        !tableText.includes("אישור הגעה")
      ) {
        continue;
      }

      const trs = Array.from(table.querySelectorAll("tr"));
      for (const tr of trs) {
        if (tr.querySelector("th")) continue;
        const tds = Array.from(tr.querySelectorAll("td"));
        if (tds.length < 4) continue;

        const texts = tds.map((td) =>
          (td.innerText || td.textContent || "").replace(/\s+/g, " ").trim()
        );
        let name = texts[1] || "";
        let invited = Number(texts[2]?.replace(/[^\d]/g, "")) || 1;
        if (!name && texts[0] && !/^\d+$/.test(texts[0])) {
          name = texts[0];
          invited = Number(texts[1]?.replace(/[^\d]/g, "")) || 1;
        }
        if (!name || /^(הזמנה עבור|שם פרטי|סה"כ|סיכום)$/i.test(name)) continue;
        if (/^מחיקת\s/.test(name)) continue;

        let phone = "";
        for (let i = 2; i < tds.length; i++) {
          const candidate = normalizePhone(texts[i]);
          if (/^0[2345789][\d-]{7,10}$/.test(candidate)) {
            phone = candidate;
            break;
          }
        }

        let rsvpCell = null;
        for (let i = 3; i < tds.length; i++) {
          if (/מגיע|מתלבט|החליט|אולי|סירב|אישר|\?/i.test(texts[i])) {
            rsvpCell = tds[i];
            break;
          }
        }
        if (!rsvpCell && tds[7]) {
          rsvpCell = tds[7];
        }

        const status = parseRsvpFromDomCell(rsvpCell);
        domRows.push({
          name,
          phone,
          landline: "",
          invited: Math.max(1, invited),
          rsvp: status.rsvp,
          attendingCount:
            status.rsvp === "confirmed" ? Math.max(1, status.attendingCount || invited) : 0,
          hasResponse: status.hasResponse,
          rawStatus: status.rawStatus,
          ...(status.breakdown ? { breakdown: status.breakdown } : {}),
        });
      }
    }

    return domRows;
  }

  function isSearchFilterActiveOnPage() {
    const inputs = Array.from(
      document.querySelectorAll('input[type="text"], input[type="search"]')
    );
    for (const inp of inputs) {
      if (inp.value && inp.value.trim().length > 0) return true;
    }
    return false;
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  let lastExportFetchedAt = 0;
  const EXPORT_FETCH_COOLDOWN_MS = 60_000;

  //  Same request iPlan's own "export to Excel" button sends: POST with the CSRF token and grid parameters.
  async function buildExportForm(invitationsUrl) {
    let html = document.documentElement.outerHTML;
    if (!html.includes("server_params")) {
      const pageRes = await fetch(invitationsUrl, { credentials: "same-origin", cache: "no-store" });
      if (!pageRes.ok) return null;
      html = await pageRes.text();
    }
    const csrfParam = html.match(/<meta name="csrf-param" content="([^"]+)"/)?.[1];
    const csrfToken = html.match(/<meta name="csrf-token" content="([^"]+)"/)?.[1];
    const decoded = html.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    const marker = decoded.indexOf('"server_params":');
    if (!csrfParam || !csrfToken || marker < 0) return null;
    const start = decoded.indexOf("{", marker);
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
    // A search left active in iPlan would export only part of the list.
    for (const key of Object.keys(params)) {
      if (key.startsWith("filter_")) params[key] = params[key] === "all" ? "all" : "";
    }
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, [csrfParam]: csrfToken, _method: "POST" })) {
      body.append(key, value == null ? "" : String(value));
    }
    return body;
  }

  async function fetchExportBase64SameOrigin(forceExport = false) {
    const now = Date.now();
    if (!forceExport && now - lastExportFetchedAt < EXPORT_FETCH_COOLDOWN_MS) {
      return null;
    }

    const eventMatch = location.pathname.match(/\/events\/(\d+)/);
    const eventId = eventMatch ? eventMatch[1] : "284821";
    const invitationsUrl = `${location.origin}/he-IL/client/events/${eventId}/invitations`;

    try {
      lastExportFetchedAt = now;
      const form = await buildExportForm(invitationsUrl);
      if (!form) return null;
      const response = await fetch(`${invitationsUrl}/export.xls`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          Accept: "application/vnd.ms-excel,application/octet-stream,*/*",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      });
      if (!response.ok || response.url.includes("sign_in")) {
        return null;
      }
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const isOle2 =
        bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
      const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
      if (!isOle2 && !isZip) {
        return null;
      }
      return arrayBufferToBase64(buffer);
    } catch {
      return null;
    }
  }

  async function collectPageData({ includeExport = false, forceExport = false } = {}) {
    const domRows = scrapeDomInvitationsTable();
    const filterActive = isSearchFilterActiveOnPage();
    // אם יש סינון פעיל בתיבת החיפוש, אין טעם למשוך export.xls כי שרת iPlan יחזיר רק את הסינון;
    // השורות המסוננות כבר נקראות ישירות מה-DOM ב-0 עומס על השרת!
    const shouldFetchExport = includeExport && !filterActive;
    const exportBase64 = shouldFetchExport ? await fetchExportBase64SameOrigin(forceExport) : null;
    return { domRows, exportBase64, filterActive };
  }

  let syncInProgress = false;
  let seatingOpInProgress = false;
  let activeReadPromise = null;
  let cachedCsrfToken = "";

  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  function getSeatingParsers() {
    const p = globalThis.__wpIplanSeatingParsers;
    if (!p) throw new Error("חסרים מנתחי ההושבה (seating-parsers.js) — יש לרענן את התוסף ולטעון מחדש את לשונית iPlan.");
    return p;
  }

  function resolveEventId(explicitEventId) {
    if (explicitEventId && /^\d+$/.test(String(explicitEventId))) return String(explicitEventId);
    const eventMatch = location.pathname.match(/\/events\/(\d+)/);
    return eventMatch ? eventMatch[1] : "284821";
  }

  function setBadgeTemporary(text, bg = "#0369a1") {
    try {
      badge.style.background = bg;
      badge.textContent = text;
    } catch {
      // ignore
    }
  }

  async function fetchWithRetry(url, options = {}, { maxRetries = 3 } = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      let response;
      try {
        response = await fetch(url, {
          credentials: "same-origin",
          cache: "no-store",
          ...options,
        });
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await delay(2000 * Math.pow(2, attempt));
          continue;
        }
        throw new Error(`שגיאת רשת מול iPlan: ${err?.message || "החיבור נקטע"}`);
      }

      if (response.url.includes("sign_in") || response.status === 401) {
        const err = new Error("הסשן ב־iPlan פג — יש להתחבר מחדש ללשונית iPlan.");
        err.code = "SESSION_EXPIRED";
        throw err;
      }

      if (response.status === 429 || response.status >= 500) {
        if (attempt < maxRetries) {
          const retryAfterRaw = response.headers.get("retry-after");
          const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
          const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(15_000, Math.round(retryAfterSec * 1000))
            : Math.min(15_000, 2000 * Math.pow(2, attempt));
          await delay(waitMs);
          continue;
        }
        throw new Error(`שרת iPlan החזיר שגיאה ${response.status} לאחר מספר ניסיונות.`);
      }

      return response;
    }
    throw lastError || new Error("הבקשה ל־iPlan נכשלה.");
  }

  async function ensureCsrfToken(eventId, forceRefresh = false) {
    if (cachedCsrfToken && !forceRefresh) return cachedCsrfToken;
    const parsers = getSeatingParsers();
    if (!forceRefresh) {
      const fromDom = parsers.extractCsrfToken(document.head?.innerHTML || "");
      if (fromDom) {
        cachedCsrfToken = fromDom;
        return cachedCsrfToken;
      }
    }
    const res = await fetchWithRetry(`${location.origin}/he-IL/client/events/${eventId}/sketch`, {
      method: "GET",
      headers: { Accept: "text/html,application/xhtml+xml,*/*" },
    });
    if (!res.ok) throw new Error(`טעינת עמוד ההושבה ב־iPlan נכשלה (${res.status}).`);
    const html = await res.text();
    const token = parsers.extractCsrfToken(html);
    if (!token) throw new Error("לא נמצא אסימון CSRF בעמוד iPlan — נסו לרענן את לשונית iPlan.");
    cachedCsrfToken = token;
    return cachedCsrfToken;
  }

  async function readSeatingState({ eventId: explicitEventId } = {}) {
    if (activeReadPromise) return activeReadPromise;
    if (seatingOpInProgress) return { ok: false, error: "פעולת הושבה אחרת כבר רצה כעת." };
    seatingOpInProgress = true;
    setBadgeTemporary("קורא מצב הושבה מ־iPlan...", "#0369a1");
    activeReadPromise = (async () => {
      try {
        const parsers = getSeatingParsers();
        const eventId = resolveEventId(explicitEventId);
        const base = `${location.origin}/he-IL/client/events/${eventId}`;

        // 1. Sketch HTML -> tables + fresh CSRF token
        const sketchRes = await fetchWithRetry(`${base}/sketch`, {
          method: "GET",
          headers: { Accept: "text/html,application/xhtml+xml,*/*" },
        });
        if (!sketchRes.ok) throw new Error(`קריאת סקיצת השולחנות נכשלה (${sketchRes.status}).`);
        const sketchHtml = await sketchRes.text();
        const csrfToken = parsers.extractCsrfToken(sketchHtml) || (await ensureCsrfToken(eventId, true));
        cachedCsrfToken = csrfToken;
        const tables = parsers.parseSketchTables(sketchHtml);

        const xhrHeaders = {
          Accept: "*/*;q=0.5, text/javascript, application/javascript",
          "X-Requested-With": "XMLHttpRequest",
          "X-CSRF-Token": csrfToken,
        };

        // 2. Invitations grid_api -> invitation_id <-> phone mapping
        const invRes = await fetchWithRetry(`${base}/invitations`, {
          method: "GET",
          headers: { Accept: "text/html,application/xhtml+xml,*/*" },
        });
        if (!invRes.ok) throw new Error(`קריאת רשימת ההזמנות נכשלה (${invRes.status}).`);
        const invHtml = await invRes.text();
        const baseParams = parsers.extractServerParams(invHtml) || {};
        for (const key of Object.keys(baseParams)) {
          if (key.startsWith("filter_")) baseParams[key] = baseParams[key] === "all" ? "all" : "";
        }
        const gridInvitations = [];
        const seenGridIds = new Set();
        for (let page = 1; page <= 5; page++) {
          const qp = new URLSearchParams();
          for (const [k, v] of Object.entries(baseParams)) {
            qp.set(k, v == null ? "" : String(v));
          }
          qp.set("paging_page_size", "1000");
          qp.set("paging_current_page", String(page));
          qp.set("utf8", "✓");
          qp.set("authenticity_token", csrfToken);
          qp.set("_", String(Date.now()));
          const gRes = await fetchWithRetry(`${base}/invitations/grid_api?${qp.toString()}`, {
            method: "GET",
            headers: xhrHeaders,
          });
          if (!gRes.ok) throw new Error(`קריאת grid_api נכשלה (${gRes.status}).`);
          const gText = await gRes.text();
          const rows = parsers.parseGridInvitations(gText);
          let added = 0;
          for (const row of rows) {
            if (!seenGridIds.has(row.invitationId)) {
              seenGridIds.add(row.invitationId);
              gridInvitations.push(row);
              added++;
            }
          }
          if (rows.length < 1000 || added === 0) break;
          await delay(300);
        }

        // 3. Seating state across all pages (filter_rsvp_status=all)
        const seatings = [];
        const seenSeatingIds = new Set();
        for (let page = 1; page <= 60; page++) {
          const url = `${base}/sketch/filter_invitations?utf8=%E2%9C%93&filter_free_text=&page=${page}&filter_side=&filter_group=&filter_rsvp_status=all`;
          const sRes = await fetchWithRetry(url, {
            method: "GET",
            headers: xhrHeaders,
          });
          if (!sRes.ok) throw new Error(`קריאת מצב ההושבה בעמוד ${page} נכשלה (${sRes.status}).`);
          const sText = await sRes.text();
          const parsed = parsers.parseFilterInvitationsPage(sText);
          let added = 0;
          for (const item of parsed.items) {
            if (!seenSeatingIds.has(item.invitationId)) {
              seenSeatingIds.add(item.invitationId);
              seatings.push(item);
              added++;
            }
          }
          if (!parsed.hasNextPage || parsed.items.length === 0 || added === 0) break;
          await delay(250);
        }

        // 4. Ground-truth table_popup fetch for every occupied table so zero seated guests can hide.
        const occupiedTables = tables.filter((t) => Number(t.seatedCount) > 0).slice(0, 50);
        const tablePopups = [];
        for (let i = 0; i < occupiedTables.length; i++) {
          const tbl = occupiedTables[i];
          const pRes = await fetchWithRetry(
            `${base}/sketch/tables/${encodeURIComponent(tbl.tableId)}/table_popup?_=${Date.now()}`,
            {
              method: "GET",
              headers: xhrHeaders,
            }
          );
          if (!pRes.ok) {
            throw new Error(`קריאת פירוט שולחן ${tbl.num} נכשלה (${pRes.status}).`);
          }
          const parsedPopup = parsers.parseTablePopupResponse(await pRes.text());
          tablePopups.push({
            tableNum: Number(tbl.num),
            tableId: String(tbl.tableId),
            seatedCount: Number(tbl.seatedCount) || 0,
            seatedGuests: parsedPopup.seatedGuests || [],
          });
          if (i + 1 < occupiedTables.length) await delay(100);
        }

        setBadgeTemporary(`מצב הושבה נקרא ✓ (${tables.length} שולחנות, ${seatings.length} הזמנות)`, "#059669");
        return {
          ok: true,
          eventId,
          fetchedAt: new Date().toISOString(),
          tables,
          gridInvitations,
          seatings,
          tablePopups,
        };
      } catch (err) {
        setBadgeTemporary(`שגיאה בקריאת הושבה: ${err?.message || "נכשל"}`, "#b91c1c");
        return { ok: false, code: err?.code || "READ_FAILED", error: err?.message || "קריאת מצב ההושבה נכשלה." };
      } finally {
        seatingOpInProgress = false;
        activeReadPromise = null;
      }
    })();
    return activeReadPromise;
  }

  async function doSeatOnTable({
    base,
    eventId,
    invitationId,
    tableId,
    shapeId,
    existingTableSeatingId,
    expectedTableNum = null,
  }) {
    const parsers = getSeatingParsers();
    let csrfToken = await ensureCsrfToken(eventId, false);
    const variants = [
      {
        label: "plain",
        params: {
          invitation_id: String(invitationId),
          table_id: String(tableId),
          shape_id: String(shapeId),
        },
      },
    ];
    if (existingTableSeatingId) {
      variants.push({
        label: "table_seating_id",
        params: {
          invitation_id: String(invitationId),
          table_id: String(tableId),
          shape_id: String(shapeId),
          table_seating_id: String(existingTableSeatingId),
        },
      });
      variants.push({
        label: "id",
        params: {
          invitation_id: String(invitationId),
          table_id: String(tableId),
          shape_id: String(shapeId),
          id: String(existingTableSeatingId),
        },
      });
    }

    let lastError = "שרת iPlan לא אישר את השיבוץ בתגובה.";
    for (const variant of variants) {
      let csrfRefreshed = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const body = new URLSearchParams(variant.params);
        const res = await fetchWithRetry(
          `${base}/invitations/${invitationId}/table_seatings/seat_on_table`,
          {
            method: "POST",
            headers: {
              Accept: "*/*;q=0.5, text/javascript, application/javascript",
              "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
              "X-Requested-With": "XMLHttpRequest",
              "X-CSRF-Token": csrfToken,
            },
            body: body.toString(),
          }
        );
        if ((res.status === 403 || res.status === 422) && !csrfRefreshed) {
          csrfRefreshed = true;
          csrfToken = await ensureCsrfToken(eventId, true);
          continue;
        }
        if (!res.ok) {
          lastError = `שיבוץ לשולחן נכשל (${res.status}, ${variant.label}).`;
          break;
        }
        const text = await res.text();
        const parsed = parsers.parseSeatOnTableResponse(text);
        const tableOk =
          expectedTableNum == null ||
          parsed.tableNum == null ||
          Number(parsed.tableNum) === Number(expectedTableNum);
        if (parsed.seated && tableOk) {
          return {
            ok: true,
            tableSeatingId: parsed.tableSeatingId,
            tableNum: parsed.tableNum,
            seatedCount: parsed.seatedCount,
            usedVariant: variant.label,
            usedSeatingIdFallback: variant.label !== "plain",
          };
        }
        lastError = `שרת iPlan לא אישר שיבוץ (${variant.label}, table=${parsed.tableNum ?? "?"}, expected=${expectedTableNum ?? "?"}).`;
        break;
      }
    }

    throw new Error(lastError);
  }

  async function doRemoveFromTable({ base, eventId, invitationId, tableSeatingId, tableId, retriedCsrf = false }) {
    const parsers = getSeatingParsers();
    const csrfToken = await ensureCsrfToken(eventId, retriedCsrf);
    const res = await fetchWithRetry(
      `${base}/invitations/${invitationId}/table_seatings/${tableSeatingId}/remove_from_table?table_id=${encodeURIComponent(tableId)}`,
      {
        method: "POST",
        headers: {
          Accept: "*/*;q=0.5, text/javascript, application/javascript",
          "X-Requested-With": "XMLHttpRequest",
          "X-CSRF-Token": csrfToken,
        },
      }
    );
    if ((res.status === 403 || res.status === 422) && !retriedCsrf) {
      return doRemoveFromTable({ base, eventId, invitationId, tableSeatingId, tableId, retriedCsrf: true });
    }
    if (!res.ok) throw new Error(`הסרה משולחן נכשלה (${res.status}).`);
    const parsed = parsers.parseRemoveFromTableResponse(await res.text());
    if (!parsed.removed) {
      throw new Error("שרת iPlan לא אישר את ההסרה מהשולחן.");
    }
    return { ok: true, tableSeatingId: parsed.tableSeatingId || tableSeatingId };
  }

  async function doUpdateOptionedSeats({
    base,
    eventId,
    invitationId,
    tableSeatingId,
    optionedSeats,
    retriedCsrf = false,
  }) {
    const parsers = getSeatingParsers();
    const csrfToken = await ensureCsrfToken(eventId, retriedCsrf);
    const safeCount = Math.max(0, Math.round(Number(optionedSeats) || 0));
    const body = new URLSearchParams({
      utf8: "✓",
      _method: "patch",
      sm: "optioned_seats",
      origin: "",
      "table_seating[optioned_seats]": String(safeCount),
      commit: "שמירה",
    });
    const res = await fetchWithRetry(
      `${base}/invitations/${invitationId}/table_seatings/${tableSeatingId}/update_special_marking`,
      {
        method: "POST",
        headers: {
          Accept: "*/*;q=0.5, text/javascript, application/javascript",
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          "X-CSRF-Token": csrfToken,
        },
        body: body.toString(),
      }
    );
    if ((res.status === 403 || res.status === 422) && !retriedCsrf) {
      return doUpdateOptionedSeats({
        base,
        eventId,
        invitationId,
        tableSeatingId,
        optionedSeats,
        retriedCsrf: true,
      });
    }
    if (!res.ok) throw new Error(`עדכון רזרבות נכשל (${res.status}).`);
    const parsed = parsers.parseUpdateSpecialMarkingResponse(await res.text());
    if (!parsed.ok) {
      throw new Error("שרת iPlan לא אישר את עדכון סימון הרזרבה.");
    }
    return { ok: true, optionedSeats: parsed.optionedSeats ?? safeCount };
  }

  async function executeSeatingOp({ op, eventId: explicitEventId } = {}) {
    if (!op || !op.kind || !op.invitationId) return { ok: false, error: "פעולת הושבה לא תקינה." };
    if (activeReadPromise) {
      await activeReadPromise.catch(() => {});
    }
    if (seatingOpInProgress) return { ok: false, error: "פעולת הושבה אחרת כבר רצה כעת." };
    seatingOpInProgress = true;
    try {
      const eventId = resolveEventId(explicitEventId);
      const base = `${location.origin}/he-IL/client/events/${eventId}`;
      await ensureCsrfToken(eventId, false);

      if (op.kind === "assign") {
        setBadgeTemporary(`משבץ לשולחן ${op.toTableNum}...`, "#0369a1");
        const res = await doSeatOnTable({
          base,
          eventId,
          invitationId: op.invitationId,
          tableId: op.toTableId,
          shapeId: op.toShapeId,
          existingTableSeatingId: op.existingTableSeatingId || null,
          expectedTableNum: op.toTableNum ?? null,
        });
        const targetOpt = Math.max(0, Math.round(Number(op.targetOptionedSeats) || 0));
        const currentOpt = Math.max(0, Math.round(Number(op.currentOptionedSeats) || 0));
        if (targetOpt !== currentOpt && res.tableSeatingId) {
          await delay(400);
          await doUpdateOptionedSeats({
            base,
            eventId,
            invitationId: op.invitationId,
            tableSeatingId: res.tableSeatingId,
            optionedSeats: targetOpt,
          });
        }
        return { ok: true, kind: "assign", ...res };
      }

      if (op.kind === "remove") {
        setBadgeTemporary(`מסיר משולחן ${op.fromTableNum}...`, "#0369a1");
        const res = await doRemoveFromTable({
          base,
          eventId,
          invitationId: op.invitationId,
          tableSeatingId: op.fromTableSeatingId,
          tableId: op.fromTableId,
        });
        if (Number(op.currentOptionedSeats) > 0 && op.fromTableSeatingId) {
          await delay(400);
          await doUpdateOptionedSeats({
            base,
            eventId,
            invitationId: op.invitationId,
            tableSeatingId: op.fromTableSeatingId,
            optionedSeats: 0,
          });
        }
        return { ok: true, kind: "remove", ...res };
      }

      if (op.kind === "move") {
        setBadgeTemporary(`מעביר משולחן ${op.fromTableNum} ל־${op.toTableNum}...`, "#0369a1");
        const rem = await doRemoveFromTable({
          base,
          eventId,
          invitationId: op.invitationId,
          tableSeatingId: op.fromTableSeatingId,
          tableId: op.fromTableId,
        });
        await delay(800);
        const seat = await doSeatOnTable({
          base,
          eventId,
          invitationId: op.invitationId,
          tableId: op.toTableId,
          shapeId: op.toShapeId,
          existingTableSeatingId: rem.tableSeatingId || op.fromTableSeatingId || null,
          expectedTableNum: op.toTableNum ?? null,
        });
        const targetOpt = Math.max(0, Math.round(Number(op.targetOptionedSeats) || 0));
        const currentOpt = Math.max(0, Math.round(Number(op.currentOptionedSeats) || 0));
        const tsId = seat.tableSeatingId || rem.tableSeatingId || op.fromTableSeatingId;
        if (targetOpt !== currentOpt && tsId) {
          await delay(400);
          await doUpdateOptionedSeats({
            base,
            eventId,
            invitationId: op.invitationId,
            tableSeatingId: tsId,
            optionedSeats: targetOpt,
          });
        }
        return { ok: true, kind: "move", ...seat };
      }

      if (op.kind === "set_reserve") {
        setBadgeTemporary(
          op.toOptionedSeats > 0
            ? `מסמן רזרבה בשולחן ${op.toTableNum}...`
            : `מבטל רזרבה בשולחן ${op.toTableNum}...`,
          "#b45309"
        );
        const res = await doUpdateOptionedSeats({
          base,
          eventId,
          invitationId: op.invitationId,
          tableSeatingId: op.tableSeatingId,
          optionedSeats: op.toOptionedSeats,
        });
        return { ok: true, kind: "set_reserve", ...res };
      }

      return { ok: false, error: `סוג פעולה לא מוכר: ${op.kind}` };
    } catch (err) {
      setBadgeTemporary(`שגיאה בדחיפת הושבה: ${err?.message || "נכשל"}`, "#b91c1c");
      return { ok: false, code: err?.code || "OP_FAILED", error: err?.message || "הפעולה מול iPlan נכשלה." };
    } finally {
      seatingOpInProgress = false;
    }
  }

  async function verifySeatingTable({ tableId, eventId: explicitEventId } = {}) {
    if (!tableId) return { ok: false, error: "חסר מזהה שולחן לאימות." };
    try {
      const parsers = getSeatingParsers();
      const eventId = resolveEventId(explicitEventId);
      const csrfToken = await ensureCsrfToken(eventId, false);
      const res = await fetchWithRetry(
        `${location.origin}/he-IL/client/events/${eventId}/sketch/tables/${encodeURIComponent(tableId)}/table_popup?_=${Date.now()}`,
        {
          method: "GET",
          headers: {
            Accept: "text/javascript, application/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
            "X-CSRF-Token": csrfToken,
          },
        }
      );
      if (!res.ok) throw new Error(`אימות שולחן נכשל (${res.status}).`);
      const parsed = parsers.parseTablePopupResponse(await res.text());
      return { ok: true, ...parsed };
    } catch (err) {
      return { ok: false, code: err?.code || "VERIFY_FAILED", error: err?.message || "אימות השולחן נכשל." };
    }
  }

  async function refreshSeatingStats({ eventId: explicitEventId } = {}) {
    try {
      const eventId = resolveEventId(explicitEventId);
      const csrfToken = await ensureCsrfToken(eventId, false);
      const res = await fetchWithRetry(
        `${location.origin}/he-IL/client/events/${eventId}/sketch/refresh_stats?_=${Date.now()}`,
        {
          method: "GET",
          headers: {
            Accept: "text/javascript, application/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
            "X-CSRF-Token": csrfToken,
          },
        }
      );
      return { ok: res.ok };
    } catch (err) {
      return { ok: false, code: err?.code || "REFRESH_FAILED", error: err?.message || "רענון סטטיסטיקות נכשל." };
    }
  }

  async function runSync({ includeExport = false, forceExport = false, source = "iplan-dom" } = {}) {
    if (!isContextValid()) {
      cleanup();
      return;
    }
    if (syncInProgress || seatingOpInProgress) return;
    syncInProgress = true;

    if (forceExport) {
      badge.style.background = "#1e293b";
      badge.textContent = "מסנכרן עם מערכת החתונה...";
    }

    try {
      const { domRows, exportBase64, filterActive } = await collectPageData({
        includeExport,
        forceExport,
      });

      if (!isContextValid()) {
        cleanup();
        return;
      }

      const res = await chrome.runtime.sendMessage({
        type: "IPLAN_INGEST_FROM_PAGE",
        force: forceExport,
        source,
        domRows,
        exportBase64,
        filterActive,
      });

      if (res && res.ok) {
        const count = res.rowCount || 0;
        //  An invitation just added in iPlan is on screen but not in the stored list: fetch the full export now.
        if (res.unknownDomRows > 0 && !exportBase64 && Date.now() - lastExportFetchedAt > 10_000) {
          syncInProgress = false;
          await runSync({ includeExport: true, forceExport: true, source: "iplan-new-row" });
          return;
        }
        if (res.uploadedToCloud) {
          badge.style.background = "#059669";
          badge.textContent = res.staleInCloud
            ? `המערכת כבר מעודכנת ממחשב אחר ✓ (${count} הזמנות)`
            : `נשמר במערכת החתונה ✓ (${count} הזמנות)`;
        } else {
          badge.style.background = "#b91c1c";
          badge.textContent = `לא נשמר במערכת: ${res.cloudError || "השמירה נכשלה"} (לחצו לנסות שוב)`;
        }
      }
    } catch {
      // אם הקשר התוסף התיישן (בעקבות רענון התוסף), מתנתקים בשקט בלי להציג שגיאה אדומה
      if (!isContextValid()) {
        cleanup();
      }
    } finally {
      syncInProgress = false;
    }
  }

  function onBadgeClick() {
    runSync({ includeExport: true, forceExport: true, source: "badge-click" });
  }

  badge.addEventListener("click", onBadgeClick);

  const messageListener = (msg, _sender, sendResponse) => {
    if (!isContextValid()) {
      cleanup();
      return false;
    }
    if (msg && msg.type === "IPLAN_PAGE_COLLECT") {
      collectPageData({ includeExport: Boolean(msg.includeExport), forceExport: Boolean(msg.forceExport) })
        .then((data) => sendResponse({ ok: true, ...data }))
        .catch((err) => sendResponse({ ok: false, error: err?.message }));
      return true;
    }
    if (msg && msg.type === "IPLAN_SEATING_READ_STATE") {
      readSeatingState(msg.payload || {})
        .then((data) => sendResponse(data))
        .catch((err) => sendResponse({ ok: false, error: err?.message }));
      return true;
    }
    if (msg && msg.type === "IPLAN_SEATING_EXECUTE_OP") {
      executeSeatingOp(msg.payload || {})
        .then((data) => sendResponse(data))
        .catch((err) => sendResponse({ ok: false, error: err?.message }));
      return true;
    }
    if (msg && msg.type === "IPLAN_SEATING_VERIFY_TABLE") {
      verifySeatingTable(msg.payload || {})
        .then((data) => sendResponse(data))
        .catch((err) => sendResponse({ ok: false, error: err?.message }));
      return true;
    }
    if (msg && msg.type === "IPLAN_SEATING_REFRESH_STATS") {
      refreshSeatingStats(msg.payload || {})
        .then((data) => sendResponse(data))
        .catch((err) => sendResponse({ ok: false, error: err?.message }));
      return true;
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(messageListener);

  // סנכרון פסיבי לחלוטין (DOM בלבד — ללא בקשות רשת לשרת iPlan!) בעת עריכת שורות בטבלה
  let debounceTimer = null;
  function schedulePassiveDomSync() {
    if (!isContextValid()) {
      cleanup();
      return;
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      runSync({ includeExport: !isSearchFilterActiveOnPage(), forceExport: false, source: "iplan-dom-change" });
    }, 1500);
  }

  function onChangeEvent() {
    schedulePassiveDomSync();
  }

  document.addEventListener("change", onChangeEvent, true);

  const observer = new MutationObserver((mutations) => {
    if (!isContextValid()) {
      cleanup();
      return;
    }
    for (const m of mutations) {
      const node = m.target?.nodeType === 1 ? m.target : m.target?.parentElement;
      if (!node || badge.contains(node)) continue;
      if (node.closest && node.closest("table")) {
        schedulePassiveDomSync();
        break;
      }
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  function cleanup() {
    if (debounceTimer) clearTimeout(debounceTimer);
    observer.disconnect();
    document.removeEventListener("change", onChangeEvent, true);
    badge.removeEventListener("click", onBadgeClick);
    try {
      chrome.runtime.onMessage.removeListener(messageListener);
    } catch {
      // ignore
    }
  }

  window.__wpIplanCleanup = cleanup;

  // 1. מיד עם טעינת הדף: סריקת DOM פסיבית מיידית (0 עומס על שרת iPlan)
  runSync({ includeExport: false, forceExport: false, source: "iplan-visit-dom" });

  // 2. כעבור 3.5 שניות (אחרי שהדף של iPlan סיים להיטען במלואו): משיכה שקטה של הקובץ המלא אם לא קיים סינון
  setTimeout(() => {
    if (isContextValid() && !isSearchFilterActiveOnPage()) {
      runSync({ includeExport: true, forceExport: false, source: "iplan-visit-export" });
    }
  }, 3500);
})();
