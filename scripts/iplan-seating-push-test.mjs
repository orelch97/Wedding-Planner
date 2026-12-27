import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
  extractTableNumber,
  reconcileSeatingPush,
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

console.log(`\niPlan seating push checks: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
