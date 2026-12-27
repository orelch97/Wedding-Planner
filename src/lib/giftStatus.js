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

/** Text for exports: always describes the record, whatever the date. */
export function giftStatusLabel(guest) {
  if (hasGivenGift(guest)) return "נתנו";
  if (expectsGift(guest)) return "לא נתנו";
  return "";
}
