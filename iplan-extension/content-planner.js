// content-planner.js — גשר תקשורת דו-כיווני מאובטח בין מערכת החתונה לבין תוסף ה-Chrome.
// 1. מוגבל במפורש אך ורק לכתובת הייצור של המערכת ול-localhost / 127.0.0.1 (בכל פורט).
// 2. משתמש ב-TARGET_ORIGIN מדויק (ללא "*") בכל window.postMessage ובודק event.origin בכל הודעה נכנסת.
// 3. תומך בסנכרון RSVP מ-iPlan ובדחיפת סידור הושבה חזרה אל iPlan דרך לשונית iPlan פתוחה.
// 4. בודק תקינות הקשר (isContextValid) ומנקה מאזינים בשקט אם התוסף רוענן ברקע.

(function initPlannerBridge() {
  const PRODUCTION_ORIGIN = "https://wedding-planner-vixy.onrender.com";

  function isAllowedPlannerOrigin(origin) {
    if (origin === PRODUCTION_ORIGIN) return true;
    try {
      const u = new URL(origin);
      return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    } catch {
      return false;
    }
  }

  function isContextValid() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  const TARGET_ORIGIN = window.location.origin;
  if (!isAllowedPlannerOrigin(TARGET_ORIGIN)) return;
  if (!isContextValid()) return;

  // Clean up previous listeners if the extension was reloaded and re-injected.
  if (typeof window.__wpPlannerCleanup === "function") {
    try {
      window.__wpPlannerCleanup();
    } catch {
      // ignore
    }
  }

  function postToPage(payload) {
    window.postMessage(payload, TARGET_ORIGIN);
  }

  let onWindowMessage = null;
  let onStorageChanged = null;

  function cleanup() {
    if (onWindowMessage) {
      window.removeEventListener("message", onWindowMessage);
    }
    try {
      if (onStorageChanged && chrome?.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(onStorageChanged);
      }
    } catch {
      // ignore
    }
  }

  async function pushLatestRowsToPage() {
    if (!isContextValid()) {
      cleanup();
      return;
    }
    try {
      const statusRes = await chrome.runtime.sendMessage({ type: "IPLAN_GET_STATUS" });
      if (statusRes?.ok) {
        postToPage({
          type: "WEDDING_PLANNER_IPLAN_EXTENSION_AVAILABLE",
          version: "1.4.0",
          capabilities: { seatingPush: true },
        });
      }
      if (statusRes && Array.isArray(statusRes.rows) && statusRes.rows.length > 0) {
        postToPage({
          type: "WEDDING_PLANNER_IPLAN_ROWS",
          rows: statusRes.rows,
          syncedAt: statusRes.lastSyncState?.syncedAt || "",
        });
      }
    } catch {
      if (!isContextValid()) cleanup();
    }
  }

  onWindowMessage = async (event) => {
    if (!isContextValid()) {
      cleanup();
      return;
    }
    if (event.origin !== TARGET_ORIGIN) return;
    if (event.source !== window || !event.data || typeof event.data !== "object") return;

    if (event.data.type === "WEDDING_PLANNER_REQUEST_IPLAN_ROWS") {
      await pushLatestRowsToPage();
      return;
    }

    if (event.data.type === "WEDDING_PLANNER_REQUEST_IPLAN_SYNC") {
      try {
        const syncRes = await chrome.runtime.sendMessage({
          type: "IPLAN_TRIGGER_SYNC",
          force: true,
          source: "planner-modal",
        });

        if (syncRes && syncRes.ok && Array.isArray(syncRes.rows) && syncRes.rows.length > 0) {
          postToPage({
            type: "WEDDING_PLANNER_IPLAN_ROWS",
            rows: syncRes.rows,
            syncedAt: syncRes.syncedAt,
          });
          return;
        }

        await pushLatestRowsToPage();
      } catch {
        if (!isContextValid()) cleanup();
      }
      return;
    }

    if (event.data.type === "WEDDING_PLANNER_CONFIGURE_EXTENSION" && event.data.config) {
      try {
        await chrome.runtime.sendMessage({
          type: "IPLAN_SAVE_CONFIG",
          config: event.data.config,
        });
        await chrome.runtime.sendMessage({
          type: "IPLAN_TRIGGER_SYNC",
          force: true,
          source: "config-updated",
        });
        await pushLatestRowsToPage();
      } catch {
        if (!isContextValid()) cleanup();
      }
      return;
    }

    if (event.data.type === "WEDDING_PLANNER_IPLAN_SEATING_REQUEST") {
      const requestId = event.data.requestId;
      try {
        const result = await chrome.runtime.sendMessage({
          type: "IPLAN_SEATING_REQUEST",
          action: event.data.action,
          payload: event.data.payload || {},
        });
        postToPage({
          type: "WEDDING_PLANNER_IPLAN_SEATING_RESPONSE",
          requestId,
          result: result || { ok: false, error: "לא התקבלה תשובה מהתוסף." },
        });
      } catch (err) {
        const msg = String(err?.message || "");
        if (!isContextValid() || /Extension context invalidated/i.test(msg)) {
          // Orphaned instance after extension reload: detach silently so the fresh instance responds.
          cleanup();
          return;
        }
        postToPage({
          type: "WEDDING_PLANNER_IPLAN_SEATING_RESPONSE",
          requestId,
          result: { ok: false, error: msg || "תקשורת עם התוסף נכשלה." },
        });
      }
    }
  };

  onStorageChanged = (changes, areaName) => {
    if (!isContextValid()) {
      cleanup();
      return;
    }
    if (areaName === "local" && changes.lastSyncedRows?.newValue) {
      postToPage({
        type: "WEDDING_PLANNER_IPLAN_ROWS",
        rows: changes.lastSyncedRows.newValue,
        syncedAt: changes.lastSyncState?.newValue?.syncedAt || new Date().toISOString(),
      });
    }
  };

  window.addEventListener("message", onWindowMessage);
  try {
    chrome.storage.onChanged.addListener(onStorageChanged);
  } catch {
    // ignore
  }

  window.__wpPlannerCleanup = cleanup;

  // דחיפה ראשונית מיד עם הטעינה
  pushLatestRowsToPage();
})();
