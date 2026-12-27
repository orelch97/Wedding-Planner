import { test, expect } from "@playwright/test";
import { assertEmulatorEnvironment, signUp, uniqueIdentity, navigateTo } from "./helpers/emulator.js";

assertEmulatorEnvironment();

const isTable = (page) => (page.viewportSize()?.width ?? 1365) >= 1280;
const noHorizontalOverflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

function isoDaysFromToday(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Wide screens show the status on the table's gift cell; narrow ones as a pill on the closed card.
const statusCount = (page, status) =>
  isTable(page)
    ? page.locator(`[data-testid="guest-gift-cell"][data-gift-status="${status}"]:visible`).count()
    : page.locator(`[data-testid="guest-gift-badge"][data-gift-status="${status}"]:visible`).count();

const GUESTS = [
  { id: 71, name: "Confirmed no gift", phone: "050-710-0071", seats: 2, rsvp: "confirmed", attendingCount: null, gift: 0 },
  { id: 72, name: "Confirmed gave", phone: "050-710-0072", seats: 2, rsvp: "confirmed", attendingCount: 2, gift: 500 },
  { id: 73, name: "Declined gave", phone: "050-710-0073", seats: 1, rsvp: "declined", attendingCount: null, gift: 300 },
  { id: 74, name: "Pending no gift", phone: "050-710-0074", seats: 3, rsvp: "pending", attendingCount: null, gift: 0 },
];

async function openGuests(page, label, weddingDate) {
  await signUp(page, uniqueIdentity(label), { readyTimeout: 60_000 });
  await page.evaluate(async ({ guests, weddingDate }) => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.updateWedding(wedding.id, { date: weddingDate });
    await store.cloudSeed(wedding.id, { guests });
  }, { guests: GUESTS, weddingDate });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "guests");
  await expect(page.getByText("מציג 4 מתוך 4 רשומות")).toBeVisible({ timeout: 30_000 });
}

test("before the wedding only gifts show, including from guests who declined", async ({ page }) => {
  test.setTimeout(90_000);
  await openGuests(page, "gift-before", isoDaysFromToday(30));

  await expect.poll(() => statusCount(page, "given")).toBe(2);
  await expect.poll(() => statusCount(page, "missing")).toBe(0);
  if (!isTable(page)) await expect(page.getByTestId("guest-gift-badge").first()).toHaveText("500");

  await page.locator('[data-tour="guests-filters"]').getByRole("button", { name: /^סינונים/ }).click();
  const panel = page.locator("#guest-filters-panel");
  await expect(panel.getByRole("button", { name: /^לא נתנו/ })).toHaveCount(0);
  await panel.getByRole("button", { name: "נתנו ולא אישרו (1)" }).click();
  await expect(page.getByText("מציג 1 מתוך 4 רשומות")).toBeVisible();
});

test("from the wedding day confirmed guests without a gift show as not given", async ({ page }) => {
  test.setTimeout(90_000);
  await openGuests(page, "gift-after", isoDaysFromToday(-1));

  await expect.poll(() => statusCount(page, "given")).toBe(2);
  await expect.poll(() => statusCount(page, "missing")).toBe(1);
  if (!isTable(page)) {
    await expect(page.locator('[data-testid="guest-gift-badge"][data-gift-status="missing"]')).toHaveText("לא נתנו");
  }
  expect(await noHorizontalOverflow(page)).toBe(true);

  await page.locator('[data-tour="guests-filters"]').getByRole("button", { name: /^סינונים/ }).click();
  const panel = page.locator("#guest-filters-panel");
  await panel.getByRole("button", { name: "לא נתנו (1)" }).click();
  await expect(page.getByText("מציג 1 מתוך 4 רשומות")).toBeVisible();
  await panel.getByRole("button", { name: "נתנו (2)" }).click();
  await expect(page.getByText("מציג 2 מתוך 4 רשומות")).toBeVisible();
  await panel.getByRole("button", { name: "נתנו (2)" }).click();
  await expect(page.getByText("מציג 4 מתוך 4 רשומות")).toBeVisible();
  await panel.getByRole("button", { name: /^הצגת/ }).click();

  await page.getByRole("button", { name: "התאמת כרטיסי הסיכום" }).click();
  const editor = page.locator("#guest-summary-editor");
  await editor.getByRole("button", { name: "התקדמות מתנות" }).click();
  await editor.getByRole("button", { name: "סיום" }).click();
  const card = page.locator('[data-tour="guests-summary"] > div').filter({ hasText: "אישרו הגעה ונתנו מתנה" });
  await expect(card.locator("p").nth(1)).toHaveText("1/2");
  await expect(card).toContainText("+1 ממי שלא אישרו · 1 לא נתנו");
  expect(await noHorizontalOverflow(page)).toBe(true);
});
