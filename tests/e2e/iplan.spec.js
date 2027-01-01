import { test, expect } from "@playwright/test";
import { assertEmulatorEnvironment, signUp, uniqueIdentity, navigateTo } from "./helpers/emulator.js";
import { blockCloudRequests } from "./helpers/sharing.js";

assertEmulatorEnvironment();
const attemptsByPage = new WeakMap();
const iplanTestIdentity = {
  id: "iplan-bell-owner",
  email: "orelch97@gmail.com",
  password: "E2E-only-Password-938!",
};

async function signUpIplanOwner(page, label, email = iplanTestIdentity.email) {
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
  const firestoreReset = await fetch(
    `http://${firestoreHost}/emulator/v1/projects/${process.env.GCLOUD_PROJECT}/databases/(default)/documents`,
    { method: "DELETE" }
  );
  if (!firestoreReset.ok) throw new Error("Could not reset demo Firestore emulator data.");
  const resetResponse = await fetch(
    `http://${authHost}/emulator/v1/projects/${process.env.GCLOUD_PROJECT}/accounts`,
    { method: "DELETE" }
  );
  if (!resetResponse.ok) throw new Error("Could not reset demo Auth emulator accounts.");
  await signUp(page, { ...iplanTestIdentity, email, id: label }, { readyTimeout: 60_000 });
  // These tests drive the manual review; automatic updates have their own test below.
  await page.evaluate(() => localStorage.setItem("wp:v1:iplan-auto-apply", "false"));
}

test.beforeEach(async ({ page }) => {
  attemptsByPage.set(page, await blockCloudRequests(page));
});
test.afterEach(async ({ page }) => {
  expect(attemptsByPage.get(page)).toEqual([]);
});

async function openIplanModalFromBell(page) {
  if ((page.viewportSize()?.width || 0) < 480) {
    test.skip(true, "The RSVP notification bell is intentionally desktop-only.");
  }
  await page.getByTestId("activity-bell-btn").click();
  await page.getByTestId("activity-open-iplan-btn").click();
  return page.getByTestId("iplan-sync-modal");
}

test("iPlan controls stay hidden when no iPlan source is available", async ({ page }) => {
  await signUp(page, uniqueIdentity("iplan-no-source"), { readyTimeout: 60_000 });
  await navigateTo(page, "guests");
  await expect(page.getByTestId("activity-bell-btn")).toHaveCount(0);
  await expect(page.getByTestId("activity-open-iplan-btn")).toHaveCount(0);
});

test("iPlan bell is shown only to the designated email when a source is available", async ({ page }) => {
  await signUpIplanOwner(page, "iplan-bell-owner");
  await navigateTo(page, "guests");
  await page.evaluate(() => window.postMessage({ type: "WEDDING_PLANNER_IPLAN_EXTENSION_AVAILABLE" }, "*"));
  const bell = page.getByTestId("activity-bell-btn");
  if ((page.viewportSize()?.width || 0) < 480) {
    await expect(bell).toBeHidden();
    return;
  }
  await expect(bell).toBeVisible();

  await page.getByTestId("activity-bell-btn").click();
  await expect(page.getByTestId("activity-open-iplan-btn")).toBeVisible();
});

test("iPlan bell remains visible in a compact desktop window", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await signUpIplanOwner(page, "iplan-bell-compact-desktop");
  await navigateTo(page, "guests");
  await page.evaluate(() => window.postMessage({ type: "WEDDING_PLANNER_IPLAN_EXTENSION_AVAILABLE" }, "*"));
  if (testInfo.project.name === "chromium-mobile") {
    // A phone turned sideways is wider than 480px but must still hide the desktop-only bell.
    await expect(page.getByTestId("iplan-bell-slot")).toBeHidden();
    await expect(page.getByTestId("activity-bell-btn")).toBeHidden();
    return;
  }
  await expect(page.getByTestId("activity-bell-btn")).toBeVisible();
});

test("the second allowlisted email also sees the iPlan bell", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "chromium-mobile", "The RSVP notification bell is intentionally desktop-only.");
  await signUpIplanOwner(page, "iplan-bell-meitar", "meitar1703@gmail.com");
  await navigateTo(page, "guests");
  await page.evaluate(() => window.postMessage({ type: "WEDDING_PLANNER_IPLAN_EXTENSION_AVAILABLE" }, "*"));
  await expect(page.getByTestId("activity-bell-btn")).toBeVisible();
});

test("Escape closes the bell popover and returns focus to the bell", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "chromium-mobile", "The RSVP notification bell is intentionally desktop-only.");
  await signUpIplanOwner(page, "iplan-bell-escape");
  await navigateTo(page, "guests");
  await page.evaluate(() => window.postMessage({ type: "WEDDING_PLANNER_IPLAN_EXTENSION_AVAILABLE" }, "*"));
  const bell = page.getByTestId("activity-bell-btn");
  await bell.click();
  await expect(page.getByTestId("activity-bell-popover")).toBeVisible();
  await expect(bell).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("activity-bell-popover")).toHaveCount(0);
  await expect(bell).toHaveAttribute("aria-expanded", "false");
  await expect(bell).toBeFocused();
});

test("iPlan bell remains hidden from other signed-in users even when the extension is available", async ({ page }) => {
  await signUp(page, uniqueIdentity("iplan-bell-restricted"), { readyTimeout: 60_000 });
  await navigateTo(page, "guests");
  await page.evaluate(() => window.postMessage({ type: "WEDDING_PLANNER_IPLAN_EXTENSION_AVAILABLE" }, "*"));
  await expect(page.getByTestId("activity-bell-btn")).toHaveCount(0);
});

