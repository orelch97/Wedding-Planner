# 2026-12-04 — Full test run results and fixes

The full test run (every test file, desktop and mobile) finished: **141 passed, 4 failed, 15 skipped**. The 4 failures had one cause, and I've fixed it.

- **The cause:** the new "move to another table" menu in seating.
  - **Why the tests failed:** each table card's hidden menu listed the names of all the other tables. So looking for a table card by its name ("שולחן א") also found the other card that mentioned it.
  - **Why it matters for you:** screen readers and text search would find the same table name in several cards. It isn't only a test problem.
- **The fix:** in [src/App.jsx](src/App.jsx), the table list in the menu is built only when you open that specific menu. After a move it closes again.

**The 5 fixes from the QA agent's review are also in:**
- **Countdown:** in the last week, the 4 boxes now fit a 320px screen.
- **Checklist:** the date column on desktop is wider, with extra margin.
- **Actions button:** its accessible name now matches its label: "גיבוי ופעולות" or "חשבון", followed by "נוספות".
- **Pop-up messages:** screen readers now announce them.
- **Sort menu:** a sort chosen in the desktop table now shows in the mobile sort menu as "לפי עמודה בטבלה".

The build passes and lint shows the same 21 old errors.

**Running now:**
- **Re-run:** the dashboard and guest updates (including seating), safety, passkeys, mobile UI and guest summary tests.
- **Visual check:** a script that photographs every screen and key dialog on desktop and mobile, and fails if any screen scrolls sideways.

When it finishes, I'll go through the screenshots and start the local environment for you.
