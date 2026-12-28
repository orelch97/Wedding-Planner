import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
  extractTableNumber,
  reconcileSeatingPush,
  auditSeatingParity,
  computeSeatingSignature,
  formatSeatingOpLabel,
} from "../src/lib/iplanSeatingPush.js";

function loadSeatingParsers() {
  const code = fs.readFileSync(new URL("../iplan-extension/seating-parsers.js", import.meta.url), "utf8");
  const context = { globalThis: {} };
  vm.runInNewContext(code, context, { filename: "seating-parsers.js" });
  const raw = context.globalThis.__wpIplanSeatingParsers;
  // Normalize cross-realm objects/arrays returned from the VM sandbox so assert/strict matches prototypes.
  return Object.fromEntries(
    Object.entries(raw).map(([k, fn]) => [
      k,
      (...args) => {
        const res = fn(...args);
        return res && typeof res === "object" ? JSON.parse(JSON.stringify(res)) : res;
      },
    ])
  );
}

const parsers = loadSeatingParsers();
let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

console.log("\niPlan Seating Push Tests\n");

check("parseSketchTables reads tables from sketch_shape data-init_model JSON", () => {
  const html = `
    <meta name="csrf-token" content="abc123" />
    <g class="sketch_shape" data-init_model="{&quot;x&quot;:100,&quot;y&quot;:200,&quot;id&quot;:&quot;13786877&quot;,&quot;name&quot;:&quot;שולחן מרובע 12&quot;,&quot;table_id&quot;:9304200,&quot;table&quot;:{&quot;id&quot;:9304200,&quot;num&quot;:5,&quot;seats_count&quot;:12,&quot;seated_total_guests_count&quot;:2}}">
    </g>
    <g class="sketch_shape" data-init_model="{&quot;x&quot;:300,&quot;y&quot;:400,&quot;id&quot;:&quot;13786910&quot;,&quot;name&quot;:&quot;אבירים 24&quot;,&quot;table_id&quot;:9304235,&quot;table&quot;:{&quot;id&quot;:9304235,&quot;num&quot;:35,&quot;seats_count&quot;:24,&quot;seated_total_guests_count&quot;:0}}">
    </g>
    <g class="sketch_shape" data-init_model="{&quot;id&quot;:&quot;999&quot;,&quot;seatable&quot;:false}">
    </g>
  `;
  assert.equal(parsers.extractCsrfToken(html), "abc123");
  const tables = parsers.parseSketchTables(html);
  assert.equal(tables.length, 2);
  assert.deepEqual(tables[0], {
    num: 5,
    tableId: "9304200",
    shapeId: "13786877",
    seatsCount: 12,
    seatedCount: 2,
    seatedOptionedCount: 0,
    name: "שולחן מרובע 12",
  });
  assert.equal(tables[1].num, 35);
  assert.equal(tables[1].seatsCount, 24);
});

check("parseGridInvitations extracts invitation_id, name, invited, and phone from Rails JS", () => {
  const js = `
    $('tbody').html("<tr class=\\"grid_row\\" data-id=\\"1001\\" data-row_title=\\"משפחת בדיקה\\"><td class=\\"selection\\"></td><td class=\\"editable\\"><div class=\\"cell\\">משפחת בדיקה</div></td><td data-invited_guests_count=\\"3\\">3</td><td>חתן</td><td>משפחה</td><td>050-1234567</td><td></td><td></td><td></td><td></td><td></td></tr>");
  `;
  const rows = parsers.parseGridInvitations(js);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].invitationId, "1001");
  assert.equal(rows[0].name, "משפחת בדיקה");
  assert.equal(rows[0].invited, 3);
  assert.deepEqual(rows[0].phones, ["050-1234567"]);
});

check("parseFilterInvitationsPage detects pagination continuation and termination", () => {
  const page1 = `
    controller.onAjaxSearchResultsProgress('<div class=\\'invitation not_seated unsplitted\\' data-id=\\'1001\\' data-needed_seats=\\'2\\'><table><tr><td class=\\'title\\'><span class=\\"qtipTarget\\"><div class=\\"qtipContents\\">סטטוס</div></span>אורח א</td></tr></table><table class=\\'seatings\\'><tr class=\\'table_seating not_seated\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>?</span></span></td></tr></table></div>');
    controller._filterBarAPI().el.find('form').submit();
  `;
  const p1 = parsers.parseFilterInvitationsPage(page1);
  assert.equal(p1.hasNextPage, true);
  assert.equal(p1.items.length, 1);
  assert.equal(p1.items[0].seated, false);
  assert.equal(p1.items[0].splitted, false);

  const lastPage = `
    controller.onAjaxSearchResultsProgress('<div class=\\'invitation seated unsplitted\\' data-id=\\'1002\\' data-needed_seats=\\'2\\'><table><tr><td class=\\'title\\'>אורח ב</td></tr></table><table class=\\'seatings\\'><tr class=\\'table_seating seated\\' data-id=\\'555\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>6</span></span></td></tr></table></div>');
    controller.onAjaxSearchResults();
  `;
  const p2 = parsers.parseFilterInvitationsPage(lastPage);
  assert.equal(p2.hasNextPage, false);
  assert.equal(p2.items[0].seated, true);
  assert.equal(p2.items[0].entries[0].tableSeatingId, "555");
  assert.equal(p2.items[0].entries[0].tableNum, 6);
});