test("iPlan RSVP preview modal matches by phone and exact name, and updates ONLY rsvp + attendingCount on approval", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-rsvp-sync");
  await navigateTo(page, "guests");

  // זריעת שלושה מוזמנים: שניים עם טלפון ואחד ללא טלפון (כמו 293 הרשומות בחתונה האמיתית)
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        {
          id: 101,
          name: "ליאור אלעזרי",
          phone: "050-697-0046",
          category: "משפחה",
          seats: 2,
          mention: "הערה חשובה שאסור לדרוס",
          rsvp: "pending",
          attendingCount: null,
          gift: 500,
        },
        {
          id: 102,
          name: "דנה כהן",
          phone: "052-111-2222",
          category: "חברים",
          seats: 3,
          mention: "חברה מהלימודים",
          rsvp: "pending",
          attendingCount: null,
          gift: 0,
        },
        {
          id: 103,
          name: "נריה ושילת בחור",
          phone: "",
          category: "חברים חתן",
          seats: 2,
          mention: "ללא מספר טלפון אצלנו",
          rsvp: "pending",
          attendingCount: null,
          gift: 350,
        },
        {
          id: 104,
          name: "אופיר ושרון",
          phone: "050-444-5566",
          category: "חברים כלה",
          seats: 2,
          mention: "מתלבטים לגבי הגעה",
          rsvp: "pending",
          attendingCount: null,
          gift: 0,
        },
      ],
    });
  });

  await expect(page.getByText("4 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  // Extension presence exposes the single iPlan entrypoint in the activity bell.
  await page.evaluate(() => window.postMessage({ type: "WEDDING_PLANNER_IPLAN_EXTENSION_AVAILABLE" }, "*"));
  const modal = await openIplanModalFromBell(page);
  await expect(modal).toBeVisible();

  // העלאת קובץ CSV במבנה הייצוא של iPlan (כולל רשומה בעמודת "מתלבטים")
  const csvContent = [
    ",,שיוך,,פרטי התקשרות,,,כתובת,,,,,,,,",
    "הזמנה לכבוד,מס' אורחים שהוזמנו,צד,קבוצה,סלולרי,טלפון רגיל,אימייל,עיר,רחוב,מיקוד,תא דואר,,אישרו שיגיעו,מתלבטים,מספר שולחן,הגיעו",
    "ליאור אלעזרי,2,חתן,משפחה,0506970046,,,,,,,,2,,,",
    "דנה כהן,3,כלה,חברים,0521112222,,,,,,,,0,,,",
    "נריה ושילת בחור,2,חתן,חברים,0549998877,,,,,,,,2,,,",
    "אופיר ושרון,2,כלה,חברים,0504445566,,,,,,,,0,2,,",
  ].join("\n");

  await modal.getByTestId("iplan-file-input").setInputFiles({
    name: "iplan-export.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("\uFEFF" + csvContent, "utf8"),
  });

  // וידוא שארבע הרשומות מוצגות בפופ-אפ האישור (כולל נריה ושילת בחור לפי שם, ואופיר ושרון כ"מתלבטים")
  await expect(modal.getByTestId("iplan-update-row-101")).toBeVisible();
  await expect(modal.getByTestId("iplan-update-row-102")).toBeVisible();
  await expect(modal.getByTestId("iplan-update-row-103")).toBeVisible();
  await expect(modal.getByTestId("iplan-update-row-104")).toBeVisible();
  await expect(modal.getByTestId("iplan-update-row-104")).toContainText("מתלבטים");
  await expect(modal.getByTestId("iplan-approve-btn")).toContainText("כן, עדכן אישורי הגעה (4)");

  const beforeApproval = await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    return data.guests.map(({ id, rsvp, attendingCount }) => ({ id, rsvp, attendingCount }));
  });
  expect(beforeApproval.every((guest) => guest.rsvp === "pending" && guest.attendingCount == null)).toBe(true);

  // אישור העדכון
  await modal.getByTestId("iplan-approve-btn").click();
  await expect(modal).toHaveCount(0);

  // וידוא ב-Firestore שרק שדה אישור ההגעה (rsvp + attendingCount) עודכן, ושום שדה אחר לא השתנה
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const store = await import("/src/lib/firebaseStore.js");
          const [wedding] = await store.listWeddings();
          const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
          const g101 = data.guests.find((g) => g.id === 101);
          const g102 = data.guests.find((g) => g.id === 102);
          const g103 = data.guests.find((g) => g.id === 103);
          const g104 = data.guests.find((g) => g.id === 104);
          return { g101, g102, g103, g104 };
        }),
      { timeout: 30_000 }
    )
    .toMatchObject({
      g101: {
        id: 101,
        name: "ליאור אלעזרי",
        phone: "050-697-0046",
        category: "משפחה",
        seats: 2,
        mention: "הערה חשובה שאסור לדרוס",
        rsvp: "confirmed",
        attendingCount: 2,
        gift: 500,
      },
      g102: {
        id: 102,
        name: "דנה כהן",
        phone: "052-111-2222",
        category: "חברים",
        seats: 3,
        mention: "חברה מהלימודים",
        rsvp: "declined",
        attendingCount: 0,
        gift: 0,
      },
      g103: {
        id: 103,
        name: "נריה ושילת בחור",
        phone: "",
        category: "חברים חתן",
        seats: 2,
        mention: "ללא מספר טלפון אצלנו",
        rsvp: "confirmed",
        attendingCount: 2,
        gift: 350,
      },
      g104: {
        id: 104,

        name: "אופיר ושרון",
        phone: "050-444-5566",
        category: "חברים כלה",
        seats: 2,
        mention: "מתלבטים לגבי הגעה",
        rsvp: "maybe",
        attendingCount: 0,
        gift: 0,
      },
    });
});

test("split iPlan RSVP (1 coming + 1 undecided) is approved as confirmed/1 with a split note and badge", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "chromium-mobile", "The iPlan review is opened from the desktop-only bell.");
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-split-rsvp");
  await navigateTo(page, "guests");
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [{
        id: 950, name: "שחר דלל", phone: "054-482-6052", category: "QA", seats: 2,
        mention: "הערה ידנית", rsvp: "pending", attendingCount: null, gift: 0,
      }],
    });
  });
  await expect(page.getByText("1 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });
  // An older extension resolved this invitation to "maybe"; the breakdown must win.
  await page.evaluate(() => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    syncedAt: new Date().toISOString(),
    rows: [{
      name: "שחר דלל", phone: "0544826052", invited: 2,
      rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering",
      breakdown: { confirmed: 1, maybe: 1, declined: 0 },
    }],
  }, "*"));

  const modal = await openIplanModalFromBell(page);
  const row = modal.getByTestId("iplan-update-row-950");
  await expect(row).toBeVisible();
  await expect(row.getByTestId("iplan-split-note")).toHaveText("⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט");
  await modal.getByTestId("iplan-approve-btn").click();
  await expect(modal).toHaveCount(0);

  await expect.poll(async () => page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    const g = data.guests.find((guest) => guest.id === 950);
    return { rsvp: g?.rsvp, attendingCount: g?.attendingCount, iplanNotes: g?.iplanNotes, mention: g?.mention };
  }), { timeout: 30_000 }).toEqual({
    rsvp: "confirmed",
    attendingCount: 1,
    iplanNotes: "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט",
    mention: "הערה ידנית",
  });
  const badge = page.locator('[data-testid="guest-split-rsvp"]:visible');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveAttribute("aria-label", "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט");
});

