# 2026-12-04 — Section #10 confirmed

After the fix, the checklist, due-date and mobile UI tests pass: **20 passed, 0 failed, 2 skipped** (the usual skips), on desktop and mobile. The test that found the problem (changing a task's category on mobile) now passes. The computer stayed awake through the whole run, so these results weren't affected by sleep.

The safety tests, which include renaming and deleting a task, all passed in the previous run. The fix only changes where the checklist keeps track of open cards.

Section #10 is done:
- full due date on desktop
- compact task cards on mobile that stay open when a task moves to another category

**Done so far:** sections #1–#10 and #18. Nothing is committed or pushed.

**Next are sections #11, #12 and #13 (guests):**
- **#11:** the closed guest card on mobile shows the confirmed number of people (for example 4 instead of 2), plus a clear status tag.
- **#12:** status colors for the 4 RSVP summary cards, a more accurate subtitle, and less scrolling before the list.
- **#13:** a sort menu for phones and laptops.

Shall I prepare the before/after preview?
