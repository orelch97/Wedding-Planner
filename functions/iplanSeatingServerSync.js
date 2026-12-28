/* Server-side iPlan seating push: uses the stored iPlan session cookie (`iplan/serverSession`)
 * so seating assignments made on mobile or while the PC is off are pushed automatically to iPlan.
 * Runs strictly serially (one HTTP write at a time) and never touches RSVP fields. */

const parsers = require("./seatingParsers.cjs");
const { IPLAN_SESSION_COOKIE } = require("./iplanServerSync.js");

const IPLAN_ORIGIN = "https://app.iplan.co.il";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const defaultSleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

function sessionExpired() {
  return Object.assign(new Error("The iPlan session has ended."), { code: "session_expired" });
}

function cloudflareBlocked() {
  return Object.assign(new Error("Cloudflare blocked the server request to iPlan."), {
    code: "cloudflare_blocked",
  });
}

function sessionCookieFrom(res) {
  return (
    (res.headers?.getSetCookie?.() || [])
      .map((value) => value.split(";")[0])
      .find((value) => value.startsWith(`${IPLAN_SESSION_COOKIE}=`))
      ?.slice(IPLAN_SESSION_COOKIE.length + 1) || null
  );
}

function looksLikeCloudflareChallenge(status, bodyText = "", res = null) {
  if (res?.headers?.get?.("cf-mitigated") === "challenge") return true;
  if (status === 403 && /cf-mitigated|challenge-platform|Just a moment\.\.\./i.test(bodyText)) {
    return true;
  }
  return false;
}

async function fetchIplan({
  url,
  method = "GET",
  cookieJar,
  headers = {},
  body,
  referer,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  maxRetries = 2,
}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetchImpl(url, {
      method,
      redirect: "manual",
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "he-IL,he;q=0.9",
        Cookie: `${IPLAN_SESSION_COOKIE}=${cookieJar.current}`,
        ...(referer ? { Referer: referer } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body } : {}),
      signal: AbortSignal.timeout(30_000),
    });

    const rotated = sessionCookieFrom(res);
    if (rotated) cookieJar.current = rotated;

    if ([301, 302, 303, 307, 308, 401].includes(res.status)) {
      throw sessionExpired();
    }

    if (res.status === 429 || res.status >= 500) {
      if (attempt < maxRetries) {
        const ra = Number(res.headers?.get?.("retry-after") || 0);
        const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(10_000, ra * 1000) : 1500 * Math.pow(2, attempt);
        await sleepImpl(waitMs);
        continue;
      }
      throw new Error(`iPlan request failed (${res.status}).`);
    }

    return res;
  }
  throw new Error("iPlan request exhausted retries.");
}

