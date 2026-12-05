# 2026-12-04 — Check for "missing features" and a proposal for custom fields

## Short answer: nothing was deleted
Every action in your production screenshots still exists in the code. You didn't see them because the review environment I gave you (`localhost:5177`) runs in **local-only mode, without a user account**. In that mode the app has no cloud wedding, so it hides by design everything that depends on an account:
- the wedding switcher ("בבעלותי", "חתונה חדשה")
- "שיתוף וחברים"
- "צירוף בן/בת הזוג"
- Passkey
- wedding deletion

## How I checked
1. **What's live:** production runs exactly the code of the last commit (`1018b87`), so I compared every component against your current code.
2. **Feature by feature:** I checked about 45 key functions and actions. They're all there, in the same number. The only exception is a separate "יציאה" button, which you approved merging into the "גיבוי ופעולות" menu.
3. **Components:**
   - **Unchanged:** the wedding switcher, the sharing window and the Passkey section are **exactly identical**, line for line.
   - **Changed only as you approved:**
     - **Wedding settings:** the danger zone is now collapsed.
     - **Side menu:** the date card is now a compact row.
     - **Share/install:** now a single row.
4. **A real check:** I ran the app against local emulators with a demo account and photographed it on desktop and mobile. Everything shows up:
   - the wedding switcher, including "חתונה לבדיקה" and "חתונה חדשה"
   - sharing with members
   - wedding settings with "צירוף בן/בת הזוג" and the danger zone
   - "התאמת כרטיסי הסיכום"

   The Passkey section only appears on a device with Face ID, a fingerprint reader or Windows Hello. This rule hasn't changed.

## A new local environment, with every feature
- **Address:** http://127.0.0.1:5178/ (already open in the browser)
- **Email:** `review@demo.test`
- **Password:** `Review-Demo-2026!`

It's connected to **local emulators only**, a fake project that isn't production, so you can try everything freely, including sharing, adding a partner, a new wedding and deletion. The demo wedding includes 16 guests, 3 tables, 3 vendors, a budget and a checklist, plus a second wedding and a partner.

**Phone view:** this environment only runs on the computer itself, so it can't be opened from a phone. To see phone layout, press F12 and turn on device mode (Ctrl+Shift+M).

## Proposal: custom guest fields and summary cards (based on your answers)
**1. Custom fields per wedding** (in a "ניהול שדות" window next to "ניהול קטגוריות")
- **Creating a field:** the couple creates their own fields of two types:
  - **yes/no:** for example "טבעוני" or "צריך הסעה"
  - **number:** for example "מספר ילדים"
- **Built-in fields:** "גלאט", "כנראה יבוא", "לשקול" and "שותים" become **default suggestions**. Each one can be hidden completely, from the form, filters, table, cards and Excel.
- **Shared between you:** the fields are saved on the wedding, so the partner and shared members see the same fields.
- **Where each field appears:**
  - the add-guest form
  - the mobile card
  - a column in the table, which can be shown or hidden in "עמודות"
  - a filter in the "סינונים" panel
  - Excel export and import, as its own column
  - JSON backup and restore
- **Deleting a field:** you'll be asked to confirm. The values aren't lost, and the field can be shown again.

**2. Summary cards**
- **Default:** number of people, number of records and total gifts.
- **Up to 8 cards**, two rows on desktop. You can add, remove or swap any card.
- **Card options:**
  - **built-in:** people, records, gifts, confirmed but not seated
  - **per custom field:** a yes/no field shows the number of people, with the number of records on a second line; a number field shows a total

**3. Testing before release**
- unit tests for the data, Excel and backup
- a new test of the whole flow on desktop and mobile: create a field, fill it in, filter, cards, Excel, and a partner sees the field
- the full test suite, plus a QA agent review and screenshots of every screen

**What doesn't change:** the alcohol calculator still uses the "שותים" field even if it's hidden from the guest list. No server-side rules change.

The full process is the same as before: a before/after preview first, and the code is written only after your approval.

Shall I start building the preview?