test("a guest with a split RSVP note shows the split badge on desktop and mobile", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await signUp(page, uniqueIdentity("split-badge"), { readyTimeout: 60_000 });
  await navigateTo(page, "guests");
  const note = "⚠️ פיצול אישורים: 1 מגיע, 1 מתלבט";
  await page.evaluate(async (iplanNotes) => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        { id: 960, name: "משפחה מפוצלת", phone: "050-100-2000", category: "", seats: 2, rsvp: "confirmed", attendingCount: 1, iplanNotes },
        { id: 961, name: "משפחה רגילה", phone: "050-100-3000", category: "", seats: 2, rsvp: "confirmed", attendingCount: 2 },
      ],
    });
  }, note);
  await expect(page.getByText("2 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  // Desktop table and mobile cards both stay mounted; only one layout is visible.
  const badge = page.locator('[data-testid="guest-split-rsvp"]:visible');
  await expect(badge).toHaveCount(1);
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText("פיצול");
  await expect(badge).toHaveAttribute("aria-label", note);

  if (testInfo.project.name === "chromium-mobile") {
    await page.getByRole("button", { name: "פתיחת פרטי משפחה מפוצלת" }).click();
    await expect(page.locator('[data-testid="guest-split-rsvp-note"]:visible')).toHaveText(note);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test("iPlan approval failure leaves guests unchanged, shows no success, and can be retried", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-commit-failure");
  await navigateTo(page, "guests");
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [{
        id: 901,
        name: "Commit failure guest",
        phone: "050-888-9000",
        category: "QA",
        seats: 2,
        mention: "Preserve this note",
        rsvp: "pending",
        attendingCount: null,
        gift: 0,
      }],
    });
  });
  await expect(page.getByText("1 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    syncedAt: new Date().toISOString(),
    rows: [{ name: "Commit failure guest", phone: "0508889000", invited: 2, rsvp: "confirmed", attendingCount: 2, hasResponse: true }],
  }, "*"));

  const modal = await openIplanModalFromBell(page);
  await expect(modal.getByTestId("iplan-update-row-901")).toBeVisible();
  let commitWasIntercepted = false;
  await page.route(/commitIplanRsvpUpdates/, async (route) => {
    commitWasIntercepted = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ error: { status: "ABORTED", message: "Simulated stale RSVP" } }),
    });
  });
  await modal.getByTestId("iplan-approve-btn").click();
  expect(commitWasIntercepted).toBe(true);
  await expect(modal.getByRole("alert")).toContainText("שמירת העדכונים נכשלה");
  await expect(modal).toBeVisible();
  await expect(page.getByText("עודכנו אישורי הגעה עבור 1 רשומות", { exact: true })).toHaveCount(0);

  const afterFailedCommit = await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    return data.guests.find((guest) => guest.id === 901);
  });
  expect(afterFailedCommit).toMatchObject({
    id: 901,
    name: "Commit failure guest",
    rsvp: "pending",
    attendingCount: null,
    mention: "Preserve this note",
  });

  await page.unroute(/commitIplanRsvpUpdates/);
  await modal.getByTestId("iplan-approve-btn").click();
  await expect(modal).toHaveCount(0);
  await expect.poll(async () => page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    const guest = data.guests.find((row) => row.id === 901);
    return { rsvp: guest?.rsvp, attendingCount: guest?.attendingCount, mention: guest?.mention };
  }), { timeout: 30_000 }).toEqual({ rsvp: "confirmed", attendingCount: 2, mention: "Preserve this note" });
});

test("server rejects a stale iPlan approval atomically without adding activity", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-stale-server");
  await navigateTo(page, "guests");
  const weddingId = await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [{
        id: 902,
        name: "Stale RSVP guest",
        phone: "050-777-9000",
        category: "QA",
        seats: 2,
        mention: "Keep this untouched",
        rsvp: "pending",
        attendingCount: null,
        gift: 0,
      }],
    });
    return wedding.id;
  });
  await expect(page.getByText("1 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    syncedAt: new Date().toISOString(),
    rows: [{ name: "Stale RSVP guest", phone: "0507779000", invited: 2, rsvp: "confirmed", attendingCount: 2, hasResponse: true }],
  }, "*"));
  const modal = await openIplanModalFromBell(page);
  await expect(modal.getByTestId("iplan-update-row-902")).toBeVisible();

  let concurrentUpdateApplied = false;
  await page.route(/commitIplanRsvpUpdates/, async (route) => {
    await page.evaluate(async (weddingId) => {
      const store = await import("/src/lib/firebaseStore.js");
      const data = await store.cloudFetchAll(weddingId, { scopes: ["guests"] });
      const rows = data.guests.map((guest) => guest.id === 902
        ? { ...guest, rsvp: "declined", attendingCount: 0 }
        : guest);
      await store.cloudSyncDataset(
        weddingId,
        "guests",
        rows,
        new Set(data.guests.map((guest) => guest.id)),
        new Map(data.guests.map((guest) => [guest.id, guest]))
      );
    }, weddingId);
    concurrentUpdateApplied = true;
    await route.continue();
  });

  await modal.getByTestId("iplan-approve-btn").click();
  await expect.poll(() => concurrentUpdateApplied).toBe(true);
  await expect(modal.getByRole("alert")).toContainText("שמירת העדכונים נכשלה");
  await expect(modal).toBeVisible();
  await expect(page.getByText("עודכנו אישורי הגעה עבור 1 רשומות", { exact: true })).toHaveCount(0);

  const result = await page.evaluate(async (weddingId) => {
    const store = await import("/src/lib/firebaseStore.js");
    const data = await store.cloudFetchAll(weddingId, { scopes: ["guests"] });
    const guest = data.guests.find((row) => row.id === 902);
    const activity = await new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error("Timed out reading the iPlan activity stream."));
      }, 10_000);
      unsubscribe = store.subscribeActivity(weddingId, (items) => {
        clearTimeout(timer);
        unsubscribe();
        resolve(items);
      }, reject);
    });
    return { guest, activityCount: activity.length };
  }, weddingId);
  expect(result.guest).toMatchObject({
    id: 902,
    name: "Stale RSVP guest",
    rsvp: "declined",
    attendingCount: 0,
    mention: "Keep this untouched",
  });
  expect(result.activityCount).toBe(0);
});

