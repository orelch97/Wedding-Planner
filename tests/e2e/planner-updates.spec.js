import { test, expect } from "@playwright/test";
import { assertEmulatorEnvironment, signUp, uniqueIdentity, navigateTo, openTaskDetails, openNavigationMenu } from "./helpers/emulator.js";

assertEmulatorEnvironment();

const noHorizontalOverflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function seed(page, datasets) {
  await page.evaluate(async (data) => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, data);
  }, datasets);
}

async function cloud(page, scope) {
  return page.evaluate(async (scopes) => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    return store.cloudFetchAll(wedding.id, { scopes: [scopes], isOwner: true });
  }, scope);
}

function isoDaysFromToday(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

test("checklist tasks get a deadline that is saved, flagged when late and editable", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("task-deadline"), { readyTimeout: 60_000 });
  await navigateTo(page, "checklist");

  const entry = page.locator('[data-tour="checklist-add"]');
  await entry.locator("button[aria-expanded]").click();
  const form = entry.locator("form");
  await form.getByRole("textbox", { name: "שם המשימה החדשה" }).fill("לסגור צלם");
  const overdue = isoDaysFromToday(-3);
  await form.getByLabel("תאריך יעד למשימה החדשה").fill(overdue);
  await form.getByRole("button", { name: "הוספה", exact: true }).click();
  await expect(form.getByLabel("תאריך יעד למשימה החדשה")).toHaveValue("");

  const row = page.locator('[data-tour="checklist-items"] li').filter({ hasText: "לסגור צלם" });
  await openTaskDetails(page, "לסגור צלם");
  const due = row.getByLabel("תאריך יעד — לסגור צלם");
  await expect(due).toHaveValue(overdue);
  await expect(row.getByTestId("task-due-badge")).toHaveText("באיחור");
  expect(await noHorizontalOverflow(page)).toBe(true);

  await expect.poll(async () => (await cloud(page, "checklist")).checklist.find((t) => t.title === "לסגור צלם")?.dueDate, { timeout: 30_000 }).toBe(overdue);

  const soon = isoDaysFromToday(3);
  await due.fill(soon);
  await expect(row.getByTestId("task-due-badge")).toHaveText("בקרוב");
  await due.fill(isoDaysFromToday(60));
  await expect(row.getByTestId("task-due-badge")).toHaveCount(0);

  // A completed task is never "late".
  await due.fill(overdue);
  await expect(row.getByTestId("task-due-badge")).toHaveText("באיחור");
  await page.getByRole("button", { name: "הסתרת שהושלמו", exact: true }).click();
  await row.getByRole("checkbox", { name: 'סימון "לסגור צלם" כבוצע' }).check();
  await expect(row.getByTestId("task-due-badge")).toHaveCount(0);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "checklist");
  await page.getByRole("button", { name: "הסתרת שהושלמו", exact: true }).click();
  await openTaskDetails(page, "לסגור צלם");
  await expect(page.getByLabel("תאריך יעד — לסגור צלם")).toHaveValue(overdue);
});

test("a task deadline can be removed with the clear button or a silent picker reset", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("task-deadline-clear"), { readyTimeout: 60_000 });
  await seed(page, { checklist: [{ id: 81, title: "משימה עם תאריך", category: "כללי", assignee: "both", notes: "", done: false, position: 10, dueDate: isoDaysFromToday(5) }] });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "checklist");

  const row = page.locator('[data-tour="checklist-items"] li').filter({ hasText: "משימה עם תאריך" });
  await openTaskDetails(page, "משימה עם תאריך");
  const due = row.getByLabel("תאריך יעד — משימה עם תאריך");
  const clear = row.getByRole("button", { name: "מחיקת תאריך היעד — משימה עם תאריך" });
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(due).toHaveValue("");
  await expect(clear).toHaveCount(0);
  await expect.poll(async () => (await cloud(page, "checklist")).checklist.find((t) => t.id === 81)?.dueDate, { timeout: 30_000 }).toBe("");

  // iOS "Reset" empties the field without a change event; leaving the field must still save it.
  await due.fill(isoDaysFromToday(0));
  await expect(row.getByTestId("task-due-badge")).toHaveText("היום");
  await due.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "");
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  await expect(row.getByTestId("task-due-badge")).toHaveCount(0);
  await expect.poll(async () => (await cloud(page, "checklist")).checklist.find((t) => t.id === 81)?.dueDate, { timeout: 30_000 }).toBe("");

  // The add form has its own clear button too.
  const entry = page.locator('[data-tour="checklist-add"]');
  await entry.locator("button[aria-expanded]").click();
  const formDate = entry.getByLabel("תאריך יעד למשימה החדשה");
  await formDate.fill(isoDaysFromToday(2));
  await entry.getByRole("button", { name: "מחיקת תאריך היעד למשימה החדשה" }).click();
  await expect(formDate).toHaveValue("");
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("dashboard shows confirmed guests out of invited instead of 'probably coming'", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, uniqueIdentity("dash-confirmed"), { readyTimeout: 60_000 });
  await seed(page, {
    guests: [
      { id: 1, name: "מאשרים", phone: "050-100-0001", seats: 2, rsvp: "confirmed", attendingCount: 2, probablyComing: true },
      { id: 2, name: "ממתינים", phone: "050-100-0002", seats: 3, rsvp: "pending" },
      { id: 3, name: "לא מגיעים", phone: "050-100-0003", seats: 4, rsvp: "declined" },
    ],
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "overview");
  const summary = page.locator('[data-tour="overview-summary"]');
  await expect(summary).not.toContainText("כנראה יבואו");
  const card = summary.locator("> div").filter({ hasText: "אישרו הגעה" });
  await expect(card).toContainText("2");
  await expect(card).toContainText("מתוך 5 מוזמנים · 40%");
  expect(await noHorizontalOverflow(page)).toBe(true);
  await card.getByRole("button", { name: /מעבר למוזמנים/ }).click();
  await expect(page.locator('[data-tour="guests-add"]')).toBeVisible();
});