check("parseSeatOnTableResponse, parseRemoveFromTableResponse, and parseTablePopupResponse work on Rails UJS responses", () => {
  const seatJs = `
    controller.onAjaxInvitationUpdate('1001', '<div class=\\'invitation seated unsplitted\\' data-id=\\'1001\\' data-needed_seats=\\'2\\'><tr class=\\'table_seating seated\\' data-id=\\'777\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>5</span></span></td></tr></div>');
    controller.onAjaxSketchShapeUpdate('13786877', "{&quot;table&quot;:{&quot;seated_total_guests_count&quot;:4}}");
  `;
  const seat = parsers.parseSeatOnTableResponse(seatJs);
  assert.equal(seat.ok, true);
  assert.equal(seat.tableSeatingId, "777");
  assert.equal(seat.tableNum, 5);
  assert.equal(seat.seatedCount, 4);

  const remJs = `
    controller.onAjaxInvitationUpdate('1001', '<div class=\\'invitation not_seated unsplitted\\' data-id=\\'1001\\' data-needed_seats=\\'2\\'><tr class=\\'table_seating not_seated\\' data-id=\\'777\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>?</span></span></td></tr></div>');
  `;
  const rem = parsers.parseRemoveFromTableResponse(remJs);
  assert.equal(rem.ok, true);
  assert.equal(rem.removed, true);
  assert.equal(rem.tableSeatingId, "777");

  const popupJs = `
    $('popup').html("<h4>שולחן <span class='num'>#5</span></h4><div class='table_seating' data-id='777'><td class='guests'><span class='count'>2</span></td><div class='title'>אורח א</div><a data-href='/he-IL/client/events/284821/invitations/1001/table_seatings/777/remove_from_table?table_id=9304200'></a></div>");
  `;
  const popup = parsers.parseTablePopupResponse(popupJs);
  assert.equal(popup.tableNum, 5);
  assert.equal(popup.seatedGuests.length, 1);
  assert.equal(popup.seatedGuests[0].invitationId, "1001");
  assert.equal(popup.seatedGuests[0].tableSeatingId, "777");
  assert.equal(popup.seatedGuests[0].seats, 2);
});

check("extractTableNumber handles common table label formats and rejects ambiguity", () => {
  assert.equal(extractTableNumber("5"), 5);
  assert.equal(extractTableNumber("שולחן 12"), 12);
  assert.equal(extractTableNumber("#35"), 35);
  assert.equal(extractTableNumber("שולחן 36 (אבירים)"), 36);
  assert.equal(extractTableNumber("שולחן משפחה"), null);
  assert.equal(extractTableNumber("5 או 6"), null);
});