async function readIplanSeatingStateServer({
  cookie,
  eventId,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
}) {
  const cookieJar = { initial: cookie, current: cookie };
  const base = `${IPLAN_ORIGIN}/he-IL/client/events/${encodeURIComponent(eventId)}`;
  const sketchUrl = `${base}/sketch`;

  // 1. Sketch HTML -> tables + fresh CSRF token
  const sketchRes = await fetchIplan({
    url: sketchUrl,
    cookieJar,
    headers: { Accept: "text/html,application/xhtml+xml,*/*" },
    fetchImpl,
    sleepImpl,
  });
  const sketchHtml = await sketchRes.text();
  if (looksLikeCloudflareChallenge(sketchRes.status, sketchHtml, sketchRes)) {
    throw cloudflareBlocked();
  }
  if (sketchRes.status === 403) throw sessionExpired();
  if (!sketchRes.ok) throw new Error(`iPlan sketch failed (${sketchRes.status}).`);

  const csrfToken = parsers.extractCsrfToken(sketchHtml);
  if (!csrfToken) throw sessionExpired();
  const tables = parsers.parseSketchTables(sketchHtml);

  const xhrHeaders = {
    Accept: "*/*;q=0.5, text/javascript, application/javascript",
    "X-Requested-With": "XMLHttpRequest",
    "X-CSRF-Token": csrfToken,
  };

  // 2. Invitations grid_api -> invitation_id <-> phone mapping
  const invRes = await fetchIplan({
    url: `${base}/invitations`,
    cookieJar,
    headers: { Accept: "text/html,application/xhtml+xml,*/*" },
    referer: sketchUrl,
    fetchImpl,
    sleepImpl,
  });
  const invHtml = await invRes.text();
  if (looksLikeCloudflareChallenge(invRes.status, invHtml, invRes)) throw cloudflareBlocked();
  if (invRes.status === 403) throw sessionExpired();
  if (!invRes.ok) throw new Error(`iPlan invitations failed (${invRes.status}).`);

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

    const gRes = await fetchIplan({
      url: `${base}/invitations/grid_api?${qp.toString()}`,
      cookieJar,
      headers: xhrHeaders,
      referer: `${base}/invitations`,
      fetchImpl,
      sleepImpl,
    });
    const gText = await gRes.text();
    if (looksLikeCloudflareChallenge(gRes.status, gText, gRes)) throw cloudflareBlocked();
    if (!gRes.ok) throw new Error(`iPlan grid_api failed (${gRes.status}).`);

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
    await sleepImpl(200);
  }

  // 3. Current seating assignments across all pages (filter_rsvp_status=all)
  const seatings = [];
  const seenSeatingIds = new Set();
  for (let page = 1; page <= 60; page++) {
    const sRes = await fetchIplan({
      url: `${base}/sketch/filter_invitations?utf8=%E2%9C%93&filter_free_text=&page=${page}&filter_side=&filter_group=&filter_rsvp_status=all`,
      cookieJar,
      headers: xhrHeaders,
      referer: sketchUrl,
      fetchImpl,
      sleepImpl,
    });
    const sText = await sRes.text();
    if (looksLikeCloudflareChallenge(sRes.status, sText, sRes)) throw cloudflareBlocked();
    if (!sRes.ok) throw new Error(`iPlan filter_invitations page ${page} failed (${sRes.status}).`);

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
    await sleepImpl(180);
  }

  // 4. Ground-truth table_popup fetch for every occupied table so zero seated guests can hide.
  const occupiedTables = tables.filter((t) => Number(t.seatedCount) > 0).slice(0, 50);
  const tablePopups = [];
  for (let i = 0; i < occupiedTables.length; i++) {
    const tbl = occupiedTables[i];
    const pRes = await fetchIplan({
      url: `${base}/sketch/tables/${encodeURIComponent(tbl.tableId)}/table_popup?_=${Date.now()}`,
      cookieJar,
      headers: xhrHeaders,
      referer: sketchUrl,
      fetchImpl,
      sleepImpl,
    });
    const pText = await pRes.text();
    if (looksLikeCloudflareChallenge(pRes.status, pText, pRes)) throw cloudflareBlocked();
    if (!pRes.ok) throw new Error(`iPlan table_popup for table ${tbl.num} failed (${pRes.status}).`);
    const parsedPopup = parsers.parseTablePopupResponse(pText);
    tablePopups.push({
      tableNum: Number(tbl.num),
      tableId: String(tbl.tableId),
      seatedCount: Number(tbl.seatedCount) || 0,
      seatedGuests: parsedPopup.seatedGuests || [],
    });
    if (i + 1 < occupiedTables.length) await sleepImpl(100);
  }

  return {
    cookieJar,
    csrfToken,
    base,
    sketchUrl,
    iplanState: { tables, gridInvitations, seatings, tablePopups },
  };
}

async function serverSeatOnTable({
  base,
  sketchUrl,
  cookieJar,
  csrfToken,
  invitationId,
  tableId,
  shapeId,
  existingTableSeatingId,
  expectedTableNum = null,
  fetchImpl,
  sleepImpl,
}) {
  const postHeaders = {
    Accept: "*/*;q=0.5, text/javascript, application/javascript",
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    "X-Requested-With": "XMLHttpRequest",
    "X-CSRF-Token": csrfToken,
  };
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

  let lastError = "iPlan did not confirm seat_on_table.";
  for (const variant of variants) {
    const body = new URLSearchParams(variant.params);
    const res = await fetchIplan({
      url: `${base}/invitations/${encodeURIComponent(invitationId)}/table_seatings/seat_on_table`,
      method: "POST",
      cookieJar,
      headers: postHeaders,
      body: body.toString(),
      referer: sketchUrl,
      fetchImpl,
      sleepImpl,
    });
    const text = await res.text();
    if (looksLikeCloudflareChallenge(res.status, text, res)) throw cloudflareBlocked();
    if (!res.ok) {
      lastError = `seat_on_table failed (${res.status}, ${variant.label}).`;
      continue;
    }
    const parsed = parsers.parseSeatOnTableResponse(text);
    const tableOk =
      expectedTableNum == null ||
      parsed.tableNum == null ||
      Number(parsed.tableNum) === Number(expectedTableNum);
    if (parsed.seated && tableOk) {
      return { ...parsed, usedVariant: variant.label };
    }
    lastError = `iPlan did not confirm seat_on_table (${variant.label}, table=${parsed.tableNum ?? "?"}, expected=${expectedTableNum ?? "?"}).`;
  }
  throw new Error(lastError);
}

