# 2026-12-04 — Remaining sections done, final review in progress

All the remaining sections (#14, #15, #16, #17 and #19) are now in the code, and the final review has started. Nothing is committed or pushed.

**What changed in this round** ([src/App.jsx](src/App.jsx)):
- **#14 Alcohol calculator:** the gold "מחושב באלכוהול" button on each drink row is now a calm status tag: green "נכלל ביעד ✓" or neutral "מחוץ ליעד". When the list is empty, the quick-add buttons sit inside the welcome card.
- **#15 Seating:**
  - **Summary tiles:** confirmed seats, seated, waiting to be seated, and free seats at the tables.
  - **Moving a guest:** each seated guest has an arrows button that moves them to another table in one step. The menu shows how many seats are free at each table, and full tables can't be chosen.
  - **The rule note:** quieter than before.
- **#16 Vendors:** each vendor tab shows how many open tasks it has. The vendor name shows an edit pencil. "מחיקת ספק זה" moved to the bottom of the details card, away from the name, and the confirmation dialog is still there.
- **#17 Budget:** the 11 pencils on the system titles only appear on hover. The pencils on budget item names stay visible. The two large up/down buttons on each row are now small compact arrows.
- **#19 Wedding settings:** "מחיקת החתונה" now sits closed under "אזור מסוכן – מחיקת החתונה ▾", and has room so it isn't hidden behind the save and cancel buttons.

**New tests:** seating (summary and moving a guest, including the cloud save), vendors (open-task count and the delete button position), and the danger zone in settings.

**The review so far**
1. **Mapping every system function:**
   - **Screens:** sign-in and sign-up, dashboard, checklist, guests (including iPlan and Excel), alcohol, seating, vendors, budget.
   - **Settings and sharing:** settings, sharing and permissions, admin.
   - **Data and backups:** backup and restore.
   - **Account:** passkeys, guided tours.
2. **Unit tests:** all 8 suites pass (Excel, alcohol, duplicates, tours, backup, import, iPlan, realtime merge).
3. **Full test run:** every test file on desktop and mobile is running now, with the computer kept awake.
4. **QA agent:** it went through the code and returned 11 findings. I checked each one against the code:
   - **I'll fix 5:**
     - in the last week before the wedding, 4 countdown boxes could be cut off on a 320px screen
     - the checklist date column on desktop still needs extra margin
     - the accessible name of the "גיבוי ופעולות" button doesn't match its visible label
     - pop-up messages aren't announced to screen readers
     - a sort chosen in the desktop table isn't shown in the mobile sort menu
   - **The other 6 aren't new problems from this round,** and I'll list them in the final report:
     - Moving a guest saves the two tables separately, as does any change across tables.
     - The sizing of buttons across the app: a 44px button is actually 41px.
     - Arrow-key navigation inside the menu.
     - A date step in the sign-up tour for invited guests.
     - The mobile UI test still accepts 40px buttons, so it can't enforce the 44px minimum.
     - A confirmed guest with 0 people coming shows 0 on the guest card but still takes their invited seats in seating. This is existing seating behaviour that I haven't changed.

**Still to do after the run:** the 5 fixes, re-running the affected tests, screenshots of every screen on desktop and mobile for a visual check, and then starting the local environment for you.