test("iPlan commit rejects a malformed batch without partially updating guests or activity", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-invalid-batch");
  await navigateTo(page, "guests");
  const result = await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [{ id: 905, name: "Atomic validation guest", seats: 2, rsvp: "pending", attendingCount: null, mention: "Preserve", gift: 0 }],
    });
    let errorCode = "";
    try {
      await store.commitIplanRsvpUpdates(wedding.id, [
        {
          guestId: 905,
          guestName: "Atomic validation guest",
          fromRsvp: "pending",
          fromAttendingCount: 0,
          toRsvp: "confirmed",
          toAttendingCount: 2,
        },
        {
          guestId: 906,
          fromRsvp: "pending",
          toRsvp: "not-a-status",
        },
      ], { source: "invalid-batch-test" });
    } catch (error) {
      errorCode = error.code || "";
    }
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    const guest = data.guests.find((row) => row.id === 905);
    const activity = await new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error("Timed out reading iPlan activity after invalid batch."));
      }, 10_000);
      unsubscribe = store.subscribeActivity(wedding.id, (items) => {
        clearTimeout(timer);
        unsubscribe();
        resolve(items);
      }, reject);
    });
    return { errorCode, guest, activityCount: activity.length };
  });

  expect(result.errorCode).toContain("invalid-argument");
  expect(result.guest).toMatchObject({ rsvp: "pending", attendingCount: null, mention: "Preserve" });
  expect(result.activityCount).toBe(0);
});

test("legacy iPlan client activity-only commit does not update guest RSVPs", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-legacy-client");
  await navigateTo(page, "guests");
  const result = await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [{ id: 903, name: "Legacy client guest", phone: "050-777-9003", seats: 2, rsvp: "pending", attendingCount: null, mention: "Preserve", gift: 0 }],
    });
    const response = await store.commitIplanRsvpUpdates(wedding.id, [{
      guestId: 903,
      guestName: "Legacy client guest",
      fromRsvp: "pending",
      fromAttendingCount: 0,
      toRsvp: "confirmed",
      toAttendingCount: 2,
    }], { source: "legacy-compat-test", applyToGuests: false });
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    const guest = data.guests.find((row) => row.id === 903);
    const activity = await new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error("Timed out reading the legacy iPlan activity record."));
      }, 10_000);
      unsubscribe = store.subscribeActivity(wedding.id, (items) => {
        if (!items.some((item) => item.batchId === response.batchId)) return;
        clearTimeout(timer);
        unsubscribe();
        resolve(items.find((item) => item.batchId === response.batchId));
      }, reject);
    });
    return { response, guest, activity };
  });

  expect(result.response).toMatchObject({ updatedCount: 1, appliedToGuests: false });
  expect(result.guest).toMatchObject({ rsvp: "pending", attendingCount: null, mention: "Preserve" });
  expect(result.activity).toMatchObject({ source: "legacy-compat-test", updatedCount: 1 });
});

test("a newer iPlan snapshot cannot silently replace an open review; only explicit refresh rebases it", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-pinned-review");
  await navigateTo(page, "guests");
  const weddingId = await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [{ id: 904, name: "Pinned review guest", phone: "050-777-9004", seats: 2, rsvp: "pending", attendingCount: null, mention: "Unchanged", gift: 0 }],
    });
    return wedding.id;
  });
  await expect(page.getByText("1 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  const proposedRows = [{ name: "Pinned review guest", phone: "0507779004", invited: 2, rsvp: "confirmed", attendingCount: 2, hasResponse: true }];
  const refreshedRows = [{ name: "Pinned review guest", phone: "0507779004", invited: 2, rsvp: "pending", attendingCount: 0, hasResponse: false }];
  const postSnapshot = (rows, syncedAt) => page.evaluate(({ rows, syncedAt }) => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    rows,
    syncedAt,
  }, "*"), { rows, syncedAt });

  await postSnapshot(proposedRows, "2026-10-21T12:00:00.000Z");
  const modal = await openIplanModalFromBell(page);
  await expect(modal.getByTestId("iplan-update-row-904")).toBeVisible();
  await expect(modal.getByTestId("iplan-approve-btn")).toContainText("(1)");

  await postSnapshot(refreshedRows, "2026-10-21T12:01:00.000Z");
  await expect(modal.getByRole("status")).toContainText("הרשימה נשארה כפי שנבדקה");
  await expect(modal.getByTestId("iplan-update-row-904")).toBeVisible();
  await expect(modal.getByTestId("iplan-approve-btn")).toContainText("(1)");
  const beforeExplicitRefresh = await page.evaluate(async (weddingId) => {
    const store = await import("/src/lib/firebaseStore.js");
    const data = await store.cloudFetchAll(weddingId, { scopes: ["guests"] });
    return data.guests.find((guest) => guest.id === 904);
  }, weddingId);
  expect(beforeExplicitRefresh).toMatchObject({ rsvp: "pending", attendingCount: null, mention: "Unchanged" });

  await modal.getByRole("button", { name: "רענון מהתוסף", exact: true }).click();
  await postSnapshot(refreshedRows, "2026-10-21T12:01:01.000Z");
  await expect(modal).toContainText("לא נמצאו הבדלים בסריקה הנוכחית");
  await expect(modal.getByTestId("iplan-approve-btn")).toBeDisabled();
  await expect(page.getByText("עודכנו אישורי הגעה עבור 1 רשומות", { exact: true })).toHaveCount(0);
});

