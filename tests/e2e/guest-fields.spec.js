import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { assertEmulatorEnvironment, signUp, uniqueIdentity, navigateTo } from "./helpers/emulator.js";
import { createInviteLink, joinViaInvite } from "./helpers/sharing.js";

assertEmulatorEnvironment();

const synced = (page) => page.locator('[aria-label="מצב סנכרון: מסונכרן"]');
const isMobile = (testInfo) => testInfo.project.name === "chromium-mobile";

async function openGuestDetails(page, name, testInfo) {
  if (!isMobile(testInfo)) return;
  const toggle = page.getByRole("button", { name: `פתיחת פרטי ${name}` });
  if (await toggle.count()) await toggle.click();
}

async function cloudGuests(page) {
  return page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    return store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
  });
}

test("couples define their own guest fields and they flow through the list, filters, cards, CSV and sharing", async ({ page, browser }, testInfo) => {
  test.setTimeout(300_000);
  await signUp(page, uniqueIdentity("guest-fields"), { readyTimeout: 60_000 });
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        { id: 1, name: "דנה", phone: "050-500-0001", seats: 3, rsvp: "confirmed", attendingCount: 3 },
        { id: 2, name: "יואב", phone: "050-500-0002", seats: 2, rsvp: "pending" },
      ],
    });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(synced(page)).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "guests");

  // Manage fields: add, hide a built-in, rename, delete and restore.
  await page.getByRole("button", { name: "ניהול שדות" }).click();
  const dialog = page.getByRole("dialog", { name: "שדות המוזמנים" });
  const nameBox = dialog.getByRole("textbox", { name: "שם השדה החדש" });
  await nameBox.fill("טבעוני");
  await dialog.getByRole("button", { name: "הוספה" }).click();
  await nameBox.fill("מספר ילדים");
  await dialog.getByRole("combobox", { name: "סוג השדה החדש" }).selectOption("number");
  await dialog.getByRole("button", { name: "הוספה" }).click();
  await nameBox.fill("טבעוני");
  await dialog.getByRole("button", { name: "הוספה" }).click();
  await expect(page.getByText("כבר יש שדה בשם הזה")).toBeVisible();
  await nameBox.fill("");
  await dialog.getByRole("button", { name: "השדה לשקול: מוצג" }).click();
  await expect(dialog.getByRole("button", { name: "השדה לשקול: מוסתר" })).toHaveAttribute("aria-pressed", "false");
  await dialog.getByRole("button", { name: "עריכת טבעוני" }).click();
  const rename = dialog.getByRole("textbox", { name: "שם השדה טבעוני" });
  await rename.fill("טבעונים");
  await rename.press("Enter");
  await expect(dialog.getByRole("button", { name: "עריכת טבעונים" })).toBeVisible();
  await dialog.getByRole("button", { name: "מחיקת השדה מספר ילדים" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "מחיקת השדה" }).click();
  await expect(dialog.getByRole("button", { name: "מחיקת השדה מספר ילדים" })).toHaveCount(0);
  await dialog.getByText(/שדות שנמחקו/).click();
  await dialog.getByRole("button", { name: "שחזור השדה מספר ילדים" }).click();
  await expect(dialog.getByRole("button", { name: "מחיקת השדה מספר ילדים" })).toBeVisible();
  // Built-in suggestions can be deleted and restored too.
  await dialog.getByRole("button", { name: "מחיקת השדה גלאט" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "מחיקת השדה" }).click();
  await expect(dialog.getByRole("button", { name: "מחיקת השדה גלאט" })).toHaveCount(0);
  await dialog.getByText(/שדות שנמחקו/).click();
  await dialog.getByRole("button", { name: "שחזור השדה גלאט" }).click();
  await expect(dialog.getByRole("button", { name: "מחיקת השדה גלאט" })).toBeVisible();
  await dialog.getByRole("button", { name: "סיום" }).click();
  await expect(dialog).toHaveCount(0);

  // Fill values on a guest.
  await openGuestDetails(page, "דנה", testInfo);
  await page.getByRole("checkbox", { name: "טבעונים — דנה" }).check();
  const kids = page.getByRole("spinbutton", { name: "מספר ילדים — דנה" });
  await kids.fill("2");
  await kids.press("Tab");
  await expect(page.getByRole("button", { name: "לשקול", exact: true })).toHaveCount(0);

  // Filter by the custom field; hidden built-ins are not offered.
  const bar = page.locator('[data-tour="guests-filters"]');
  await bar.getByRole("button", { name: /^סינונים/ }).click();
  const panel = page.locator("#guest-filters-panel");
  await expect(panel.getByRole("button", { name: "לשקול", exact: true })).toHaveCount(0);
  await panel.getByRole("button", { name: "טבעונים", exact: true }).click();
  await expect(panel.getByRole("button", { name: /הצגת 1 רשומות/ })).toBeVisible();
  await panel.getByRole("button", { name: /הצגת 1 רשומות/ }).click();
  await bar.getByRole("button", { name: "נקה", exact: true }).click();
  await expect(page.getByText("מציג 2 מתוך 2 רשומות")).toBeVisible();

  // Summary cards: the custom fields are offered and counted.
  await page.getByRole("button", { name: "התאמת כרטיסי הסיכום" }).click();
  const editor = page.locator("#guest-summary-editor");
  await expect(editor.getByRole("button", { name: "לשקול הזמנה" })).toHaveCount(0);
  await editor.getByRole("button", { name: "טבעונים", exact: true }).click();
  await editor.getByRole("button", { name: "מספר ילדים", exact: true }).click();
  await editor.getByRole("button", { name: "סיום" }).click();
  const summary = page.locator('[data-tour="guests-summary"]');
  await expect(summary.locator("> div").filter({ hasText: "טבעונים" })).toContainText("3");
  await expect(summary.locator("> div").filter({ hasText: "מספר ילדים" })).toContainText("2");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  // Saved to the shared wedding settings and on the guest record.
  await expect.poll(async () => {
    const data = await cloudGuests(page);
    const fields = data.settings?.guestFields?.fields || [];
    const vegan = fields.find((f) => f.label === "טבעונים");
    const kidsField = fields.find((f) => f.label === "מספר ילדים");
    const dana = data.guests.find((g) => g.id === 1);
    return Boolean(vegan && kidsField && !kidsField.deleted && !vegan.hidden && dana?.custom?.[vegan.key] === true && dana?.custom?.[kidsField.key] === 2
      && fields.find((f) => f.key === "considering")?.hidden === true);
  }, { timeout: 30_000 }).toBe(true);

  // CSV export carries the custom columns.
  const downloadPromise = page.waitForEvent("download");
  await page.locator('[data-tour="guests-management"]').getByRole("button", { name: "ייצוא", exact: true }).click();
  const csv = readFileSync(await (await downloadPromise).path(), "utf8");
  expect(csv.split("\n")[0]).toContain("טבעונים,מספר ילדים");
  expect(csv).toMatch(/דנה,.*,כן,2/);

  // Survives a reload.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(synced(page)).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "guests");
  await openGuestDetails(page, "דנה", testInfo);
  await expect(page.getByRole("checkbox", { name: "טבעונים — דנה" })).toBeChecked();
  await expect(page.getByRole("spinbutton", { name: "מספר ילדים — דנה" })).toHaveValue("2");

  // Clearing one value while another remains really clears it in the cloud.
  await page.getByRole("checkbox", { name: "טבעונים — דנה" }).uncheck();
  await expect.poll(async () => {
    const data = await cloudGuests(page);
    const vegan = (data.settings?.guestFields?.fields || []).find((f) => f.label === "טבעונים");
    const dana = data.guests.find((g) => g.id === 1);
    return vegan ? JSON.stringify(Object.keys(dana?.custom || {}).includes(vegan.key)) + ":" + Object.keys(dana?.custom || {}).length : "?";
  }, { timeout: 30_000 }).toBe("false:1");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(synced(page)).toBeVisible({ timeout: 30_000 });
  await navigateTo(page, "guests");
  await openGuestDetails(page, "דנה", testInfo);
  await expect(page.getByRole("checkbox", { name: "טבעונים — דנה" })).not.toBeChecked();
  await page.getByRole("checkbox", { name: "טבעונים — דנה" }).check();

  // A partner on the wedding sees the same fields and values.
  const link = await createInviteLink(page, { role: "editor", scopes: ["guests"] });
  const partner = await joinViaInvite(browser, testInfo.project.use, link, "guest-fields-partner");
  try {
    await navigateTo(partner.page, "guests");
    await openGuestDetails(partner.page, "דנה", testInfo);
    await expect(partner.page.getByRole("checkbox", { name: "טבעונים — דנה" })).toBeChecked({ timeout: 30_000 });
    await expect(partner.page.getByRole("button", { name: "לשקול", exact: true })).toHaveCount(0);
    expect(partner.pageErrors).toEqual([]);
  } finally {
    await partner.context.close();
  }
});