test("budget payment method offers 'check' and saves it", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, uniqueIdentity("pay-check"), { readyTimeout: 60_000 });
  await seed(page, { budget: [{ id: 51, category: "תזמורת", expected: 5000, actual: 5000, paid: 0, paymentMethod: "", notes: "" }] });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "finance");
  const method = page.locator('select[aria-label="אמצעי תשלום — תזמורת"]:visible');
  await expect(method.locator("option", { hasText: "צ׳ק" })).toHaveCount(1);
  await method.selectOption({ label: "צ׳ק" });
  await expect.poll(async () => (await cloud(page, "all")).budget.find((b) => b.id === 51)?.paymentMethod, { timeout: 30_000 }).toBe("Check");
});

test("guest filters sit in a closed panel; only 'missing mobile' stays on screen", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("guest-filter-panel"), { readyTimeout: 60_000 });
  await seed(page, {
    guests: [
      { id: 11, name: "דנה", phone: "050-200-0001", category: "חברים", seats: 2, rsvp: "confirmed", attendingCount: 2, glatt: true },
      { id: 12, name: "יוסי", phone: "", category: "משפחה", seats: 1, rsvp: "pending" },
    ],
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "guests");

  const bar = page.locator('[data-tour="guests-filters"]');
  const toggle = bar.getByRole("button", { name: /^סינונים/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  for (const name of ["כנראה יבוא", "לשקול", "גלאט", "שותים", "לא משובץ"]) {
    await expect(bar.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  // Only the sort control may sit outside the filter panel.
  await expect(bar.locator('select:not([aria-label="מיון הרשימה"])')).toHaveCount(0);
  await expect(bar.getByRole("button", { name: /חסר נייד \(1\)/ })).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);

  await toggle.click();
  const panel = page.locator("#guest-filters-panel");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "גלאט", exact: true }).click();
  await expect(panel.getByRole("button", { name: /הצגת 1 רשומות/ })).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
  await panel.getByRole("button", { name: /הצגת 1 רשומות/ }).click();
  await expect(panel).toHaveCount(0);
  await expect(toggle).toContainText("1");
  await expect(page.getByText("מציג 1 מתוך 2 רשומות")).toBeVisible();

  await bar.getByRole("button", { name: "נקה", exact: true }).click();
  await expect(page.getByText("מציג 2 מתוך 2 רשומות")).toBeVisible();
});