test("rows deleted in iPlan disappear from the review once a newer full list arrives; an older list is ignored", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-deleted-rows");
  await navigateTo(page, "guests");
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [{ id: 905, name: "Kept guest", phone: "050-777-9005", seats: 1, rsvp: "pending", attendingCount: null, gift: 0 }],
    });
  });
  await expect(page.getByText("1 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  const kept = { name: "Kept guest", phone: "0507779005", invited: 1, rsvp: "pending", attendingCount: 0, hasResponse: false };
  const stillInIplan = { name: "Still in iPlan only", phone: "", invited: 1, rsvp: "pending", attendingCount: 0, hasResponse: false };
  const deletedLater = { name: "Deleted from iPlan", phone: "", invited: 1, rsvp: "pending", attendingCount: 0, hasResponse: false };
  const postSnapshot = (rows, syncedAt) => page.evaluate(({ rows, syncedAt }) => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    rows,
    syncedAt,
  }, "*"), { rows, syncedAt });

  await postSnapshot([kept, stillInIplan, deletedLater], "2026-10-21T12:00:00.000Z");
  await postSnapshot([kept, stillInIplan], "2026-10-21T12:05:00.000Z");
  await postSnapshot([kept, stillInIplan, deletedLater], "2026-10-21T11:00:00.000Z");
  const modal = await openIplanModalFromBell(page);
  await modal.getByText("פירוט שורות שלא עודכנו").click();
  await expect(modal.getByText("Still in iPlan only")).toBeVisible();
  await expect(modal.getByText("Deleted from iPlan")).toHaveCount(0);
});

test("a sync key issued for a second computer keeps the first computer's key working", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-device-keys");
  const { weddingId, env, first, second } = await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const a = await store.issueIplanSyncToken(wedding.id);
    const b = await store.issueIplanSyncToken(wedding.id);
    return { weddingId: wedding.id, env: a.env, first: a.token, second: b.token };
  });
  expect(first).not.toBe(second);
  const url = `http://127.0.0.1:5001/${process.env.GCLOUD_PROJECT}/europe-west1/iplanExtensionSync`;
  const upload = (token) => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ env, weddingId, token, rows: [{ name: "Device key guest", phone: "0507779010", invited: 1, rsvp: "pending" }] }),
  }).then((res) => res.status);
  expect(await upload(first)).toBe(200);
  expect(await upload(second)).toBe(200);
  expect(await upload("not-a-key")).toBe(403);
});

test("the bell shows seat counts that differ from iPlan and can update ours after confirmation", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "chromium-mobile", "The RSVP notification bell is intentionally desktop-only.");
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-seat-mismatch");
  await navigateTo(page, "guests");
  const weddingId = await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        { id: 911, name: "Seat gap guest", phone: "050-777-9011", seats: 1, rsvp: "confirmed", attendingCount: 1, gift: 0, mention: "Keep" },
        { id: 912, name: "Seat match guest", phone: "050-777-9012", seats: 2, rsvp: "pending", attendingCount: null, gift: 0 },
      ],
    });
    return wedding.id;
  });
  await expect(page.getByText("2 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });
  await page.evaluate((rows) => window.postMessage({ type: "WEDDING_PLANNER_IPLAN_ROWS", rows, syncedAt: new Date().toISOString() }, "*"), [
    { name: "Seat gap guest", phone: "0507779011", invited: 4, rsvp: "confirmed", attendingCount: 1, hasResponse: true },
    { name: "Seat match guest", phone: "0507779012", invited: 2, rsvp: "pending", attendingCount: 0, hasResponse: false },
  ]);

  await expect(page.getByTestId("activity-bell-badge")).toHaveText("1");
  await page.getByTestId("activity-bell-btn").click();
  await expect(page.getByTestId("iplan-count-check")).toContainText("1 עם מספר מוזמנים שונה");
  const mismatches = page.getByTestId("iplan-seat-mismatches");
  await expect(mismatches).toContainText("Seat gap guest: אצלנו 1 · ב-iPlan 4");
  await expect(mismatches).not.toContainText("Seat match guest");

  await mismatches.getByTestId("iplan-apply-seats-btn").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Seat gap guest: 1 ← 4");
  await dialog.getByRole("button", { name: "עדכון", exact: true }).click();
  await expect(page.getByText("מספר הכיסאות עודכן לפי iPlan ב-1 רשומות")).toBeVisible();

  await expect.poll(async () => page.evaluate(async (id) => {
    const store = await import("/src/lib/firebaseStore.js");
    const data = await store.cloudFetchAll(id, { scopes: ["guests"] });
    const guest = data.guests.find((g) => g.id === 911);
    return `${guest.seats}|${guest.rsvp}|${guest.attendingCount}|${guest.mention}`;
  }, weddingId), { timeout: 20_000 }).toBe("4|confirmed|1|Keep");
  await page.getByTestId("activity-bell-btn").click();
  await expect(page.getByTestId("iplan-count-check")).toContainText("מספר הרשומות ומספר המוזמנים זהים");
});

