# 2026-12-04 — All sections complete, final review done, local environment ready

All 19 sections are done, and the final review passed. The local environment is running for you to review. Nothing is committed or pushed, and production hasn't been touched.

## How to review it
- **On this computer:** http://localhost:5177/ (already open in the browser).
- **On a phone on the same Wi-Fi:** http://192.168.7.7:5177/
- **Sample data:** this is local-only mode, with the Firebase keys switched off on purpose (`.env.preview`). Nothing you do there reaches production.
- **What it can't show:**
  - **Logging in:** the sign-in screen tabs. To see them, open a private window and choose "יציאה מהחשבון" from the actions menu.
  - **Cloud features:** sharing and the countdown background photo.

  These were all tested automatically against the Firebase emulators.

## What changed in this final round
- **#14 Alcohol calculator:** each drink row has a calm tag, "נכלל ביעד ✓" or "מחוץ ליעד", instead of a gold button. When the list is empty, the quick-add buttons sit inside the welcome card.
- **#15 Seating:**
  - **Summary tiles:** confirmed seats, seated, waiting to be seated, and free seats.
  - **Moving a guest:** a ⇄ button moves a guest to another table in one step. It shows free seats per table, and full tables can't be chosen.
- **#16 Vendors:** each vendor tab shows how many open tasks it has. The vendor name shows an edit pencil. "מחיקת ספק זה" is at the bottom of the card, and the confirmation dialog is still there.
- **#17 Budget:** pencils on the system titles only appear on hover. The pencils on item names stay visible. The two large up/down buttons on each row are now small compact arrows.
- **#19 Settings:** "מחיקת החתונה" is closed by default under "אזור מסוכן", and doesn't hide behind the save button.

## The review
1. **Mapping every system function:**
   - **Screens:** sign-in and sign-up, dashboard, checklist, guests (iPlan, Excel, sorting, filters), alcohol, seating, vendors (files, tasks), budget.
   - **Settings and sharing:** settings, sharing and permissions, admin.
   - **Data and backups:** backup and restore.
   - **Account:** passkeys, guided tours.
2. **Unit tests:** all 8 suites pass (Excel, alcohol, duplicates, tours, backup, import, iPlan, realtime merge).
3. **Full test run, desktop and mobile:**
   - **First run:** 141 passed and 4 failed. The 4 failures came from one real problem: each table's move menu also listed the other tables' names inside the card. Fixed.
   - **Re-run of the affected files plus the visual check:** **88 passed, 0 failed**. The usual skips, which run only on desktop or only on mobile, aren't counted here.
4. **QA agent:** it went through the code and returned 11 findings. I checked each one against the code and fixed 5:
   - in the last week, the countdown didn't fit a 320px screen
   - the checklist date column needed extra margin
   - the accessible name of the actions button didn't match its visible label
   - pop-up messages weren't announced to screen readers
   - a sort chosen in the desktop table wasn't shown in the mobile sort menu
5. **Visual check:** the script photographed every screen and the key dialogs on desktop and mobile:
   - sign-in, dashboard and the 6 screens
   - the actions menu, settings and the danger zone
   - the mobile menu

   It confirmed that no screen scrolls sideways. I also went through the images myself, found one layout problem (the ⇄ button sat in the middle of a seated guest's row) and fixed it. The screenshots are in `tmp/visual-audit/`.
6. **Code health:** the build passes, lint shows the same 21 old errors with no new ones, and line endings are preserved.

## Known limitations (not new problems from this round)
- **Moving a guest:** the two tables are saved separately, as with any change across tables. In a rare save failure, the guest could end up unassigned.
- **Button sizes:** because of the app-wide 15px base font, a 44px button is actually about 41px.
- **Actions menu:** arrow keys don't move between items inside it.
- **Sign-up tour:** for invited guests it includes a step for the wedding date field, which they don't see.
- **Confirmed with 0 people coming:** the guest card shows 0, but seating still counts the invited seats. This is existing seating behaviour that I haven't changed.
- **The mobile UI test:** it accepts 40px buttons, so it can't enforce the 44px minimum.

## What's next
Once you've reviewed it, tell me if you'd like changes. When you approve a release:
1. I'll commit and push to `origin/main`, without the temporary files.
2. I'll check that Render serves the new version.

No Firebase deploy is needed, because there are no changes to functions or rules.
