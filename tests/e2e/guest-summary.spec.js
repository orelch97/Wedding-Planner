import { test, expect } from "@playwright/test";
import { assertEmulatorEnvironment, signUp, uniqueIdentity, navigateTo } from "./helpers/emulator.js";

assertEmulatorEnvironment();

const DEFAULT_CARDS = ["סה״כ רשומות", "סה״כ כיסאות", "סה״כ מתנות"];

const cardLabels = (page) =>
  page.locator('[data-tour="guests-summary"] > div').evaluateAll((cards) =>
    cards.map((card) => card.querySelector("p")?.textContent?.trim())
  );

test("guest summary cards can be swapped and persist after reload", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, uniqueIdentity("guest-summary-cards"), { readyTimeout: 60_000 });
  await navigateTo(page, "guests");

  expect(await cardLabels(page)).toEqual(DEFAULT_CARDS);

  await page.getByRole("button", { name: "התאמת כרטיסי הסיכום" }).click();
  const editor = page.locator("#guest-summary-editor");
  // RSVP totals live in their own bar and are not offered as cards.
  await expect(editor.getByRole("button", { name: /אישרו הגעה|ממתינים|לא מגיעים/ })).toHaveCount(0);
  await editor.getByRole("button", { name: "כנראה יבואו" }).click();
  await editor.getByRole("button", { name: "שותים אלכוהול" }).click();
  await expect(editor.getByRole("button", { name: "שותים אלכוהול" })).toHaveAttribute("aria-pressed", "true");
  // Up to eight cards: five selected still leaves room.
  await expect(editor.getByRole("button", { name: "מנות גלאט" })).toBeEnabled();
  await editor.getByRole("button", { name: "סה״כ מתנות" }).click();
  await editor.getByRole("button", { name: "סיום" }).click();
  await expect(editor).toHaveCount(0);

  const swapped = ["סה״כ רשומות", "סה״כ כיסאות", "כנראה יבואו", "שותים אלכוהול"];
  expect(await cardLabels(page)).toEqual(swapped);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // The preference is saved after a short debounce; wait for it before reloading.
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "guests");
  await expect.poll(() => cardLabels(page)).toEqual(swapped);

  await page.getByRole("button", { name: "התאמת כרטיסי הסיכום" }).click();
  await page.locator("#guest-summary-editor").getByRole("button", { name: "ברירת מחדל" }).click();
  expect(await cardLabels(page)).toEqual(DEFAULT_CARDS);
});

test("the unseated confirmed card shows seats to place and the record count", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, uniqueIdentity("guest-summary-unseated"), { readyTimeout: 60_000 });
  await navigateTo(page, "guests");
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        { id: 61, name: "Confirmed two", phone: "050-600-0061", seats: 2, rsvp: "confirmed", attendingCount: 2, gift: 0 },
        { id: 62, name: "Confirmed default", phone: "050-600-0062", seats: 3, rsvp: "confirmed", attendingCount: null, gift: 0 },
        { id: 63, name: "Confirmed seated", phone: "050-600-0063", seats: 4, rsvp: "confirmed", attendingCount: 4, gift: 0 },
        { id: 64, name: "Still pending", phone: "050-600-0064", seats: 5, rsvp: "pending", attendingCount: null, gift: 0 },
      ],
      tables: [{ id: 91, name: "Table one", type: "round", guestIds: [63] }],
    });
  });
  await expect(page.getByText("4 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "התאמת כרטיסי הסיכום" }).click();
  const editor = page.locator("#guest-summary-editor");
  await editor.getByRole("button", { name: "מאשרים שלא שובצו" }).click();
  await editor.getByRole("button", { name: "סיום" }).click();

  const card = page.locator('[data-tour="guests-summary"] > div').filter({ hasText: "מאשרים שלא שובצו" });
  await expect(card.locator("p").nth(1)).toHaveText("5");
  await expect(card).toContainText("כיסאות לשיבוץ · 2 רשומות");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("an untouched old five-card default is upgraded to the new default", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, uniqueIdentity("guest-summary-legacy"), { readyTimeout: 60_000 });
  await navigateTo(page, "guests");
  // Wait for the hook to persist the default, then overwrite it with the old default.
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith("guestSummaryCards")))).toBe(true);
  await page.evaluate(() => {
    const legacy = JSON.stringify(["records", "seats", "probably", "glatt", "considering"]);
    for (const key of Object.keys(localStorage)) {
      if (key.endsWith("guestSummaryCards")) localStorage.setItem(key, legacy);
    }
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "guests");
  await expect.poll(() => cardLabels(page)).toEqual(DEFAULT_CARDS);
});