test("the bell compares iPlan and wedding record counts and names the records that differ", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "chromium-mobile", "The RSVP notification bell is intentionally desktop-only.");
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-count-check");
  await navigateTo(page, "guests");
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        { id: 906, name: "Both sides guest", phone: "050-777-9006", seats: 1, rsvp: "pending", attendingCount: null, gift: 0 },
        { id: 907, name: "Only ours guest", phone: "050-777-9007", seats: 1, rsvp: "pending", attendingCount: null, gift: 0 },
        { id: 908, name: "Also only ours", phone: "050-777-9008", seats: 1, rsvp: "pending", attendingCount: null, gift: 0 },
      ],
    });
  });
  await expect(page.getByText("3 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  const row = (name, phone) => ({ name, phone, invited: 1, rsvp: "pending", attendingCount: 0, hasResponse: false });
  await page.evaluate((rows) => window.postMessage({ type: "WEDDING_PLANNER_IPLAN_ROWS", rows, syncedAt: new Date().toISOString() }, "*"), [
    row("Both sides guest", "0507779006"),
    row("Only iPlan guest", "0507779099"),
  ]);

  const bell = page.getByTestId("activity-bell-btn");
  await expect(page.getByTestId("activity-bell-badge")).toHaveText("1");
  await bell.click();
  const check = page.getByTestId("iplan-count-check");
  await expect(check).toContainText("ב-iPlan 2 רשומות · אצלנו 3 · הפרש 1");
  const diff = page.getByTestId("iplan-count-diff");
  await expect(diff).toContainText("רק ב-iPlan (1)");
  await expect(diff).toContainText("Only iPlan guest");
  await expect(diff).toContainText("רק אצלנו (2)");
  await expect(diff).toContainText("Only ours guest");
  await expect(diff).toContainText("Also only ours");
  await expect(diff).not.toContainText("Both sides guest");

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("activity-bell-badge")).toHaveCount(0);
  await bell.click();
  await expect(page.getByTestId("iplan-count-diff")).toHaveCount(0);
  await page.getByTestId("iplan-count-check-toggle").click();
  await expect(page.getByTestId("iplan-count-diff")).toContainText("Only iPlan guest");
});

test("Mobile viewport (375x812) layout of IplanSyncModal has concise text and zero overlapping elements", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 375, height: 812 });
  await signUpIplanOwner(page, "iplan-mobile-ui");
  await navigateTo(page, "guests");

  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        {
          id: 201,
          name: "אביגיל לוי",
          phone: "050-999-1111",
          category: "משפחה",
          seats: 2,
          mention: "",
          rsvp: "pending",
          attendingCount: null,
          gift: 0,
        },
        {
          id: 202,
          name: "נריה ושילת בחור",
          phone: "",
          category: "חברים",
          seats: 2,
          mention: "",
          rsvp: "pending",
          attendingCount: null,
          gift: 0,
        },
      ],
    });
  });

  await expect(page.getByText("2 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  // סימולציה של נתונים שהגיעו מתוסף ה-Chrome של iPlan
  await page.evaluate(() => {
    window.postMessage(
      {
        type: "WEDDING_PLANNER_IPLAN_ROWS",
        syncedAt: "2026-10-20T21:11:00.000Z",
        rows: [
          { name: "אביגיל לוי", phone: "0509991111", invited: "2", confirmed: "2", undecided: "" },
          { name: "נריה ושילת בחור", phone: "0541234567", invited: "2", confirmed: "2", undecided: "" },
        ],
      },
      "*"
    );
  });

  const modal = await openIplanModalFromBell(page);
  await expect(modal).toBeVisible();

  // וידוא שההסבר קוצר לשורה אחת תמציתית והכיתוב הארוך הישן הוסר
  await expect(modal).toContainText("מעדכן את סטטוס ההגעה ומספר המגיעים בלבד — שאר פרטי המוזמן לא ישתנו.");
  await expect(modal).not.toContainText("הגנה מלאה על הנתונים שלכם");

  // בדיקת Bounding Boxes במובייל — וידוא שאין שום דריסה או חפיפה בין טקסט המקור לבין שני הכפתורים
  const sourceTitle = modal.getByText(/מתוסף.*iPlan/);
  const uploadBtn = modal.getByRole("button", { name: "טעינת אקסל מ-iPlan" });
  const refreshBtn = modal.getByRole("button", { name: "רענון מהתוסף" });

  await expect(sourceTitle).toBeVisible();
  await expect(uploadBtn).toBeVisible();
  await expect(refreshBtn).toBeVisible();

  const sourceBox = await sourceTitle.boundingBox();
  const uploadBox = await uploadBtn.boundingBox();
  const refreshBox = await refreshBtn.boundingBox();

  expect(sourceBox).not.toBeNull();
  expect(uploadBox).not.toBeNull();
  expect(refreshBox).not.toBeNull();

  // במובייל (375px), שורת הכותרת של מקור הנתונים חייבת להיות מעל הכפתורים (ללא חפיפה אנכית)
  expect(sourceBox.y + sourceBox.height).toBeLessThanOrEqual(uploadBox.y + 2);
  expect(sourceBox.y + sourceBox.height).toBeLessThanOrEqual(refreshBox.y + 2);

  // שני הכפתורים מופיעים זה לצד זה בשורה תחתונה נקייה ללא חפיפה אופקית ביניהם
  const horizontalOverlap =
    Math.min(uploadBox.x + uploadBox.width, refreshBox.x + refreshBox.width) -
    Math.max(uploadBox.x, refreshBox.x);
  expect(horizontalOverlap).toBeLessThanOrEqual(0);

  // וידוא שאין גלילה אופקית חורגת במודאל בנייד
  const hasHorizontalOverflow = await modal.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(hasHorizontalOverflow).toBe(false);
});