async function serverRemoveFromTable({
  base,
  sketchUrl,
  cookieJar,
  csrfToken,
  invitationId,
  tableSeatingId,
  tableId,
  fetchImpl,
  sleepImpl,
}) {
  const res = await fetchIplan({
    url: `${base}/invitations/${encodeURIComponent(invitationId)}/table_seatings/${encodeURIComponent(tableSeatingId)}/remove_from_table?table_id=${encodeURIComponent(tableId)}`,
    method: "POST",
    cookieJar,
    headers: {
      Accept: "*/*;q=0.5, text/javascript, application/javascript",
      "X-Requested-With": "XMLHttpRequest",
      "X-CSRF-Token": csrfToken,
    },
    referer: sketchUrl,
    fetchImpl,
    sleepImpl,
  });
  const text = await res.text();
  if (looksLikeCloudflareChallenge(res.status, text, res)) throw cloudflareBlocked();
  if (!res.ok) throw new Error(`remove_from_table failed (${res.status}).`);
  const parsed = parsers.parseRemoveFromTableResponse(text);
  if (!parsed.removed) throw new Error("iPlan did not confirm remove_from_table.");
  return parsed;
}

async function serverUpdateOptionedSeats({
  base,
  sketchUrl,
  cookieJar,
  csrfToken,
  invitationId,
  tableSeatingId,
  optionedSeats,
  fetchImpl,
  sleepImpl,
}) {
  const safeCount = Math.max(0, Math.round(Number(optionedSeats) || 0));
  const body = new URLSearchParams({
    utf8: "✓",
    _method: "patch",
    sm: "optioned_seats",
    origin: "",
    "table_seating[optioned_seats]": String(safeCount),
    commit: "שמירה",
  });
  const res = await fetchIplan({
    url: `${base}/invitations/${encodeURIComponent(invitationId)}/table_seatings/${encodeURIComponent(tableSeatingId)}/update_special_marking`,
    method: "POST",
    cookieJar,
    headers: {
      Accept: "*/*;q=0.5, text/javascript, application/javascript",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      "X-CSRF-Token": csrfToken,
    },
    body: body.toString(),
    referer: sketchUrl,
    fetchImpl,
    sleepImpl,
  });
  const text = await res.text();
  if (looksLikeCloudflareChallenge(res.status, text, res)) throw cloudflareBlocked();
  if (!res.ok) throw new Error(`update_special_marking failed (${res.status}).`);
  const parsed = parsers.parseUpdateSpecialMarkingResponse(text);
  if (!parsed.ok) throw new Error("iPlan did not confirm update_special_marking.");
  return parsed;
}

