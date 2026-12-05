# 2026-12-04 — Preview: custom guest fields and summary cards

The preview is open in the browser, with mobile and desktop buttons at the top. Your real code is unchanged; I built this in the separate preview copy.

The example adds "טבעוני" (yes/no), "מספר ילדים" (number) and "צריך הסעה" (yes/no), and hides "לשקול".

**1. A new "ניהול שדות" window** (button next to "ניהול קטגוריות")
- **Adding a field:** type a name and choose a type, yes/no or number.
- **Built-in fields:** "גלאט", "שותים", "כנראה יבוא" and "לשקול" are marked "הצעה מובנית". Each has a "מוצג / מוסתר" button.
- **Your own fields:** rename by clicking the name, or delete with a confirmation. The guests' values aren't deleted, and the field can be brought back from "שדות שנמחקו".
- **Usage count:** next to each field you see how many records are marked with it.
- **Shared:** the fields are saved on the wedding, so your partner and shared members see the same ones.

**2. Summary cards**
- **Up to 8 cards** (instead of 5). Default: total records, total seats (people) and total gifts.
- **Each of your fields becomes a card option:**
  - a yes/no field counts people, with the number of records on a second line
  - a number field shows a total
- **Hidden fields:** a hidden field (like "לשקול") also disappears from the cards.
- **Quick link:** "הוסיפו שדה משלכם" sits at the bottom of the card picker.

**3. Everywhere else your fields appear**
- **Desktop table:** a column for each field. You can hide it in "עמודות" and sort by it.
- **Add form and mobile card:** a checkbox for yes/no, a number box for numbers.
- **Filters:** a button in the "סינונים" panel. For a number field it shows records above 0.
- **Files:**
  - CSV export
  - the import template
  - import, by the exact column name
  - Excel export
  - backup and restore
- **A hidden built-in field** is hidden everywhere: form, table, filters, cards and Excel. The alcohol calculator keeps working with "שותים" even if it's hidden.

**Checks done in the preview copy:**
- the build passes
- lint shows the same 21 old errors, with no new ones
- all 8 unit test suites pass (Excel, import, backup, iPlan and more)
- the screenshots ran on desktop and mobile against the local emulators

**Before release, after your approval:**
1. **Apply:** copy the change into your code.
2. **New end-to-end test, on desktop and mobile:**
   - create, rename, hide, delete and restore a field
   - fill in a value and filter by it
   - choose cards
   - CSV export and import with your own column
   - save to the cloud and reload
   - a partner sees the same fields
3. **Unit tests:** extend them for your own fields in Excel, import and backup.
4. **Full test suite:** run it, plus a QA agent review and screenshots of every screen.
5. **Review environment:** restart the full local environment for you to check.

Do you approve?
