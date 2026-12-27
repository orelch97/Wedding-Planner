import { auditSeatingParity, reconcileSeatingPush } from "./iplanSeatingPush.js";

export const SERIAL_DELAY_MS = 1400;

export function sleep(ms, cancelRef = null) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (cancelRef?.current || Date.now() - start >= ms) {
        resolve();
        return;
      }
      setTimeout(tick, Math.min(150, ms - (Date.now() - start)));
    };
    tick();
  });
}

export function sendSeatingRequest(action, payload = {}, timeoutMs = 45_000) {
  return new Promise((resolve) => {
    const targetOrigin = window.location.origin;
    const requestId = `wp-seat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;
    let sawInvalidatedContext = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      resolve(
        sawInvalidatedContext
          ? {
              ok: false,
              code: "CONTEXT_INVALIDATED",
              error: "התוסף רוענן ברקע — יש לרענן את העמוד (F5) ולנסות שוב.",
            }
          : {
              ok: false,
              code: "TIMEOUT",
              error: "תם הזמן להמתנה לתשובה מהתוסף — ודאו שלשונית iPlan פתוחה ומחוברת.",
            }
      );
    }, timeoutMs);

    function onMessage(event) {
      if (event.origin !== targetOrigin || event.source !== window) return;
      const data = event.data;
      if (
        !data ||
        data.type !== "WEDDING_PLANNER_IPLAN_SEATING_RESPONSE" ||
        data.requestId !== requestId
      ) {
        return;
      }
      if (
        !data.result?.ok &&
        /Extension context invalidated/i.test(String(data.result?.error || ""))
      ) {
        sawInvalidatedContext = true;
        return;
      }
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(data.result || { ok: false, error: "לא התקבלה תשובה מהתוסף." });
    }

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        type: "WEDDING_PLANNER_IPLAN_SEATING_REQUEST",
        requestId,
        action,
        payload,
      },
      targetOrigin
    );
  });
}

let inFlightReadPromise = null;
let autoPushInFlight = null;

export function requestIplanSeatingState() {
  if (inFlightReadPromise) return inFlightReadPromise;
  inFlightReadPromise = sendSeatingRequest("READ_STATE", {}, 60_000).finally(() => {
    inFlightReadPromise = null;
  });
  return inFlightReadPromise;
}

/**
 * Read-only parity audit via the local Chrome extension (ZERO writes to iPlan).
 */
export async function verifySeatingViaExtension({ guests = [], tables = [] } = {}) {
  const state = await requestIplanSeatingState();
  if (!state?.ok) {
    return {
      ok: false,
      error: state?.code || "read_failed",
      message: state?.error || "",
      audit: null,
      source: "extension-verify",
    };
  }
  const checkedAt = new Date().toISOString();
  const audit = {
    ...auditSeatingParity({ guests, tables, iplanState: state }),
    checkedAt,
    lastAttemptAt: checkedAt,
    source: "extension-verify",
    error: null,
  };
  return { ok: true, verifyOnly: true, audit, source: "extension-verify" };
}

/**
 * Quiet background push via the local Chrome extension (used automatically on desktop
 * when Cloud Functions are unavailable/local-dev or when server session needs refresh).
 */
export async function pushSeatingViaExtension({ guests = [], tables = [] } = {}) {
  if (autoPushInFlight) return autoPushInFlight;
  autoPushInFlight = (async () => {
    const state = await requestIplanSeatingState();
    if (!state?.ok) {
      return { ok: false, error: state?.code || "read_failed", message: state?.error || "", audit: null };
    }
    const plan = reconcileSeatingPush({ guests, tables, iplanState: state, includeRemovals: true });
    if (plan.capacityWarnings.length > 0) {
      const checkedAt = new Date().toISOString();
      const audit = {
        ...auditSeatingParity({ guests, tables, iplanState: state }),
        checkedAt,
        lastAttemptAt: checkedAt,
        source: "extension-auto",
        error: null,
      };
      return {
        ok: false,
        error: "capacity_overflow",
        audit,
        remainingCount: plan.stats.totalOperations,
      };
    }
    if (plan.operations.length === 0) {
      const checkedAt = new Date().toISOString();
      const audit = {
        ...auditSeatingParity({ guests, tables, iplanState: state }),
        checkedAt,
        lastAttemptAt: checkedAt,
        source: "extension-auto",
        error: null,
      };
      return { ok: true, audit, appliedCount: 0, remainingCount: 0, source: "extension-auto" };
    }
    let appliedCount = 0;
    let failedCount = 0;
    let firstError = null;
    for (let i = 0; i < plan.operations.length; i++) {
      const op = plan.operations[i];
      const execRes = await sendSeatingRequest("EXECUTE_OP", { op }, 45_000);
      if (execRes?.ok) {
        appliedCount++;
      } else {
        failedCount++;
        if (!firstError) firstError = execRes?.error || "operation_failed";
        if (execRes?.code === "SESSION_EXPIRED" || execRes?.code === "NO_IPLAN_TAB") {
          return {
            ok: false,
            error: execRes.code === "SESSION_EXPIRED" ? "session_expired" : "no_iplan_tab",
            firstError,
            audit: null,
            appliedCount,
            remainingCount: plan.operations.length - appliedCount,
          };
        }
      }
      if (i + 1 < plan.operations.length) {
        await sleep(SERIAL_DELAY_MS, null);
      }
    }
    await sendSeatingRequest("REFRESH_STATS", {}, 15_000);
    const fresh = await requestIplanSeatingState();
    let audit = null;
    if (fresh?.ok) {
      const checkedAt = new Date().toISOString();
      audit = {
        ...auditSeatingParity({ guests, tables, iplanState: fresh }),
        checkedAt,
        lastAttemptAt: checkedAt,
        source: "extension-auto",
        error: null,
      };
    }
    return {
      ok: failedCount === 0,
      error: failedCount > 0 ? "partial_failure" : null,
      firstError,
      audit,
      appliedCount,
      remainingCount: failedCount,
      source: "extension-auto",
    };
  })().finally(() => {
    autoPushInFlight = null;
  });
  return autoPushInFlight;
}
