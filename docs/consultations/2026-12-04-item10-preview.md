# 2026-12-04 — Section #10 preview (checklist)

The preview for **section #10** is open in the browser, with mobile and desktop buttons at the top. Your real code is unchanged; I built this in the separate preview copy.

**Desktop – due date no longer cut off**
- **Fix:** I widened the due-date column, so the full date shows, for example "01/04/2027" instead of "04/2027".
- **Unchanged:** the rest of the row works exactly as before: category, assignee, notes, rename and delete.

**Mobile – compact task cards**
- **Closed card (the default):**
  - checkbox, task name and the "באיחור" badge
  - one line of small tags: assignee, due date (pink when overdue) and "הערה" if there's a note
  - about 5 tasks fit on the screen instead of 2
- **Opening a card:** tapping the arrow opens all the fields: category, assignee, due date, notes, rename and delete. Tapping it again closes the card.
- **Ticking a task done:** works straight from the closed card, without opening it.
- **Tablets:** below desktop width the cards stay compact as well.

**After approval**
- **Apply:** I'll put it into the real code.
- **Test updates:** some checklist tests change a task's fields on mobile, so they'll need to open the card first. I'll add a small helper for that.
- **Test run:** checklist, deadlines, sharing and mobile UI, on desktop and mobile.

Do you approve?
