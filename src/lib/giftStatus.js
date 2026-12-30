/* Gift status per guest: who gave a gift (and how much) and who didn't.
 * Nothing here is stored. "given" is shown always; "missing" only from the wedding day on, so the guest list
 * isn't flooded with "didn't give" while the wedding is still being planned. */

/** A Date, or a 'YYYY-MM-DD' string read as a local calendar day. */
function toDay(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** True from the start of the wedding day; without a date, never. */
export function giftTrackingStarted(weddingDate, now = new Date()) {
  const day = toDay(weddingDate);
  return !!day && now.getTime() >= day.getTime();
}

export const hasGivenGift = (guest) => (Number(guest?.gift) || 0) > 0;

/** Only guests who confirmed with at least one person coming are expected to give. */
export function expectsGift(guest) {
  if (guest?.rsvp !== "confirmed") return false;
  const attending = guest.attendingCount == null ? Number(guest.seats) || 1 : Number(guest.attendingCount) || 0;
  return attending > 0;
}

/** "given" | "missing" | null. A gift always counts, whatever the guest answered about coming. */
export function guestGiftStatus(guest, trackingActive) {
  if (hasGivenGift(guest)) return "given";
  if (trackingActive && expectsGift(guest)) return "missing";
  return null;
}

export function giftTotals(guests = []) {
  let given = 0;
  let givenNotConfirmed = 0;
  let expected = 0;
  let expectedGiven = 0;
  for (const guest of guests) {
    const gave = hasGivenGift(guest);
    if (gave) given++;
    if (gave && guest.rsvp !== "confirmed") givenNotConfirmed++;
    if (expectsGift(guest)) {
      expected++;
      if (gave) expectedGiven++;
    }
  }
  return { given, givenNotConfirmed, expected, expectedGiven, missing: expected - expectedGiven };
}

export const GIFT_METHOD_ORDER = ["Credit Card", "Cash", "Bit", "Check", "Other"];

export const GIFT_METHOD_LABELS = {
  "Credit Card": "אשראי",
  Cash: "מזומן",
  Bit: "ביט",
  Check: "צ׳ק",
  Other: "אחר",
  "": "לא צוין",
};

function effectiveGiverPeople(guest) {
  if (guest?.rsvp === "confirmed" && guest.attendingCount != null && Number(guest.attendingCount) > 0) {
    return Math.round(Number(guest.attendingCount));
  }
  return Math.max(1, Math.round(Number(guest?.seats) || 1));
}

/** Automatic gift breakdown by payment method and by guest category (nothing stored). */
export function summarizeGifts(guests = []) {
  let totalAmount = 0;
  let giverCount = 0;
  let totalPeople = 0;

  const methodBuckets = new Map();
  for (const key of GIFT_METHOD_ORDER) {
    methodBuckets.set(key, { key, label: GIFT_METHOD_LABELS[key], amount: 0, count: 0 });
  }
  const unspecified = { key: "", label: GIFT_METHOD_LABELS[""], amount: 0, count: 0 };

  const categoryBuckets = new Map();

  for (const g of guests || []) {
    const amount = Number(g?.gift) || 0;
    if (amount <= 0) continue;

    totalAmount += amount;
    giverCount += 1;
    totalPeople += effectiveGiverPeople(g);

    const rawMethod = String(g?.giftMethod ?? "").trim();
    const methodKey = GIFT_METHOD_ORDER.includes(rawMethod) ? rawMethod : "";
    const methodBucket = methodKey ? methodBuckets.get(methodKey) : unspecified;
    methodBucket.amount += amount;
    methodBucket.count += 1;

    const rawCategory = String(g?.category ?? "").trim();
    const categoryLabel = rawCategory || "ללא קטגוריה";
    let cat = categoryBuckets.get(categoryLabel);
    if (!cat) {
      cat = {
        category: categoryLabel,
        rawCategory,
        amount: 0,
        count: 0,
        methodMap: new Map(),
      };
      categoryBuckets.set(categoryLabel, cat);
    }
    cat.amount += amount;
    cat.count += 1;
    let cm = cat.methodMap.get(methodKey);
    if (!cm) {
      cm = { key: methodKey, label: GIFT_METHOD_LABELS[methodKey], amount: 0, count: 0 };
      cat.methodMap.set(methodKey, cm);
    }
    cm.amount += amount;
    cm.count += 1;
  }

  const pctOf = (value) => (totalAmount > 0 ? Math.round((value / totalAmount) * 100) : 0);

  const byMethod = [...methodBuckets.values()].map((m) => ({ ...m, pct: pctOf(m.amount) }));
  if (unspecified.count > 0) {
    byMethod.push({ ...unspecified, pct: pctOf(unspecified.amount) });
  }

  const byCategory = [...categoryBuckets.values()]
    .map((c) => ({
      category: c.category,
      rawCategory: c.rawCategory,
      amount: c.amount,
      count: c.count,
      avg: c.count > 0 ? Math.round(c.amount / c.count) : 0,
      pct: pctOf(c.amount),
      methods: [...c.methodMap.values()].sort((a, b) => b.amount - a.amount),
    }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category, "he"));

  return {
    totalAmount,
    giverCount,
    totalPeople,
    avgPerGiver: giverCount > 0 ? Math.round(totalAmount / giverCount) : 0,
    avgPerPerson: totalPeople > 0 ? Math.round(totalAmount / totalPeople) : 0,
    byMethod,
    byCategory,
  };
}

/** Text for exports: always describes the record, whatever the date. */
export function giftStatusLabel(guest) {
  if (hasGivenGift(guest)) return "נתנו";
  if (expectsGift(guest)) return "לא נתנו";
  return "";
}