test("ActivityBell collapses large update batches by default, expands on click, and supports single dismiss & Clear All", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-bell-ux");
  await navigateTo(page, "guests");

  // זריעת 12 מוזמנים כדי לבדוק סבב עדכון מרובה רשומות בהתראה
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const guests = Array.from({ length: 12 }, (_, idx) => ({
      id: 300 + idx,
      name: `מוזמן בדיקה ${idx + 1}`,
      phone: `050-777-00${String(idx + 1).padStart(2, "0")}`,
      category: "חברים",
      seats: 2,
      mention: "",
      rsvp: "pending",
      attendingCount: null,
      gift: 0,
    }));
    await store.cloudSeed(wedding.id, { guests });
  });

  await expect(page.getByText("12 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  // סימולציה של סנכרון 12 רשומות שאישרו הגעה
  await page.evaluate(() => {
    const rows = Array.from({ length: 12 }, (_, idx) => ({
      name: `מוזמן בדיקה ${idx + 1}`,
      phone: `05077700${String(idx + 1).padStart(2, "0")}`,
      invited: "2",
      confirmed: "2",
      undecided: "",
    }));
    window.postMessage(
      {
        type: "WEDDING_PLANNER_IPLAN_ROWS",
        syncedAt: new Date().toISOString(),
        rows,
      },
      "*"
    );
  });

  const modal = await openIplanModalFromBell(page);
  await expect(modal.getByTestId("iplan-approve-btn")).toContainText("כן, עדכן אישורי הגעה (12)");
  await modal.getByTestId("iplan-approve-btn").click();
  await expect(modal).toHaveCount(0);

  // פתיחת פעמון ההתראות
  const bellBtn = page.getByTestId("activity-bell-btn");
  await bellBtn.click();

  const popover = page.getByTestId("activity-bell-popover");
  await expect(popover).toBeVisible();
  await expect(popover).toContainText("עודכנו 12 רשומות");

  // וידוא שחלונית ההתראות נמצאת במלואה בתוך המסך (גם במובייל וגם בדסקטופ)
  const popBox = await popover.boundingBox();
  const vp = page.viewportSize();
  expect(popBox).not.toBeNull();
  expect(popBox.x).toBeGreaterThanOrEqual(0);
  expect(popBox.x + popBox.width).toBeLessThanOrEqual((vp?.width || 1365) + 1);

  // כברירת מחדל הרשימה מקופלת ומציגה רק תקציר ("מוזמן בדיקה 1, מוזמן בדיקה 2 ועוד 10…")
  await expect(popover).toContainText("ועוד 10…");
  await expect(popover).toContainText("הצג פירוט (12)");
  await expect(popover.getByText("מוזמן בדיקה 12")).toHaveCount(0);

  // לחיצה על "הצג פירוט (12)" פותחת את הרשימה הנגללת
  await popover.getByTestId("activity-batch-toggle").first().click();
  await expect(popover).toContainText("הסתר פירוט");
  await expect(popover.getByText("מוזמן בדיקה 12")).toBeVisible();

  // לחיצה חוזרת מקפלת את הרשימה
  await popover.getByTestId("activity-batch-toggle").first().click();
  await expect(popover.getByText("מוזמן בדיקה 12")).toHaveCount(0);

  // לחיצה על "נקה הכל" מסתירה את כל ההתראות ומציגה מצב ריק נקי
  await popover.getByTestId("activity-clear-all-btn").click();
  await expect(popover).toContainText("אין התראות חדשות על עדכוני אישורי הגעה.");
});

test("fresh iPlan answers are applied automatically with a notice; manual and old data wait for review", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await signUpIplanOwner(page, "iplan-auto-apply");
  await page.evaluate(() => localStorage.removeItem("wp:v1:iplan-auto-apply"));
  await navigateTo(page, "guests");
  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [
        { id: 1201, name: "אוטומטי מגיע", phone: "050-120-1201", seats: 2, rsvp: "pending", attendingCount: null, mention: "לא לגעת" },
        { id: 1202, name: "סירב ידנית", phone: "050-120-1202", seats: 1, rsvp: "declined", attendingCount: 0 },
        { id: 1203, name: "אוטומטי מתלבט", phone: "050-120-1203", seats: 1, rsvp: "pending", attendingCount: null },
      ],
    });
  });
  await expect(page.getByText("3 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  await page.evaluate(() => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    syncedAt: new Date().toISOString(),
    rows: [
      { name: "אוטומטי מגיע", phone: "0501201201", invited: 2, rsvp: "confirmed", attendingCount: 2, hasResponse: true },
      { name: "סירב ידנית", phone: "0501201202", invited: 1, rsvp: "confirmed", attendingCount: 1, hasResponse: true },
      { name: "אוטומטי מתלבט", phone: "0501201203", invited: 1, rsvp: "maybe", attendingCount: 0, hasResponse: true, rawStatus: "considering" },
    ],
  }, "*"));

  await expect(page.getByText(/עודכנו אוטומטית מ-iPlan 2 אישורי הגעה/)).toBeVisible({ timeout: 20_000 });
  const cloudGuests = () => page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    return Object.fromEntries(data.guests.map((g) => [g.id, { rsvp: g.rsvp, attendingCount: g.attendingCount, mention: g.mention }]));
  });
  await expect.poll(cloudGuests, { timeout: 30_000 }).toMatchObject({
    1201: { rsvp: "confirmed", attendingCount: 2, mention: "לא לגעת" },
    1202: { rsvp: "declined" },
    1203: { rsvp: "maybe" },
  });

  // iPlan data older than three days is never applied on its own.
  await page.evaluate(() => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    syncedAt: new Date(Date.now() - 4 * 24 * 3_600_000).toISOString(),
    rows: [{ name: "אוטומטי מתלבט", phone: "0501201203", invited: 1, rsvp: "declined", attendingCount: 0, hasResponse: true }],
  }, "*"));
  await page.waitForTimeout(4000);
  expect((await cloudGuests())[1203].rsvp).toBe("maybe");

  if (testInfo.project.name === "chromium-mobile") return;
  const bell = page.getByTestId("activity-bell-btn");
  await expect(page.getByTestId("activity-bell-badge")).toBeVisible();
  await bell.click();
  const popover = page.getByTestId("activity-bell-popover");
  await expect(popover).toContainText("עודכנו אוטומטית 2 רשומות");
  await expect(page.getByTestId("iplan-freshness")).toContainText("הנתונים מ-iPlan נקראו לאחרונה");
  await page.getByTestId("activity-open-iplan-btn").click();
  const modal = page.getByTestId("iplan-sync-modal");
  await expect(modal.getByTestId("iplan-update-row-1202")).toBeVisible();
  await expect(modal.getByTestId("iplan-auto-apply-toggle")).toBeChecked();
});

