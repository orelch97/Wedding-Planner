import { test, expect } from "@playwright/test";
import { assertEmulatorEnvironment, signUp, signIn, uniqueIdentity, navigateTo } from "./helpers/emulator.js";

// Edits must survive closing the app early, going offline, iOS taps that skip blur and edits from another device.
assertEmulatorEnvironment();

const synced = (page) => expect(page.locator('[aria-label="מצב סנכרון: מסונכרן"]')).toBeVisible({ timeout: 30_000 });

async function seedGuests(page) {
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        { id: 501, name: "שם ישן", phone: "", category: "", seats: 1, rsvp: "pending" },
        { id: 502, name: "אורח שני", phone: "", category: "", seats: 1, rsvp: "pending" },
      ],
    });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await synced(page);
  await navigateTo(page, "guests");
}

async function cloudGuests(page) {
  return page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"], isOwner: true });
    return Object.fromEntries(data.guests.map((g) => [g.id, { name: g.name, phone: g.phone }]));
  });
}

// Another device writing through the same sync path as the app.
async function otherDeviceEdit(page, id, patch) {
  await page.evaluate(async ({ id, patch }) => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"], isOwner: true });
    const baseline = new Map(data.guests.map((g) => [g.id, g]));
    const rows = data.guests.map((g) => (g.id === id ? { ...g, ...patch } : g));
    await store.cloudSyncDataset(wedding.id, "guests", rows, new Set(data.guests.map((g) => g.id)), baseline);
  }, { id, patch });
}

async function nameBoxWithValue(page, value) {
  const boxes = page.getByRole("textbox", { name: /^שם( האורח)?$/ });
  const count = await boxes.count();
  for (let i = 0; i < count; i++) {
    if ((await boxes.nth(i).inputValue()) === value) return boxes.nth(i);
  }
  throw new Error(`No name box with value ${value}`);
}

async function reopenNames(page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await synced(page);
  await navigateTo(page, "guests");
  const boxes = page.getByRole("textbox", { name: /^שם( האורח)?$/ });
  await expect(boxes.first()).toBeVisible();
  return boxes.evaluateAll((els) => els.map((el) => el.value));
}

test("P1 edit then switch screen without blur (iOS tap on a non-focusable tab)", async ({ page }, info) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("probe1"), { readyTimeout: 60_000 });
  await seedGuests(page);
  await (await nameBoxWithValue(page, "שם ישן")).fill("שם חדש P1");
  const selector = info.project.name.includes("mobile") ? "[data-mobile-tabbar] button" : '[data-tour="nav-overview"]';
  await page.locator(selector).first().evaluate((el) => el.click());
  await page.waitForTimeout(3000);
  expect(await reopenNames(page)).toContain("שם חדש P1");
});

test("P2 edit + blur, app closed 600ms later (before the 800ms save)", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("probe2"), { readyTimeout: 60_000 });
  await seedGuests(page);
  const box = await nameBoxWithValue(page, "שם ישן");
  await box.fill("שם חדש P2");
  await box.blur();
  await page.waitForTimeout(600);
  expect(await reopenNames(page)).toContain("שם חדש P2");
  await expect.poll(async () => (await cloudGuests(page))[501]?.name, { timeout: 15_000 }).toBe("שם חדש P2");
});

test("P2b app hidden right after typing (no blur), then killed", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("probe2b"), { readyTimeout: 60_000 });
  await seedGuests(page);
  await (await nameBoxWithValue(page, "שם ישן")).fill("שם חדש P2b");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(50);
  expect(await reopenNames(page)).toContain("שם חדש P2b");
});

test("P3 edit + blur while offline, app reopened online later", async ({ page, context }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("probe3"), { readyTimeout: 60_000 });
  await seedGuests(page);
  await context.setOffline(true);
  const box = await nameBoxWithValue(page, "שם ישן");
  await box.fill("שם חדש P3");
  await box.blur();
  await page.waitForTimeout(4000);
  await context.setOffline(false);
  expect(await reopenNames(page)).toContain("שם חדש P3");
  await expect.poll(async () => (await cloudGuests(page))[501]?.name, { timeout: 15_000 }).toBe("שם חדש P3");
});

test("P5 two devices edit different fields of the same guest", async ({ page, context, browser }) => {
  test.setTimeout(150_000);
  const identity = uniqueIdentity("probe5");
  await signUp(page, identity, { readyTimeout: 60_000 });
  await seedGuests(page);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await signIn(other, identity);
  await synced(other);

  await context.setOffline(true);
  const box = await nameBoxWithValue(page, "שם ישן");
  await box.fill("שם מהטלפון");
  await box.blur();
  await otherDeviceEdit(other, 501, { phone: "050-1234567" });
  await context.setOffline(false);
  await expect.poll(async () => JSON.stringify((await cloudGuests(other))[501]), { timeout: 40_000 })
    .toBe(JSON.stringify({ name: "שם מהטלפון", phone: "050-1234567" }));
  await otherContext.close();
});

test("P6 a real conflict on one guest does not block saving another", async ({ page, context, browser }) => {
  test.setTimeout(150_000);
  const identity = uniqueIdentity("probe6");
  await signUp(page, identity, { readyTimeout: 60_000 });
  await seedGuests(page);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await signIn(other, identity);
  await synced(other);

  await context.setOffline(true);
  const first = await nameBoxWithValue(page, "שם ישן");
  await first.fill("שם מקומי");
  await first.blur();
  const second = await nameBoxWithValue(page, "אורח שני");
  await second.fill("אורח שני מעודכן");
  await second.blur();
  await otherDeviceEdit(other, 501, { name: "שם ממכשיר אחר" });
  await context.setOffline(false);
  await expect.poll(async () => (await cloudGuests(other))[502]?.name, { timeout: 40_000 }).toBe("אורח שני מעודכן");
  expect((await cloudGuests(other))[501].name).toBe("שם ממכשיר אחר");

  const names = await reopenNames(page);
  expect(names).toContain("אורח שני מעודכן");
  await expect(page.getByText(/לא הוחלו, כי אותן רשומות נערכו בינתיים במכשיר אחר: שם מקומי/)).toBeVisible();
  await otherContext.close();
});

test("P7 guest added and app closed immediately", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("probe7"), { readyTimeout: 60_000 });
  await seedGuests(page);
  const toggle = page.locator('[data-tour="guests-add"]').getByRole("button", { name: "הוספת מוזמן חדש" });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await page.getByRole("textbox", { name: "שם האורח או המשפחה" }).fill("אורח חדש P7");
  await page.getByRole("button", { name: /הוסף לרשימה/ }).click();
  await page.waitForTimeout(150);
  expect(await reopenNames(page)).toContain("אורח חדש P7");
  await expect.poll(async () => Object.values(await cloudGuests(page)).some((g) => g.name === "אורח חדש P7"), { timeout: 15_000 }).toBe(true);
});

test("P4 control: edit + blur and wait 3s before closing", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, uniqueIdentity("probe4"), { readyTimeout: 60_000 });
  await seedGuests(page);
  const box = await nameBoxWithValue(page, "שם ישן");
  await box.fill("שם חדש P4");
  await box.blur();
  await page.waitForTimeout(3000);
  expect(await reopenNames(page)).toContain("שם חדש P4");
});