test("guest cards show the confirmed headcount, and the list can be sorted without the table", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("guest-pill-sort"), { readyTimeout: 60_000 });
  await seed(page, {
    guests: [
      { id: 21, name: "תמר", phone: "050-300-0001", category: "חברים", seats: 2, rsvp: "confirmed", attendingCount: 4 },
      { id: 22, name: "אבי", phone: "050-300-0002", category: "משפחה", seats: 3, rsvp: "declined" },
    ],
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "guests");
  await expect(page.locator('[data-tour="guests-management"]')).not.toContainText("יובאו");

  const sort = page.getByRole("combobox", { name: "מיון הרשימה" });
  if (testInfo.project.name !== "chromium-mobile") {
    // Wide screens show the table and sort by its headers instead.
    await expect(sort).toBeHidden();
    return;
  }
  const pills = page.getByTestId("guest-rsvp-pill");
  await expect(pills.first()).toHaveAccessibleName("אישור הגעה: אישרו הגעה, 4 אנשים");
  await expect(pills.nth(1)).toHaveAccessibleName("אישור הגעה: לא מגיעים");

  await sort.selectOption("name:asc");
  await expect(page.getByRole("textbox", { name: "שם האורח", exact: true }).first()).toHaveValue("אבי");
  await sort.selectOption("");
  await expect(page.getByRole("textbox", { name: "שם האורח", exact: true }).first()).toHaveValue("תמר");
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("alcohol 'how much to order' is collapsed by default with the target visible", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, uniqueIdentity("alcohol-collapse"), { readyTimeout: 60_000 });
  await navigateTo(page, "alcohol");
  const card = page.locator('[data-tour="alcohol-needed"]');
  const toggle = card.getByRole("button", { name: /כמה אלכוהול צריך להזמין/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText("פתיחה");
  await expect(page.getByTestId("alcohol-needed-summary")).toContainText("ליטר");
  await expect(page.locator('[data-tour="alcohol-drinker-estimate"]')).toHaveCount(0);

  // The shopping list is the first full section on the screen.
  const listTop = await page.locator('[data-tour="alcohol-shopping-list"]').boundingBox();
  const neededBox = await card.boundingBox();
  expect(neededBox.height).toBeLessThan(140);
  expect(listTop.y).toBeGreaterThan(neededBox.y);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toContainText("סגירה");
  await expect(page.locator('[data-tour="alcohol-drinker-estimate"]')).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("seating summary counts seats and a guest moves between tables in one step", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("seating-move"), { readyTimeout: 60_000 });
  await seed(page, {
    guests: [
      { id: 31, name: "רות", phone: "050-400-0001", seats: 2, rsvp: "confirmed", attendingCount: 3 },
      { id: 32, name: "גיל", phone: "050-400-0002", seats: 2, rsvp: "confirmed", attendingCount: 2 },
    ],
    tables: [
      { id: 1, name: "שולחן א", type: "standard", guestIds: [31] },
      { id: 2, name: "שולחן ב", type: "standard", guestIds: [] },
    ],
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "seating");

  const summary = page.getByTestId("seating-summary");
  await expect(summary).toContainText("5מקומות מאושרים");
  await expect(summary).toContainText("3שובצו לשולחנות");
  await expect(summary).toContainText("2ממתינים לשיבוץ");
  await expect(summary).toContainText("21מקומות פנויים בשולחנות");

  const move = page.getByRole("combobox", { name: "העברת רות לשולחן אחר" });
  await move.focus();
  await move.selectOption({ label: "שולחן ב · 12 פנויים" });
  const cardOf = (name) => page.locator('[data-tour="seating-table-cards"] > div').filter({ has: page.getByText(name, { exact: true }) });
  await expect(cardOf("שולחן ב")).toContainText("רות");
  await expect(cardOf("שולחן א")).not.toContainText("רות");
  await expect.poll(async () => (await cloud(page, "guests")).tables.find((t) => t.id === 2)?.guestIds, { timeout: 30_000 }).toEqual([31]);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("vendor tabs show open tasks and deleting a vendor sits at the bottom of its card", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("vendor-tabs"), { readyTimeout: 60_000 });
  await seed(page, {
    vendors: [{ id: 41, name: "צלם", type: "צילום", phone: "", email: "", contractCost: 0, deposit: 0, notes: "", tasks: [
      { id: 1, title: "חוזה", status: "todo" },
      { id: 2, title: "מקדמה", status: "done" },
    ] }],
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "vendors");
  await expect(page.getByRole("button", { name: "צלם, 1 משימות פתוחות" })).toBeVisible();
  const details = page.locator('[data-tour="vendors-details"]');
  const remove = details.getByRole("button", { name: "מחיקת ספק זה" });
  await expect(remove).toBeVisible();
  const nameBox = await details.getByRole("textbox", { name: "שם הספק" }).boundingBox();
  const removeBox = await remove.boundingBox();
  expect(removeBox.y).toBeGreaterThan(nameBox.y + 100);
  await remove.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "ביטול" }).click();
  await expect(page.getByRole("textbox", { name: "שם הספק" })).toHaveValue("צלם");
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("wedding deletion stays behind a closed danger section in settings", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, uniqueIdentity("danger-zone"), { readyTimeout: 60_000 });
  await openNavigationMenu(page);
  await page.getByRole("button", { name: "הגדרות החתונה", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "הגדרות החתונה" });
  const toggle = settings.getByRole("button", { name: /אזור מסוכן/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(settings.getByRole("button", { name: "מחיקה לצמיתות" })).toHaveCount(0);
  await toggle.click();
  const destroy = settings.getByRole("button", { name: "מחיקה לצמיתות" });
  await expect(destroy).toBeDisabled();
  await destroy.scrollIntoViewIfNeeded();
  const footer = await settings.getByRole("button", { name: "שמירה", exact: true }).boundingBox();
  const box = await destroy.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(footer.y);
  await settings.getByRole("button", { name: "ביטול", exact: true }).click();
});