check("reconcileSeatingPush matches, skips edge cases, respects includeRemovals, orders remove->move->assign, and flags capacity overflow", () => {
  const guests = [
    { id: 1, name: "זוג א", phone: "050-1111111", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 2, name: "זוג ב", phone: "050-2222222 / 052-2222222", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 3, name: "התאמת שם", phone: "", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 4, name: "אורח מפוצל", phone: "050-4444444", seats: 4, rsvp: "confirmed", attendingCount: 4 },
    { id: 5, name: "טלפון כפול", phone: "050-5555555", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 6, name: "שולחן חסר", phone: "050-6666666", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 7, name: "כבר תואם", phone: "050-7777777", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 8, name: "יוסר בהסכמה", phone: "050-8888888", seats: 2, rsvp: "confirmed", attendingCount: 2 },
  ];

  const tables = [
    { id: 1, name: "שולחן 5", guestIds: [1, 2, 3, 4, 5, 7] },
    { id: 2, name: "שולחן 99", guestIds: [6] },
  ];

  const iplanState = {
    tables: [
      { num: 5, tableId: "t5", shapeId: "s5", seatsCount: 6, seatedCount: 2, name: "שולחן 5" },
      { num: 6, tableId: "t6", shapeId: "s6", seatsCount: 12, seatedCount: 4, name: "שולחן 6" },
    ],
    gridInvitations: [
      { invitationId: "i1", name: "זוג א", invited: 2, phones: ["050-111-1111"] },
      { invitationId: "i2", name: "זוג ב", invited: 2, phones: ["0522222222"] },
      { invitationId: "i3", name: "התאמת שם", invited: 2, phones: [] },
      { invitationId: "i4", name: "אורח מפוצל", invited: 4, phones: ["050-4444444"] },
      { invitationId: "i5a", name: "כפול א", invited: 2, phones: ["050-5555555"] },
      { invitationId: "i5b", name: "כפול ב", invited: 2, phones: ["050-5555555"] },
      { invitationId: "i6", name: "שולחן חסר", invited: 2, phones: ["050-6666666"] },
      { invitationId: "i7", name: "כבר תואם", invited: 2, phones: ["050-7777777"] },
      { invitationId: "i8", name: "יוסר בהסכמה", invited: 2, phones: ["050-8888888"] },
    ],
    seatings: [
      { invitationId: "i1", neededSeats: 2, seated: false, splitted: false, entries: [{ tableSeatingId: "ts1", seated: false, tableNum: null }] },
      { invitationId: "i2", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts2", seated: true, tableNum: 6 }] },
      { invitationId: "i3", neededSeats: 2, seated: false, splitted: false, entries: [] },
      { invitationId: "i4", neededSeats: 4, seated: true, splitted: true, entries: [{ tableSeatingId: "ts4a", seated: true, tableNum: 5 }, { tableSeatingId: "ts4b", seated: true, tableNum: 6 }] },
      { invitationId: "i7", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts7", seated: true, tableNum: 5 }] },
      { invitationId: "i8", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts8", seated: true, tableNum: 6 }] },
    ],
  };

  const safePlan = reconcileSeatingPush({ guests, tables, iplanState, includeRemovals: false });
  assert.equal(safePlan.stats.assignCount, 2); // i1, i3
  assert.equal(safePlan.stats.moveCount, 1); // i2
  assert.equal(safePlan.stats.removeCount, 0);
  assert.equal(safePlan.stats.unchangedCount, 1); // i7
  assert.equal(safePlan.stats.keptInIplanCount, 1); // i8
  assert.equal(safePlan.stats.skippedCount, 3); // i4 splitted, 5 dup phone, 6 missing table
  assert.deepEqual(safePlan.operations.map((o) => o.kind), ["move", "assign", "assign"]);
  // Table 5 starts at 2, gains i1(2)+i2(2)+i3(2)=6 -> projected 8 > 6 capacity!
  assert.equal(safePlan.capacityWarnings.length, 1);
  assert.equal(safePlan.capacityWarnings[0].tableNum, 5);
  assert.equal(safePlan.capacityWarnings[0].overflow, 2);

  const fullPlan = reconcileSeatingPush({ guests, tables, iplanState, includeRemovals: true });
  assert.equal(fullPlan.stats.removeCount, 1);
  assert.equal(fullPlan.operations[0].kind, "remove");
  assert.ok(formatSeatingOpLabel(fullPlan.operations[0]).includes("הסרה"));
});

check("security: content-planner.js and manifest.json strictly restrict origins with no wildcard postMessage", () => {
  const plannerJs = fs.readFileSync(new URL("../iplan-extension/content-planner.js", import.meta.url), "utf8");
  const manifest = JSON.parse(fs.readFileSync(new URL("../iplan-extension/manifest.json", import.meta.url), "utf8"));

  assert.equal(manifest.version, "1.4.0");
  assert.ok(!/postMessage\([\s\S]*?,\s*["']\*["']\s*\)/.test(plannerJs), "postMessage must use TARGET_ORIGIN");
  assert.ok(plannerJs.includes("https://wedding-planner-vixy.onrender.com"));
  assert.ok(manifest.host_permissions.includes("https://wedding-planner-vixy.onrender.com/*"));
  assert.ok(!manifest.host_permissions.includes("https://*.onrender.com/*"));
  assert.ok(!manifest.host_permissions.includes("https://*.web.app/*"));
  assert.deepEqual(manifest.content_scripts[0].js, ["seating-parsers.js", "content-iplan.js"]);
});

check("concurrency: READ_STATE requests are deduplicated in both modal and content-iplan.js (StrictMode safe)", () => {
  const contentIplan = fs.readFileSync(new URL("../iplan-extension/content-iplan.js", import.meta.url), "utf8");
  const modalJsx = fs.readFileSync(new URL("../src/components/IplanSeatingPushModal.jsx", import.meta.url), "utf8");
  const bridgeJs = fs.readFileSync(new URL("../src/lib/iplanSeatingBridge.js", import.meta.url), "utf8");

  assert.ok(contentIplan.includes("if (activeReadPromise) return activeReadPromise;"), "content-iplan.js must coalesce concurrent READ_STATE calls");
  assert.ok(contentIplan.includes('qp.set("authenticity_token", csrfToken);'), "grid_api must also send authenticity_token param");
  assert.ok(contentIplan.includes("if (activeReadPromise) {"), "executeSeatingOp must wait for an active read");
  assert.ok(bridgeJs.includes("let inFlightReadPromise = null;"), "bridge must coalesce concurrent READ_STATE calls");
  assert.ok(modalJsx.includes("requestIplanSeatingState()"), "modal must route reads through requestIplanSeatingState");
  assert.ok(modalJsx.includes("cancelRef.current = false;"), "modal effect must reset cancelRef under StrictMode");
  assert.ok(modalJsx.includes("const [includeRemovals, setIncludeRemovals] = useState(true);"), "includeRemovals must default to true so removals push by default");
});

check("stability & mobile UI: orphaned extension errors handled silently and no overlapping negative margins on Seating buttons", () => {
  const plannerJs = fs.readFileSync(new URL("../iplan-extension/content-planner.js", import.meta.url), "utf8");
  const bridgeJs = fs.readFileSync(new URL("../src/lib/iplanSeatingBridge.js", import.meta.url), "utf8");
  const appJsx = fs.readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

  assert.ok(plannerJs.includes("function isContextValid()"), "content-planner.js must check isContextValid()");
  assert.ok(plannerJs.includes("Extension context invalidated"), "content-planner.js must silently detach on invalidated context");
  assert.ok(bridgeJs.includes("sawInvalidatedContext"), "bridge must ignore orphaned invalidated context responses");
  assert.ok(bridgeJs.includes("התוסף רוענן ברקע"), "bridge must show Hebrew message on context invalidation timeout");
  assert.ok(
    !appJsx.includes("aria-label={`עריכת שם השולחן ${t.name}`}\n                      title=\"עריכת שם שולחן\"\n                      className=\"btn-icon -m-1.5\""),
    "Seating edit button must not use -m-1.5"
  );
  const idx = appJsx.indexOf("aria-label={`עריכת שם השולחן ${t.name}`}");
  assert.ok(idx > 0, "Edit button must exist in App.jsx");
  const block = appJsx.slice(idx, idx + 450);
  assert.ok(!block.includes("-m-1.5"), "Seating edit/delete buttons must not use negative margin -m-1.5");
});

check("whole-table deletion in Wedding Planner emits remove operations for all guests seated on that table in iPlan", () => {
  const guests = [
    { id: 101, name: "משפחת א", phone: "050-9000001", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 102, name: "משפחת ב", phone: "050-9000002", seats: 3, rsvp: "confirmed", attendingCount: 3 },
    { id: 103, name: "משפחת ג", phone: "050-9000003", seats: 4, rsvp: "confirmed", attendingCount: 4 },
  ];
  // Table 5 was deleted in Wedding Planner (tables array no longer contains Table 5).
  const tables = [
    { id: 2, name: "שולחן 6", type: "standard", guestIds: [] },
  ];
  // In iPlan, all 3 families are still seated on Table 5.
  const iplanState = {
    tables: [
      { num: 5, tableId: "t5", shapeId: "s5", seatsCount: 12, seatedCount: 9, name: "שולחן 5" },
      { num: 6, tableId: "t6", shapeId: "s6", seatsCount: 12, seatedCount: 0, name: "שולחן 6" },
    ],
    gridInvitations: [
      { invitationId: "inv101", name: "משפחת א", invited: 2, phones: ["050-9000001"] },
      { invitationId: "inv102", name: "משפחת ב", invited: 3, phones: ["050-9000002"] },
      { invitationId: "inv103", name: "משפחת ג", invited: 4, phones: ["050-9000003"] },
    ],
    seatings: [
      { invitationId: "inv101", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts101", seated: true, neededSeats: 2, tableNum: 5 }] },
      { invitationId: "inv102", neededSeats: 3, seated: true, splitted: false, entries: [{ tableSeatingId: "ts102", seated: true, neededSeats: 3, tableNum: 5 }] },
      { invitationId: "inv103", neededSeats: 4, seated: true, splitted: false, entries: [{ tableSeatingId: "ts103", seated: true, neededSeats: 4, tableNum: 5 }] },
    ],
  };

  const plan = reconcileSeatingPush({ guests, tables, iplanState, includeRemovals: true });
  assert.equal(plan.stats.removeCount, 3);
  assert.equal(plan.stats.totalOperations, 3);
  assert.equal(plan.capacityWarnings.length, 0);
  assert.deepEqual(
    plan.operations.map((op) => [op.kind, op.invitationId, op.fromTableNum, op.fromTableSeatingId]),
    [
      ["remove", "inv101", 5, "ts101"],
      ["remove", "inv102", 5, "ts102"],
      ["remove", "inv103", 5, "ts103"],
    ]
  );
});

check("table subtitle containing digits never interferes with iPlan table number matching", () => {
  const plan = reconcileSeatingPush({
    guests: [{ id: 101, name: "משפחת א", phone: "050-9000001", seats: 2, rsvp: "confirmed", attendingCount: 2 }],
    tables: [{ id: 1, name: "שולחן 5", subtitle: "חברים מהצבא 2", type: "standard", guestIds: [101] }],
    iplanState: {
      tables: [{ num: 5, tableId: "t5", shapeId: "s5", seatsCount: 12, seatedCount: 0, name: "שולחן 5" }],
      gridInvitations: [{ invitationId: "inv101", name: "משפחת א", invited: 2, phones: ["050-9000001"] }],
      seatings: [{ invitationId: "inv101", neededSeats: 2, seated: false, splitted: false, entries: [] }],
    },
    includeRemovals: true,
  });
  assert.equal(plan.stats.assignCount, 1);
  assert.equal(plan.operations[0].toTableNum, 5);
});

check("parseFilterInvitationsPage extracts tableSeatingId from table_seating_drag_contents fallback", () => {
  const js = `
    controller.onAjaxSearchResultsProgress('<div class=\\'invitation seated unsplitted\\' data-id=\\'2001\\' data-needed_seats=\\'2\\'><table><tr><td class=\\'title\\'>אורח ד</td></tr></table><table class=\\'seatings\\'><tr class=\\'table_seating seated\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>5</span></span></td><td><div class=\\'table_seating_drag_contents\\' data-id=\\'888\\'></div></td></tr></table></div>');
    controller.onAjaxSearchResults();
  `;
  const res = parsers.parseFilterInvitationsPage(js);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].entries[0].tableSeatingId, "888");
  assert.equal(res.items[0].entries[0].tableNum, 5);
});

check("reconcileSeatingPush emits move for unsplitted invitation with leftover unseated entry", () => {
  const plan = reconcileSeatingPush({
    guests: [{ id: 101, name: "משפחת א", phone: "050-9000001", seats: 2, rsvp: "confirmed", attendingCount: 2 }],
    tables: [{ id: 2, name: "שולחן 6", type: "standard", guestIds: [101] }],
    iplanState: {
      tables: [
        { num: 5, tableId: "t5", shapeId: "s5", seatsCount: 12, seatedCount: 2, name: "שולחן 5" },
        { num: 6, tableId: "t6", shapeId: "s6", seatsCount: 12, seatedCount: 0, name: "שולחן 6" },
      ],
      gridInvitations: [{ invitationId: "inv101", name: "משפחת א", invited: 2, phones: ["050-9000001"] }],
      seatings: [
        {
          invitationId: "inv101",
          neededSeats: 2,
          seated: true,
          splitted: false,
          entries: [
            { tableSeatingId: "ts_old", seated: false, neededSeats: 2, tableNum: null },
            { tableSeatingId: "ts_cur", seated: true, neededSeats: 2, tableNum: 5 },
          ],
        },
      ],
    },
    includeRemovals: true,
  });
  assert.equal(plan.stats.skippedCount, 0);
  assert.equal(plan.stats.moveCount, 1);
  assert.equal(plan.operations[0].kind, "move");
  assert.equal(plan.operations[0].fromTableNum, 5);
  assert.equal(plan.operations[0].fromTableSeatingId, "ts_cur");
  assert.equal(plan.operations[0].toTableNum, 6);
});

check("computeSeatingSignature is deterministic, order-independent, and sensitive to seats/assignments", () => {
  const guests = [
    { id: 1, name: "אורח א", phone: "050-1111111", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 2, name: "אורח ב", phone: "050-2222222", seats: 3, rsvp: "confirmed", attendingCount: 3 },
  ];
  const tA = [
    { id: 10, name: "שולחן 5", guestIds: [1, 2] },
    { id: 11, name: "שולחן 6", guestIds: [] },
  ];
  const tReordered = [
    { id: 11, name: "שולחן 6", guestIds: [] },
    { id: 10, name: "שולחן 5", guestIds: [2, 1] },
  ];
  const sigA = computeSeatingSignature(guests, tA);
  assert.ok(sigA.startsWith("v1:"), "signature should start with v1:");
  assert.equal(sigA, computeSeatingSignature(guests, tReordered), "signature must be order-independent");

  const tMoved = [
    { id: 10, name: "שולחן 5", guestIds: [1] },
    { id: 11, name: "שולחן 6", guestIds: [2] },
  ];
  assert.notEqual(sigA, computeSeatingSignature(guests, tMoved), "signature must change on move");

  const gSeatsChanged = [
    { ...guests[0], attendingCount: 4 },
    guests[1],
  ];
  assert.notEqual(sigA, computeSeatingSignature(gSeatsChanged, tA), "signature must change on attendingCount change");
});

check("auditSeatingParity confirms 100% exact match across tables, records, and seats", () => {
  const guests = [
    { id: 1, name: "זוג א", phone: "050-1111111", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 2, name: "משפחה ב", phone: "050-2222222", seats: 3, rsvp: "confirmed", attendingCount: 3 },
  ];
  const tables = [
    { id: 1, name: "שולחן 5", subtitle: "חברים", guestIds: [1] },
    { id: 2, name: "שולחן 6", subtitle: "משפחה", guestIds: [2] },
  ];
  const iplanState = {
    tables: [
      { num: 5, tableId: "t5", shapeId: "s5", seatsCount: 12, seatedCount: 2, name: "שולחן 5" },
      { num: 6, tableId: "t6", shapeId: "s6", seatsCount: 12, seatedCount: 3, name: "שולחן 6" },
    ],
    gridInvitations: [
      { invitationId: "inv1", name: "זוג א", invited: 2, phones: ["050-1111111"] },
      { invitationId: "inv2", name: "משפחה ב", invited: 3, phones: ["050-2222222"] },
    ],
    seatings: [
      { invitationId: "inv1", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts1", seated: true, neededSeats: 2, tableNum: 5 }] },
      { invitationId: "inv2", neededSeats: 3, seated: true, splitted: false, entries: [{ tableSeatingId: "ts2", seated: true, neededSeats: 3, tableNum: 6 }] },
    ],
  };

  const audit = auditSeatingParity({ guests, tables, iplanState });
  assert.equal(audit.exactMatch, true);
  assert.equal(audit.status, "exact_match");
  assert.equal(audit.summary.matchedRecords, 2);
  assert.equal(audit.summary.matchedTables, 2);
  assert.equal(audit.summary.totalCheckedTables, 2);
  assert.equal(audit.summary.totalDiscrepancies, 0);
  assert.equal(audit.summary.ourSeatedSeats, 5);
  assert.equal(audit.summary.iplanSeatedSeats, 5);
  assert.ok(audit.tableSummaries.every((t) => t.exactMatch === true));
});

check("auditSeatingParity flags all 5 discrepancy types with zero silent skips and accurate per-table counts", () => {
  const guests = [
    { id: 1, name: "תואם נקי", phone: "050-1000001", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 2, name: "חסר באיפלאן", phone: "050-1000002", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 3, name: "שולחן שגוי", phone: "050-1000003", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 4, name: "הפרש כיסאות", phone: "050-1000004", seats: 3, rsvp: "confirmed", attendingCount: 3 },
    { id: 5, name: "ללא התאמה", phone: "050-1000005", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 6, name: "לא משובץ אצלנו", phone: "050-1000006", seats: 2, rsvp: "confirmed", attendingCount: 2 },
  ];
  const tables = [
    { id: 1, name: "שולחן 5", guestIds: [1] }, // completely clean!
    { id: 2, name: "שולחן 6", guestIds: [2, 3, 4, 5] }, // has missing, wrong_table, seat_mismatch, unverifiable
    { id: 3, name: "שולחן 7", guestIds: [] }, // has wrong_table arrival + extra matched + extra unmatched + splitted
  ];
  const iplanState = {
    tables: [
      { num: 5, tableId: "t5", shapeId: "s5", seatsCount: 12, seatedCount: 2, name: "שולחן 5" },
      { num: 6, tableId: "t6", shapeId: "s6", seatsCount: 12, seatedCount: 2, name: "שולחן 6" },
      { num: 7, tableId: "t7", shapeId: "s7", seatsCount: 12, seatedCount: 8, name: "שולחן 7" },
    ],
    gridInvitations: [
      { invitationId: "i1", name: "תואם נקי", invited: 2, phones: ["050-1000001"] },
      { invitationId: "i2", name: "חסר באיפלאן", invited: 2, phones: ["050-1000002"] },
      { invitationId: "i3", name: "שולחן שגוי", invited: 2, phones: ["050-1000003"] },
      { invitationId: "i4", name: "הפרש כיסאות", invited: 2, phones: ["050-1000004"] },
      { invitationId: "i6", name: "לא משובץ אצלנו", invited: 2, phones: ["050-1000006"] },
      { invitationId: "i_only", name: "רק באיפלאן", invited: 2, phones: ["050-9999998"] },
      { invitationId: "i_split", name: "מפוצל באיפלאן", invited: 4, phones: ["050-9999997"] },
    ],
    seatings: [
      { invitationId: "i1", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts1", seated: true, neededSeats: 2, tableNum: 5 }] },
      { invitationId: "i2", neededSeats: 2, seated: false, splitted: false, entries: [] },
      { invitationId: "i3", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts3", seated: true, neededSeats: 2, tableNum: 7 }] },
      { invitationId: "i4", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts4", seated: true, neededSeats: 2, tableNum: 6 }] },
      { invitationId: "i6", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts6", seated: true, neededSeats: 2, tableNum: 7 }] },
      { invitationId: "i_only", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts_o", seated: true, neededSeats: 2, tableNum: 7 }] },
      {
        invitationId: "i_split",
        neededSeats: 4,
        seated: true,
        splitted: true,
        entries: [
          { tableSeatingId: "ts_s1", seated: true, neededSeats: 2, tableNum: 7 },
          { tableSeatingId: "ts_s2", seated: true, neededSeats: 2, tableNum: 8 },
        ],
      },
    ],
  };

  const audit = auditSeatingParity({ guests, tables, iplanState });
  assert.equal(audit.exactMatch, false);
  assert.equal(audit.status, "drift");
  assert.equal(audit.summary.matchedRecords, 1);
  assert.equal(audit.summary.missingCount, 1);
  assert.equal(audit.summary.wrongTableCount, 1);
  assert.equal(audit.summary.extraCount, 2); // i6 + i_only
  assert.equal(audit.summary.seatMismatchCount, 1); // i4: 3 vs 2
  assert.equal(audit.summary.unverifiableCount, 2); // guest 5 unmatched + i_split unmatched splitted
  assert.equal(audit.summary.totalDiscrepancies, 7);
  assert.equal(audit.summary.fixableCount, 4);

  const byNum = Object.fromEntries(audit.tableSummaries.map((t) => [t.tableNum, t]));
  assert.equal(byNum[5].exactMatch, true, "Table 5 should be clean");
  assert.equal(byNum[5].issueCount, 0);
  assert.equal(byNum[6].exactMatch, false, "Table 6 should flag issues");
  assert.equal(byNum[6].issueCount, 4); // missing(2), wrong(3), seat_mismatch(4), unverifiable(5)
  assert.equal(byNum[7].exactMatch, false, "Table 7 should flag issues");
  assert.equal(byNum[7].issueCount, 4); // wrong(3), extra(6), extra(i_only), splitted(i_split)
  assert.equal(byNum[8].exactMatch, false, "Table 8 from splitted invitation must not be green");
});

check("parseTablePopupResponse handles reversed attribute order (data-id before class)", () => {
  const popupJs = `
    $('popup').html("<h4>שולחן <span class='num'>#5</span></h4><div data-id='901' class='table_seating'><td class='guests'><span class='count'>1</span></td><td class='title'>אורח פופאפ</td><a data-href='/he-IL/client/events/284821/invitations/5001/table_seatings/901/remove_from_table?table_id=905'></a></div>");
  `;
  const popup = parsers.parseTablePopupResponse(popupJs);
  assert.equal(popup.tableNum, 5);
  assert.equal(popup.seatedGuests.length, 1);
  assert.equal(popup.seatedGuests[0].invitationId, "5001");
  assert.equal(popup.seatedGuests[0].tableSeatingId, "901");
  assert.equal(popup.seatedGuests[0].seats, 1);
  assert.equal(popup.seatedGuests[0].name, "אורח פופאפ");
});

check("tablePopups catches guest seated in iPlan even when missing from filter_invitations & grid_api", () => {
  const guests = [
    { id: 1, name: "זוג א", phone: "050-1111111", seats: 2, rsvp: "confirmed", attendingCount: 2 },
  ];
  const tables = [
    { id: 1, name: "שולחן 5", type: "standard", guestIds: [1] },
  ];
  const iplanState = {
    tables: [
      { num: 5, tableId: "t5", shapeId: "s5", seatsCount: 12, seatedCount: 3, name: "שולחן 5" },
    ],
    gridInvitations: [
      { invitationId: "inv1", name: "זוג א", invited: 2, phones: ["050-1111111"] },
    ],
    seatings: [
      { invitationId: "inv1", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts1", seated: true, neededSeats: 2, tableNum: 5 }] },
    ],
    tablePopups: [
      {
        tableNum: 5,
        tableId: "t5",
        seatedCount: 3,
        seatedGuests: [
          { invitationId: "inv1", tableSeatingId: "ts1", seats: 2, name: "זוג א" },
          { invitationId: "inv_hidden", tableSeatingId: "ts_hidden", seats: 1, name: "אורחת נסתרת" },
        ],
      },
    ],
  };

  const audit = auditSeatingParity({ guests, tables, iplanState });
  assert.equal(audit.exactMatch, false);
  assert.equal(audit.summary.extraCount, 1);
  const extra = audit.discrepancies.find((d) => d.kind === "extra_in_iplan");
  assert.ok(extra);
  assert.equal(extra.iplanName, "אורחת נסתרת");
  assert.equal(extra.iplanTableNum, 5);
  assert.equal(extra.iplanSeats, 1);
  // Checksum 3 === 2 + 1 so no bogus table_total_mismatch
  assert.equal(audit.discrepancies.filter((d) => d.kind === "table_total_mismatch").length, 0);

  const plan = reconcileSeatingPush({ guests, tables, iplanState, includeRemovals: true });
  assert.equal(plan.stats.removeCount, 1);
  assert.equal(plan.operations[0].invitationId, "inv_hidden");
  assert.equal(plan.operations[0].fromTableSeatingId, "ts_hidden");
});

check("auditSeatingParity catches unconfirmed, duplicate seating/tableNum, capacity mismatch, sketch total mismatch, dangling ID, and 0 seats", () => {
  const guests = [
    { id: 1, name: "לא מאושר", phone: "050-1000001", seats: 2, rsvp: "pending", attendingCount: 0 },
    { id: 2, name: "אורח כפול", phone: "050-1000002", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    { id: 3, name: "אפס כיסאות", phone: "050-1000003", seats: 2, rsvp: "confirmed", attendingCount: 2 },
  ];
  const tables = [
    { id: 1, name: "שולחן 5", type: "standard", guestIds: [1, 2, 999] }, // dangling 999 + unconfirmed 1 + dup 2
    { id: 2, name: "שולחן 6", type: "knight", guestIds: [2, 3] }, // knight(24) vs iPlan(12) + dup 2
    { id: 3, name: "שולחן 6 (כפול)", type: "standard", guestIds: [] }, // duplicate table number 6
  ];
  const iplanState = {
    tables: [
      { num: 5, tableId: "t5", shapeId: "s5", seatsCount: 12, seatedCount: 6, name: "שולחן 5" }, // sketch says 6, parsed is 4 -> table_total_mismatch!
      { num: 6, tableId: "t6", shapeId: "s6", seatsCount: 12, seatedCount: 0, name: "שולחן 6" }, // 0 vs 0
    ],
    gridInvitations: [
      { invitationId: "i1", name: "לא מאושר", invited: 2, phones: ["050-1000001"] },
      { invitationId: "i2", name: "אורח כפול", invited: 2, phones: ["050-1000002"] },
      { invitationId: "i3", name: "אפס כיסאות", invited: 0, phones: ["050-1000003"] },
    ],
    seatings: [
      { invitationId: "i1", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts1", seated: true, neededSeats: 2, tableNum: 5 }] },
      { invitationId: "i2", neededSeats: 2, seated: true, splitted: false, entries: [{ tableSeatingId: "ts2", seated: true, neededSeats: 2, tableNum: 5 }] },
      { invitationId: "i3", neededSeats: 0, seated: true, splitted: false, entries: [{ tableSeatingId: "ts3", seated: true, neededSeats: 0, tableNum: 6 }] },
    ],
  };

  const audit = auditSeatingParity({ guests, tables, iplanState });
  assert.equal(audit.exactMatch, false);
  const kinds = new Set(audit.discrepancies.map((d) => d.kind));
  assert.ok(kinds.has("unconfirmed_seated"), "must flag unconfirmed_seated");
  assert.ok(kinds.has("duplicate_our_seating"), "must flag duplicate_our_seating");
  assert.ok(kinds.has("duplicate_table_number"), "must flag duplicate_table_number");
  assert.ok(kinds.has("table_capacity_mismatch"), "must flag table_capacity_mismatch");
  assert.ok(kinds.has("table_total_mismatch"), "must flag table_total_mismatch");
  assert.ok(kinds.has("seat_mismatch"), "must flag seat_mismatch for neededSeats=0 vs 2");
  assert.ok(
    audit.discrepancies.some((d) => d.kind === "unverifiable" && d.reason === "dangling_guest_id"),
    "must flag dangling_guest_id"
  );
  assert.ok(audit.summary.otherIssueCount >= 5);
});

check("reserve parsing, signature, reconcile set_reserve/assign/remove, and audit reserve_mismatch work end-to-end", () => {
  const parsers = loadSeatingParsers();

  // 1) Sketch parses seated_optioned_guests_count
  const sketchHtml = `<g class="sketch_shape" data-init_model="{&quot;id&quot;:&quot;13786909&quot;,&quot;table_id&quot;:9304227,&quot;table&quot;:{&quot;id&quot;:9304227,&quot;num&quot;:1,&quot;seats_count&quot;:12,&quot;seated_total_guests_count&quot;:4,&quot;seated_optioned_guests_count&quot;:2}}"></g>`;
  const parsedTables = parsers.parseSketchTables(sketchHtml);
  assert.equal(parsedTables[0].seatedOptionedCount, 2);

  // 2) filter_invitations parses optioned_guests & qtip רזרבות
  const filterJs = `controller.onAjaxSearchResultsProgress('<div class=\\'invitation seated unsplitted\\' data-id=\\'69466564\\' data-needed_seats=\\'2\\'><table><tr><td class=\\'title\\'>אורח רזרבה</td><td class=\\'optioned_guests\\'><a class=\\'optioned_box\\'><span class=\\'vmiddle\\'>2</span></a></td></tr></table><table class=\\'seatings\\'><tr class=\\'table_seating seated\\' data-id=\\'37419413\\' data-needed_seats=\\'2\\'><td class=\\'at_table\\'><span class=\\'table\\'><span class=\\'count\\'>1</span></span></td><td class=\\'extra_details\\'><div class=\\'qtipContents\\'><div class=\\'row\\'><span class=\\'lbl\\'>רזרבות:</span><span class=\\'value\\'>2</span></div></div></td></tr></table></div>');\ncontroller.onAjaxSearchResults();`;
  const parsedPage = parsers.parseFilterInvitationsPage(filterJs);
  assert.equal(parsedPage.items[0].optionedSeats, 2);
  assert.equal(parsedPage.items[0].entries[0].optionedSeats, 2);

  // 3) update_special_marking response parser handles both set (2) and clear (0)
  const setJs = `var newTableHtml = $('<div class=\\'renderer special_marking\\'>\\n<div class=\\'table_seating\\'>\\n<span class=\\'count\\'>2</span>\\n</div>\\n</div>'); apiDataGrid.onAjaxUpdateRows([69466564], newTableHtml); $.bsRemoteModal.hide();`;
  const clearJs = `var newTableHtml = $('<div class=\\'renderer special_marking\\'>\\n</div>'); apiDataGrid.onAjaxUpdateRows([69466564], newTableHtml); $.bsRemoteModal.hide();`;
  assert.deepEqual(parsers.parseUpdateSpecialMarkingResponse(setJs), { ok: true, optionedSeats: 2 });
  assert.deepEqual(parsers.parseUpdateSpecialMarkingResponse(clearJs), { ok: true, optionedSeats: 0 });

  // 4) Signature invalidates when reserveGuestIds or capacity changes
  const guests = [
    { id: 1, name: "אורח רזרבה", phone: "050-1111111", seats: 2, attendingCount: 2, rsvp: "confirmed" },
    { id: 2, name: "אורח רגיל", phone: "050-2222222", seats: 2, attendingCount: 2, rsvp: "confirmed" },
  ];
  const baseTables = [{ id: 1, name: "שולחן 1", type: "standard", guestIds: [1, 2], reserveGuestIds: [] }];
  const withReserve = [{ id: 1, name: "שולחן 1", type: "standard", guestIds: [1, 2], reserveGuestIds: [1] }];
  const withCap10 = [{ id: 1, name: "שולחן 1", type: "standard", capacity: 10, guestIds: [1, 2], reserveGuestIds: [] }];
  assert.notEqual(computeSeatingSignature(guests, baseTables), computeSeatingSignature(guests, withReserve));
  assert.notEqual(computeSeatingSignature(guests, baseTables), computeSeatingSignature(guests, withCap10));

  // 5) Reconcile & Audit detect reserve_mismatch and emit set_reserve
  const iplanState = {
    tables: [{ num: 1, tableId: "t1", shapeId: "s1", seatsCount: 12, seatedCount: 4, seatedOptionedCount: 0, name: "" }],
    gridInvitations: [
      { invitationId: "i1", name: "אורח רזרבה", invited: 2, phones: ["050-1111111"] },
      { invitationId: "i2", name: "אורח רגיל", invited: 2, phones: ["050-2222222"] },
    ],
    seatings: [
      { invitationId: "i1", neededSeats: 2, optionedSeats: 0, seated: true, splitted: false, entries: [{ tableSeatingId: "ts1", seated: true, neededSeats: 2, optionedSeats: 0, tableNum: 1 }] },
      { invitationId: "i2", neededSeats: 2, optionedSeats: 0, seated: true, splitted: false, entries: [{ tableSeatingId: "ts2", seated: true, neededSeats: 2, optionedSeats: 0, tableNum: 1 }] },
    ],
  };

  const driftAudit = auditSeatingParity({ guests, tables: withReserve, iplanState });
  assert.equal(driftAudit.exactMatch, false);
  assert.equal(driftAudit.summary.reserveMismatchCount, 1);
  assert.equal(driftAudit.summary.fixableCount, 1);
  assert.equal(driftAudit.tableSummaries[0].ourReserveSeats, 2);
  assert.equal(driftAudit.tableSummaries[0].iplanReserveSeats, 0);

  const plan = reconcileSeatingPush({ guests, tables: withReserve, iplanState, includeRemovals: true });
  assert.equal(plan.stats.reserveCount, 1);
  assert.equal(plan.operations[0].kind, "set_reserve");
  assert.equal(plan.operations[0].toOptionedSeats, 2);
  assert.ok(formatSeatingOpLabel(plan.operations[0]).includes("רזרבה"));

  // Once iPlan matches reserve=2, both audit and reconcile report 0 diffs!
  iplanState.seatings[0].optionedSeats = 2;
  iplanState.seatings[0].entries[0].optionedSeats = 2;
  iplanState.tables[0].seatedOptionedCount = 2;
  const cleanAudit = auditSeatingParity({ guests, tables: withReserve, iplanState });
  assert.equal(cleanAudit.exactMatch, true);
  assert.equal(cleanAudit.summary.reserveMismatchCount, 0);
  const cleanPlan = reconcileSeatingPush({ guests, tables: withReserve, iplanState, includeRemovals: true });
  assert.equal(cleanPlan.stats.totalOperations, 0);

  // Removing a guest who was reserve in iPlan flags currentOptionedSeats=2 so writer clears it to 0
  const unseatedTables = [{ id: 1, name: "שולחן 1", type: "standard", guestIds: [2], reserveGuestIds: [] }];
  const removePlan = reconcileSeatingPush({ guests, tables: unseatedTables, iplanState, includeRemovals: true });
  assert.equal(removePlan.removes.length, 1);
  assert.equal(removePlan.removes[0].currentOptionedSeats, 2);
});

console.log(`\niPlan seating push checks: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