test("iPlan RSVP approval supports attendingCount greater than seats (e.g. 2 seats -> 4 confirmed) end-to-end", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "chromium-mobile", "The iPlan review is opened from the desktop-only bell.");
  test.setTimeout(120_000);
  await signUpIplanOwner(page, "iplan-over-seats");
  await navigateTo(page, "guests");

  await page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    await store.cloudSeed(wedding.id, {
      guests: [{
        id: 970,
        name: "משפחת מור",
        phone: "050-970-1234",
        category: "חברים",
        seats: 2,
        mention: "הזמנה מקורית לזוג",
        rsvp: "pending",
        attendingCount: null,
        gift: 500,
      }],
    });
  });

  await expect(page.getByText("1 רשומות ברשימה")).toBeVisible({ timeout: 30_000 });

  await page.evaluate(() => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    syncedAt: new Date().toISOString(),
    rows: [{
      name: "משפחת מור",
      phone: "0509701234",
      invited: 2,
      rsvp: "confirmed",
      attendingCount: 4,
      hasResponse: true,
      rawStatus: "confirmed",
    }],
  }, "*"));

  const modal = await openIplanModalFromBell(page);
  const row = modal.getByTestId("iplan-update-row-970");
  await expect(row).toBeVisible();
  await expect(row).toContainText("אישרו הגעה (4)");
  await expect(row.getByTestId("iplan-extra-guests-note")).toContainText("+2 מעל הכיסאות ברשומה");

  await modal.getByTestId("iplan-approve-btn").click();
  await expect(modal).toHaveCount(0);

  // Verify Firestore persisted attendingCount = 4 without changing seats (2) or any other field
  await expect.poll(async () => page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    const g = data.guests.find((guest) => guest.id === 970);
    return { rsvp: g?.rsvp, attendingCount: g?.attendingCount, seats: g?.seats, mention: g?.mention, gift: g?.gift };
  }), { timeout: 30_000 }).toEqual({
    rsvp: "confirmed",
    attendingCount: 4,
    seats: 2,
    mention: "הזמנה מקורית לזוג",
    gift: 500,
  });

  // Verify UI input displays 4 (not clamped to 2) and RSVP summary counts 4 confirmed and 0 declined
  const attendingInput = page.locator('table tbody input[aria-label="כמה אישרו הגעה מתוך 2"]');
  await expect(attendingInput).toHaveValue("4");
  const rsvpCard = page.locator('[data-tour="guests-rsvp"]');
  await expect(rsvpCard.getByRole("button", { name: /אישרו הגעה/ })).toContainText("4");
  await expect(rsvpCard.getByRole("button", { name: /לא מגיעים/ })).toContainText("0");

  // Verify Seating ("סידור הושבה") shows 4 places (not 2) in both the picker and the table card
  await navigateTo(page, "seating");
  await page.getByRole("tab", { name: "כרטיסים" }).click();
  await page.getByRole("textbox", { name: "שם השולחן החדש" }).fill("שולחן בדיקת iPlan");
  await page.locator('[data-tour="seating-add-table"]').getByRole("button").click();
  const seatingCard = page.locator('[data-tour="seating-table-cards"] > div').filter({ hasText: "שולחן בדיקת iPlan" });
  await seatingCard.getByRole("button", { name: "שבץ מוזמן" }).click();
  const picker = page.getByRole("dialog", { name: /שולחן בדיקת iPlan/ });
  const catSelect = picker.getByRole("combobox", { name: "סינון לפי קטגוריה" });
  await expect(catSelect.locator('option[value="all"]')).toHaveText("כל הקטגוריות (4 מק׳)");
  await expect(catSelect.locator('option[value="חברים"]')).toHaveText("חברים (4 מק׳)");
  const guestOption = picker.getByRole("button").filter({ hasText: "משפחת מור" });
  await expect(guestOption).toBeVisible();
  await expect(guestOption).toContainText("4 מק'");
  await expect(guestOption).not.toContainText("2 מק'");
  await guestOption.click();
  // Immediately after assigning, the category seat counts drop to 0
  await expect(catSelect.locator('option[value="all"]')).toHaveText("כל הקטגוריות (0 מק׳)");
  await expect(catSelect.locator('option[value="חברים"]')).toHaveText("חברים (0 מק׳)");
  await picker.getByRole("button", { name: "סגירת חלון השיבוץ" }).click();
  await expect(seatingCard).toContainText("משפחת מור");
  await expect(seatingCard).toContainText("(4)");
  await expect(seatingCard).toContainText("תפוסה: 4/12");
  await expect(seatingCard).toContainText("8 מקומות פנויים");

  await navigateTo(page, "guests");

  // Re-opening the iPlan modal with the same snapshot shows 0 pending updates (no re-sync loop)
  const modalAfter = await openIplanModalFromBell(page);
  await expect(modalAfter).toContainText("לא נמצאו הבדלים בסריקה הנוכחית");
  await expect(modalAfter.getByTestId("iplan-approve-btn")).toBeDisabled();
  await modalAfter.getByRole("button", { name: "סגירה" }).click();

  // Subsequent iPlan update from 4 -> 3 also passes server concurrency check and persists 3
  await page.evaluate(() => window.postMessage({
    type: "WEDDING_PLANNER_IPLAN_ROWS",
    syncedAt: new Date(Date.now() + 5000).toISOString(),
    rows: [{
      name: "משפחת מור",
      phone: "0509701234",
      invited: 2,
      rsvp: "confirmed",
      attendingCount: 3,
      hasResponse: true,
      rawStatus: "confirmed",
    }],
  }, "*"));

  const modalUpdate = await openIplanModalFromBell(page);
  const rowUpdate = modalUpdate.getByTestId("iplan-update-row-970");
  await expect(rowUpdate).toContainText("אישרו הגעה (4)");
  await expect(rowUpdate).toContainText("אישרו הגעה (3)");
  await modalUpdate.getByTestId("iplan-approve-btn").click();
  await expect(modalUpdate).toHaveCount(0);

  await expect.poll(async () => page.evaluate(async () => {
    const store = await import("/src/lib/firebaseStore.js");
    const [wedding] = await store.listWeddings();
    const data = await store.cloudFetchAll(wedding.id, { scopes: ["guests"] });
    const g = data.guests.find((guest) => guest.id === 970);
    return { rsvp: g?.rsvp, attendingCount: g?.attendingCount, seats: g?.seats };
  }), { timeout: 30_000 }).toEqual({
    rsvp: "confirmed",
    attendingCount: 3,
    seats: 2,
  });
  await expect(attendingInput).toHaveValue("3");
});
