// GENERATED from iplan-extension/seating-parsers.js by scripts/sync-functions-shared.mjs — edit the source, not this copy.
// seating-parsers.js — Classic (non-module) script loaded before content-iplan.js.
// Pure string parsers for iPlan's Rails/UJS seating & grid responses.
// Attaches helpers to globalThis.__wpIplanSeatingParsers so both Chrome MV3
// content scripts and Node vm unit tests execute the exact same code.

(function attachIplanSeatingParsers(root) {
  function decodeHtmlEntities(str) {
    return String(str ?? "")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&");
  }

  function unescapeRailsJs(str) {
    return String(str ?? "")
      .replace(/\\u003c/gi, "<")
      .replace(/\\u003e/gi, ">")
      .replace(/\\u0026/gi, "&")
      .replace(/\\u0027/gi, "'")
      .replace(/\\u0022/gi, '"')
      .replace(/\\\//g, "/")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }

  function stripTags(html) {
    return decodeHtmlEntities(String(html ?? "").replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
  }

  function extractCsrfToken(html) {
    const src = String(html ?? "");
    const m1 = src.match(/<meta[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)["']/i);
    if (m1) return m1[1];
    const m2 = src.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']csrf-token["']/i);
    return m2 ? m2[1] : "";
  }

  function extractServerParams(html) {
    const decoded = decodeHtmlEntities(String(html ?? ""));
    const marker = decoded.indexOf('"server_params":');
    if (marker < 0) return null;
    const start = decoded.indexOf("{", marker);
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = start;
    for (; end < decoded.length; end++) {
      const ch = decoded[end];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) break;
    }
    if (depth !== 0) return null;
    try {
      return JSON.parse(decoded.slice(start, end + 1));
    } catch {
      return null;
    }
  }

  function parseSketchTables(html) {
    const src = String(html ?? "");
    const byNum = new Map();

    const shapeRegex = /<g[^>]*class=["'][^"']*sketch_shape[^"']*["'][^>]*data-init_model=["']([^"']+)["'][^>]*>/gi;
    for (const match of src.matchAll(shapeRegex)) {
      const rawJson = decodeHtmlEntities(match[1]);
      let obj;
      try {
        obj = JSON.parse(rawJson);
      } catch {
        continue;
      }
      if (!obj || !obj.table || obj.table.num == null) continue;
      const num = Number(obj.table.num);
      if (!Number.isFinite(num)) continue;
      const tableId = String(obj.table.id ?? obj.table_id ?? "");
      const shapeId = String(obj.id ?? "");
      if (!tableId || !shapeId) continue;
      if (!byNum.has(num)) {
        byNum.set(num, {
          num,
          tableId,
          shapeId,
          seatsCount: Number(obj.table.seats_count) || 12,
          seatedCount: Number(obj.table.seated_total_guests_count) || 0,
          seatedOptionedCount: Number(obj.table.seated_optioned_guests_count) || 0,
          name: String(obj.name || ""),
        });
      }
    }

    // Fallback: parse div.table elements if sketch_shape JSON was absent.
    if (byNum.size === 0) {
      const divRegex = /<div[^>]*class=["'][^"']*\btable\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
      for (const match of src.matchAll(divRegex)) {
        const tag = match[0].slice(0, match[0].indexOf(">") + 1);
        const tableId = tag.match(/data-id=["'](\d+)["']/i)?.[1] || "";
        const shapeId = tag.match(/data-shape_id=["'](\d+)["']/i)?.[1] || "";
        const numText = match[1].match(/class=["'][^"']*count[^"']*["'][^>]*>\s*(\d+)\s*</i)?.[1];
        const capText = match[1].match(/\((\d+)\s*\/\s*(\d+)\)/);
        const num = numText != null ? Number(numText) : NaN;
        if (!tableId || !shapeId || !Number.isFinite(num) || byNum.has(num)) continue;
        byNum.set(num, {
          num,
          tableId,
          shapeId,
          seatsCount: capText ? Number(capText[2]) : 12,
          seatedCount: capText ? Number(capText[1]) : 0,
          seatedOptionedCount: 0,
          name: "",
        });
      }
    }

    return Array.from(byNum.values()).sort((a, b) => a.num - b.num);
  }

  function extractPhonesFromText(text) {
    const matches = String(text ?? "").match(/0[2345789][\d\s-]{7,11}/g) || [];
    const unique = [];
    for (const raw of matches) {
      const cleaned = raw.replace(/\s+/g, "").trim();
      const digits = cleaned.replace(/\D/g, "");
      if (digits.length >= 9 && digits.length <= 10 && !unique.includes(cleaned)) {
        unique.push(cleaned);
      }
    }
    return unique;
  }

  function parseGridInvitations(jsOrHtml) {
    const raw = String(jsOrHtml ?? "");
    const html = /\\"|\\'|\\\//.test(raw) ? unescapeRailsJs(raw) : raw;
    const rows = [];
    const seen = new Set();

    const rowRegex = /<tr[^>]*class=["'][^"']*\bgrid_row\b[^"']*["'][^>]*>[\s\S]*?<\/tr>/gi;
    for (const match of html.matchAll(rowRegex)) {
      const tr = match[0];
      const openTag = tr.slice(0, tr.indexOf(">") + 1);
      const invitationId = openTag.match(/data-id=["'](\d+)["']/i)?.[1] || "";
      if (!invitationId || seen.has(invitationId)) continue;
      seen.add(invitationId);

      const tds = Array.from(tr.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/gi)).map((m) => ({
        attrs: m[1] || "",
        html: m[2] || "",
      }));

      const titleAttr = openTag.match(/data-row_title=["']([^"']*)["']/i)?.[1];
      const name = decodeHtmlEntities(titleAttr != null ? titleAttr : stripTags(tds[1]?.html || "")).trim();

      const invitedAttr =
        tds[2]?.attrs.match(/data-invited_guests_count=["'](\d+)["']/i)?.[1] ||
        tr.match(/data-invited_guests_count=["'](\d+)["']/i)?.[1];
      const invitedFromCell = stripTags(tds[2]?.html || "").replace(/[^\d]/g, "");
      const invited = Math.max(1, Number(invitedAttr || invitedFromCell) || 1);

      let phones = tds[5] ? extractPhonesFromText(stripTags(tds[5].html)) : [];
      if (phones.length === 0) {
        phones = extractPhonesFromText(tds.map((td) => stripTags(td.html)).join(" "));
      }

      rows.push({ invitationId, name, invited, phones });
    }

    return rows;
  }

  function extractInvitationTitle(blockHtml) {
    const tdMatch = blockHtml.match(/<td[^>]*class=["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
    if (!tdMatch) return "";
    const withoutQtip = tdMatch[1]
      .replace(/<div[^>]*class=["'][^"']*qtipContents[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, "")
      .replace(/<span[^>]*class=["'][^"']*qtipTarget[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, "");
    return stripTags(withoutQtip);
  }

  function parseOptionedSeatsFromHtml(fragment) {
    const src = String(fragment ?? "");
    const qtipMatch = src.match(/רזרבות\s*:\s*<\/span>\s*<span[^>]*class=["'][^"']*\bvalue\b[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i);
    if (qtipMatch) return Number(qtipMatch[1]);
    return null;
  }

  function parseInvitationBlock(blockHtml, headerAttrs = "") {
    const classes = headerAttrs.match(/class=["']([^"']*)["']/i)?.[1] || "";
    const classTokens = classes.split(/\s+/).filter(Boolean);
    const invitationId = headerAttrs.match(/data-id=["'](\d+)["']/i)?.[1] || "";
    const neededRaw = headerAttrs.match(/data-needed_seats=["'](\d+)["']/i)?.[1];
    const neededSeats = neededRaw != null && Number.isFinite(Number(neededRaw)) ? Number(neededRaw) : 1;
    const isNotSeated = classTokens.includes("not_seated");
    const seated = !isNotSeated && classTokens.includes("seated");
    const splitted = !classTokens.includes("unsplitted") && classTokens.includes("splitted");
    const name = extractInvitationTitle(blockHtml);

    const optBoxMatch = blockHtml.match(/<td[^>]*class=["'][^"']*\boptioned_guests\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
    const optNumMatch = optBoxMatch?.[1]?.match(/<span[^>]*class=["'][^"']*\bvmiddle\b[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i);
    const invOptionedSeats = optNumMatch ? Number(optNumMatch[1]) : 0;

    const entries = [];
    const trRegex = /<tr([^>]*class=["'][^"']*\btable_seating\b[^"']*["'][^>]*)>([\s\S]*?)<\/tr>/gi;
    const trMatches = Array.from(blockHtml.matchAll(trRegex));
    for (const trMatch of trMatches) {
      const trAttrs = trMatch[1] || "";
      const trBody = trMatch[2] || "";
      const trClasses = (trAttrs.match(/class=["']([^"']*)["']/i)?.[1] || "").split(/\s+/);
      const entrySeated = !trClasses.includes("not_seated") && trClasses.includes("seated");
      const tableSeatingId =
        trAttrs.match(/data-id=["'](\d+)["']/i)?.[1] ||
        trBody.match(/table_seating_drag_contents[^>]*data-id=["'](\d+)["']/i)?.[1] ||
        trBody.match(/data-id=["'](\d+)["'][^>]*table_seating_drag_contents/i)?.[1] ||
        null;
      const entrySeatsRaw = trAttrs.match(/data-needed_seats=["'](\d+)["']/i)?.[1];
      const entrySeats =
        entrySeatsRaw != null && Number.isFinite(Number(entrySeatsRaw))
          ? Number(entrySeatsRaw)
          : neededSeats;

      const atTableMatch = trBody.match(/<td[^>]*class=["'][^"']*\bat_table\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
      const tableNumRaw = atTableMatch?.[1]?.match(/<span[^>]*class=["'][^"']*\bcount\b[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i)?.[1];
      const tableNum = tableNumRaw != null ? Number(tableNumRaw) : null;

      const parsedEntryOpt = parseOptionedSeatsFromHtml(trBody);
      const entryOptionedSeats =
        parsedEntryOpt != null
          ? parsedEntryOpt
          : trMatches.length === 1
          ? invOptionedSeats
          : 0;

      entries.push({
        tableSeatingId,
        seated: entrySeated,
        neededSeats: entrySeats,
        optionedSeats: Number.isFinite(entryOptionedSeats) ? entryOptionedSeats : 0,
        tableNum: Number.isFinite(tableNum) ? tableNum : null,
      });
    }

    const totalOptionedFromEntries = entries.reduce((sum, e) => sum + (Number(e.optionedSeats) || 0), 0);
    const optionedSeats = Math.max(invOptionedSeats, totalOptionedFromEntries);

    return {
      invitationId,
      name,
      neededSeats,
      optionedSeats,
      seated,
      splitted,
      entries,
    };
  }

  function parseFilterInvitationsPage(jsText) {
    const raw = String(jsText ?? "");
    const submitsNext = /controller\._filterBarAPI\(\)\.el\.find\(['"]form['"]\)\.submit\(\)/.test(raw);
    const finished = /controller\.onAjaxSearchResults\(\);/.test(raw);
    const hasNextPage = submitsNext && !finished;

    const html = unescapeRailsJs(raw);
    const items = [];
    const seen = new Set();

    const starts = Array.from(html.matchAll(/<div([^>]*\binvitation\b[^>]*)>/gi)).filter((m) => {
      const attrs = m[1] || "";
      const cls = attrs.match(/class=["']([^"']*)["']/i)?.[1] || "";
      return /\binvitation\b/.test(cls) && /data-id=["']\d+["']/i.test(attrs);
    });

    for (let i = 0; i < starts.length; i++) {
      const m = starts[i];
      const startIdx = m.index + m[0].length;
      const endIdx = i + 1 < starts.length ? starts[i + 1].index : html.length;
      const parsed = parseInvitationBlock(html.slice(startIdx, endIdx), m[1]);
      if (!parsed.invitationId || seen.has(parsed.invitationId)) continue;
      seen.add(parsed.invitationId);
      items.push(parsed);
    }

    return { items, hasNextPage };
  }

  function parseSeatOnTableResponse(jsText) {
    const raw = String(jsText ?? "");
    const hasInvUpdate = raw.includes("onAjaxInvitationUpdate");
    const html = unescapeRailsJs(raw);

    let seated = false;
    let tableSeatingId = null;
    let tableNum = null;

    if (hasInvUpdate) {
      const startMatch = html.match(/<div([^>]*class=["'][^"']*\binvitation\b[^"']*["'][^>]*data-id=["']\d+["'][^>]*)>/i);
      if (startMatch) {
        const block = parseInvitationBlock(html.slice(startMatch.index + startMatch[0].length), startMatch[1]);
        seated = block.seated || block.entries.some((e) => e.seated && e.tableNum != null);
        const seatedEntry = block.entries.find((e) => e.seated) || block.entries[0];
        tableSeatingId = seatedEntry?.tableSeatingId || null;
        tableNum = seatedEntry?.tableNum ?? null;
      }
    }

    let seatedCount = null;
    const shapeMatch = decodeHtmlEntities(html).match(/seated_total_guests_count["']?\s*[:=]\s*(\d+)/i);
    if (shapeMatch) seatedCount = Number(shapeMatch[1]);

    return {
      ok: hasInvUpdate && seated,
      seated,
      tableSeatingId,
      tableNum,
      seatedCount,
    };
  }

  function parseRemoveFromTableResponse(jsText) {
    const raw = String(jsText ?? "");
    const hasInvUpdate = raw.includes("onAjaxInvitationUpdate");
    const html = unescapeRailsJs(raw);

    let removed = false;
    let tableSeatingId = null;

    if (hasInvUpdate) {
      const startMatch = html.match(/<div([^>]*class=["'][^"']*\binvitation\b[^"']*["'][^>]*data-id=["']\d+["'][^>]*)>/i);
      if (startMatch) {
        const block = parseInvitationBlock(html.slice(startMatch.index + startMatch[0].length), startMatch[1]);
        const anySeated = block.seated || block.entries.some((e) => e.seated);
        removed = !anySeated;
        tableSeatingId = block.entries[0]?.tableSeatingId || null;
      }
    }

    return {
      ok: hasInvUpdate && removed,
      removed,
      tableSeatingId,
    };
  }

  function parseTablePopupResponse(jsText) {
    const raw = String(jsText ?? "");
    const html = unescapeRailsJs(raw);

    const numMatch = html.match(/<span[^>]*class=["'][^"']*\bnum\b[^"']*["'][^>]*>\s*#?(\d+)\s*<\/span>/i);
    const tableNum = numMatch ? Number(numMatch[1]) : null;

    const seatedGuests = [];
    const starts = Array.from(html.matchAll(/<div([^>]*\btable_seating\b[^>]*)>/gi)).filter((m) => {
      const attrs = m[1] || "";
      const cls = attrs.match(/class=["']([^"']*)["']/i)?.[1] || "";
      return /\btable_seating\b/.test(cls) && /data-id=["']\d+["']/i.test(attrs);
    });

    for (let i = 0; i < starts.length; i++) {
      const m = starts[i];
      const tableSeatingId = (m[1] || "").match(/data-id=["'](\d+)["']/i)?.[1] || null;
      const startIdx = m.index + m[0].length;
      const endIdx = i + 1 < starts.length ? starts[i + 1].index : html.length;
      const chunk = html.slice(startIdx, endIdx);

      const invitationId = chunk.match(/invitations\/(\d+)\/table_seatings\//i)?.[1] || null;
      const seatsMatch =
        chunk.match(/<td[^>]*class=["'][^"']*\bguests\b[^"']*["'][^>]*>[\s\S]*?<span[^>]*class=["'][^"']*\bcount\b[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i) ||
        chunk.match(/<span[^>]*class=["'][^"']*\bcount\b[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i);
      const seats = seatsMatch ? Number(seatsMatch[1]) : null;
      const titleMatch =
        chunk.match(/<div[^>]*class=["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
        chunk.match(/<td[^>]*class=["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
      const name = titleMatch ? stripTags(titleMatch[1]) : "";

      seatedGuests.push({ invitationId, tableSeatingId, seats, name });
    }

    return { tableNum, seatedGuests };
  }

  function parseUpdateSpecialMarkingResponse(jsText) {
    const raw = String(jsText ?? "");
    const html = unescapeRailsJs(raw);
    const ok =
      raw.includes("onAjaxUpdateRows") ||
      raw.includes("onAjaxInvitationUpdate") ||
      raw.includes("bsRemoteModal.hide");
    let optionedSeats = null;
    const gridCountMatch = html.match(/<div[^>]*class=["'][^"']*\brenderer\s+special_marking\b[^"']*["'][^>]*>\s*<div[^>]*class=["'][^"']*\btable_seating\b[^"']*["'][^>]*>\s*<span[^>]*class=["'][^"']*\bcount\b[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i);
    if (gridCountMatch) {
      optionedSeats = Number(gridCountMatch[1]);
    } else {
      const qtipOpt = parseOptionedSeatsFromHtml(html);
      if (qtipOpt != null) {
        optionedSeats = qtipOpt;
      } else if (/<div[^>]*class=["'][^"']*\brenderer\s+special_marking\b[^"']*["'][^>]*>\s*<\/div>/i.test(html)) {
        optionedSeats = 0;
      }
    }
    return { ok, optionedSeats };
  }

  const api = {
    decodeHtmlEntities,
    unescapeRailsJs,
    extractCsrfToken,
    extractServerParams,
    parseSketchTables,
    parseGridInvitations,
    parseFilterInvitationsPage,
    parseSeatOnTableResponse,
    parseRemoveFromTableResponse,
    parseTablePopupResponse,
    parseUpdateSpecialMarkingResponse,
  };
  root.__wpIplanSeatingParsers = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(globalThis);