async function syncWeddingSeatingToIplan({
  weddingDocRef,
  cookie,
  eventId = "284821",
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  opDelayMs = 900,
  verifyOnly = false,
}) {
  const [{ reconcileSeatingPush, auditSeatingParity }, { ENTITIES }] = await Promise.all([
    import("./shared/iplanSeatingPush.js"),
    import("./shared/entityMap.js"),
  ]);

  const [guestSnap, tableSnap] = await Promise.all([
    weddingDocRef.collection("guests").get(),
    weddingDocRef.collection("tables").get(),
  ]);

  // Filter soft-deleted docs (`deletedAt`) on BOTH guests and tables so deleting an entire table
  // in Wedding Planner removes all of its guests from that table in iPlan.
  const guests = guestSnap.docs
    .map((d) => d.data())
    .filter((d) => !d.deletedAt)
    .map((d) => ENTITIES.guests.fromDoc(d));
  const tables = tableSnap.docs
    .map((d) => d.data())
    .filter((d) => !d.deletedAt)
    .map((d) => ENTITIES.tables.fromDoc(d));

  // Technical guard: if guests collection is completely empty, do not touch iPlan.
  if (guests.length === 0) {
    return {
      ok: true,
      noop: true,
      verifyOnly: Boolean(verifyOnly),
      audit: null,
      appliedCount: 0,
      assignCount: 0,
      moveCount: 0,
      removeCount: 0,
      unchangedCount: 0,
      skippedCount: 0,
      remainingCount: 0,
      refreshedCookie: null,
    };
  }

  const { cookieJar, csrfToken, base, sketchUrl, iplanState } = await readIplanSeatingStateServer({
    cookie,
    eventId,
    fetchImpl,
    sleepImpl,
  });

  const getRefreshedCookie = () =>
    cookieJar.current !== cookieJar.initial ? cookieJar.current : null;

  if (verifyOnly) {
    const audit = auditSeatingParity({ guests, tables, iplanState });
    return {
      ok: true,
      verifyOnly: true,
      audit,
      appliedCount: 0,
      assignCount: 0,
      moveCount: 0,
      removeCount: 0,
      unchangedCount: audit.summary.matchedRecords,
      skippedCount: audit.summary.unverifiableCount,
      remainingCount: audit.summary.fixableCount,
      refreshedCookie: getRefreshedCookie(),
    };
  }

  const plan = reconcileSeatingPush({
    guests,
    tables,
    iplanState,
    includeRemovals: true,
  });

  if (plan.capacityWarnings.length > 0) {
    const audit = auditSeatingParity({ guests, tables, iplanState });
    return {
      ok: false,
      error: "capacity_overflow",
      capacityWarnings: plan.capacityWarnings,
      audit,
      appliedCount: 0,
      assignCount: 0,
      moveCount: 0,
      removeCount: 0,
      unchangedCount: plan.stats.unchangedCount,
      skippedCount: plan.stats.skippedCount,
      remainingCount: plan.stats.totalOperations,
      refreshedCookie: getRefreshedCookie(),
    };
  }

  if (plan.operations.length === 0) {
    const audit = auditSeatingParity({ guests, tables, iplanState });
    return {
      ok: true,
      audit,
      appliedCount: 0,
      assignCount: 0,
      moveCount: 0,
      removeCount: 0,
      unchangedCount: plan.stats.unchangedCount,
      skippedCount: plan.stats.skippedCount,
      remainingCount: 0,
      refreshedCookie: getRefreshedCookie(),
    };
  }

  let assignCount = 0;
  let moveCount = 0;
  let removeCount = 0;
  let reserveCount = 0;
  let failedCount = 0;
  let firstError = null;

  for (let i = 0; i < plan.operations.length; i++) {
    const op = plan.operations[i];
    try {
      if (op.kind === "assign") {
        const seatRes = await serverSeatOnTable({
          base,
          sketchUrl,
          cookieJar,
          csrfToken,
          invitationId: op.invitationId,
          tableId: op.toTableId,
          shapeId: op.toShapeId,
          existingTableSeatingId: op.existingTableSeatingId || null,
          expectedTableNum: op.toTableNum ?? null,
          fetchImpl,
          sleepImpl,
        });
        const targetOpt = Math.max(0, Math.round(Number(op.targetOptionedSeats) || 0));
        const currentOpt = Math.max(0, Math.round(Number(op.currentOptionedSeats) || 0));
        if (targetOpt !== currentOpt && seatRes.tableSeatingId) {
          const pauseMs = opDelayMs > 0 ? Math.min(400, opDelayMs) : 0;
          if (pauseMs > 0) await sleepImpl(pauseMs);
          await serverUpdateOptionedSeats({
            base,
            sketchUrl,
            cookieJar,
            csrfToken,
            invitationId: op.invitationId,
            tableSeatingId: seatRes.tableSeatingId,
            optionedSeats: targetOpt,
            fetchImpl,
            sleepImpl,
          });
        }
        assignCount++;
      } else if (op.kind === "remove") {
        await serverRemoveFromTable({
          base,
          sketchUrl,
          cookieJar,
          csrfToken,
          invitationId: op.invitationId,
          tableSeatingId: op.fromTableSeatingId,
          tableId: op.fromTableId,
          fetchImpl,
          sleepImpl,
        });
        if (Number(op.currentOptionedSeats) > 0 && op.fromTableSeatingId) {
          const pauseMs = opDelayMs > 0 ? Math.min(400, opDelayMs) : 0;
          if (pauseMs > 0) await sleepImpl(pauseMs);
          await serverUpdateOptionedSeats({
            base,
            sketchUrl,
            cookieJar,
            csrfToken,
            invitationId: op.invitationId,
            tableSeatingId: op.fromTableSeatingId,
            optionedSeats: 0,
            fetchImpl,
            sleepImpl,
          });
        }
        removeCount++;
      } else if (op.kind === "move") {
        const rem = await serverRemoveFromTable({
          base,
          sketchUrl,
          cookieJar,
          csrfToken,
          invitationId: op.invitationId,
          tableSeatingId: op.fromTableSeatingId,
          tableId: op.fromTableId,
          fetchImpl,
          sleepImpl,
        });
        const movePauseMs = opDelayMs > 0 ? Math.min(800, opDelayMs) : 0;
        if (movePauseMs > 0) await sleepImpl(movePauseMs);
        const seatRes = await serverSeatOnTable({
          base,
          sketchUrl,
          cookieJar,
          csrfToken,
          invitationId: op.invitationId,
          tableId: op.toTableId,
          shapeId: op.toShapeId,
          existingTableSeatingId: rem.tableSeatingId || op.fromTableSeatingId || null,
          expectedTableNum: op.toTableNum ?? null,
          fetchImpl,
          sleepImpl,
        });
        const targetOpt = Math.max(0, Math.round(Number(op.targetOptionedSeats) || 0));
        const currentOpt = Math.max(0, Math.round(Number(op.currentOptionedSeats) || 0));
        const tsId = seatRes.tableSeatingId || rem.tableSeatingId || op.fromTableSeatingId;
        if (targetOpt !== currentOpt && tsId) {
          const pauseMs = opDelayMs > 0 ? Math.min(400, opDelayMs) : 0;
          if (pauseMs > 0) await sleepImpl(pauseMs);
          await serverUpdateOptionedSeats({
            base,
            sketchUrl,
            cookieJar,
            csrfToken,
            invitationId: op.invitationId,
            tableSeatingId: tsId,
            optionedSeats: targetOpt,
            fetchImpl,
            sleepImpl,
          });
        }
        moveCount++;
      } else if (op.kind === "set_reserve") {
        await serverUpdateOptionedSeats({
          base,
          sketchUrl,
          cookieJar,
          csrfToken,
          invitationId: op.invitationId,
          tableSeatingId: op.tableSeatingId,
          optionedSeats: op.toOptionedSeats,
          fetchImpl,
          sleepImpl,
        });
        reserveCount++;
      }
    } catch (err) {
      if (err?.code === "session_expired" || err?.code === "cloudflare_blocked") {
        err.refreshedCookie = getRefreshedCookie();
        throw err;
      }
      failedCount++;
      if (!firstError) firstError = err?.message || "operation_failed";
    }

    if (i + 1 < plan.operations.length && opDelayMs > 0) {
      await sleepImpl(opDelayMs);
    }
  }

  // Refresh iPlan stats best-effort.
  await fetchIplan({
    url: `${base}/sketch/refresh_stats?_=${Date.now()}`,
    cookieJar,
    headers: {
      Accept: "text/javascript, application/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      "X-CSRF-Token": csrfToken,
    },
    referer: sketchUrl,
    fetchImpl,
    sleepImpl,
  }).catch(() => {});

  // Re-read live iPlan state after writes to produce a true post-write parity audit.
  let audit = null;
  try {
    const postRead = await readIplanSeatingStateServer({
      cookie: cookieJar.current,
      eventId,
      fetchImpl,
      sleepImpl,
    });
    if (postRead.cookieJar.current && postRead.cookieJar.current !== postRead.cookieJar.initial) {
      cookieJar.current = postRead.cookieJar.current;
    }
    audit = auditSeatingParity({ guests, tables, iplanState: postRead.iplanState });
  } catch (err) {
    if (err?.code === "session_expired" || err?.code === "cloudflare_blocked") {
      err.refreshedCookie = getRefreshedCookie();
      throw err;
    }
  }

  const appliedCount = assignCount + moveCount + removeCount + reserveCount;
  return {
    ok: failedCount === 0,
    error: failedCount > 0 ? "partial_failure" : null,
    firstError,
    audit,
    appliedCount,
    assignCount,
    moveCount,
    removeCount,
    reserveCount,
    failedCount,
    unchangedCount: plan.stats.unchangedCount,
    skippedCount: plan.stats.skippedCount,
    remainingCount: failedCount,
    refreshedCookie: getRefreshedCookie(),
  };
}

module.exports = {
  readIplanSeatingStateServer,
  syncWeddingSeatingToIplan,
};
