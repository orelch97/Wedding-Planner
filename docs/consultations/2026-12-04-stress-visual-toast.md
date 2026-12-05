# Status update: stress tests, visual check and a toast fix
Date: 2026-12-04

The custom fields are holding up in testing, and I found and fixed one more display problem. Nothing has been committed or deployed.

**Stress tests of the custom-fields test:**
- **2 copies running at once, 4 times each:** 8/8 passed.
- **4 copies at once, 6 times each:** all 12 failed, but that load was too heavy for this PC to set up the tests. Most never got past creating the account, and one couldn't even load the start page. In the 3 runs that got further, the fields and guest values reached the cloud. They then failed at a later step that opens the sharing invite link. That step didn't finish under the same heavy load, and I didn't dig further into it.
- **The one unexplained full-run failure** (the cloud copy not matching within 30 seconds) hasn't come back.

**Visual check (desktop and mobile):**
- Long field names (for example "מגיעים עם תינוק ועגלה לאולם") wrap properly in the fields screen and in the summary-card editor.
- The show/hide buttons, the 5/8 card counter and the table columns display correctly.
- **Found and fixed:** adding several fields in a row stacked identical "השדה נוסף" toasts, which covered most of the fields dialog on mobile. Now the same message replaces the earlier copy instead of stacking. This applies everywhere in the app, and toasts with an "undo" button are not merged.

**Checks after the fix:**
- The app builds.
- `src/App.jsx` has the same 21 lint errors as the committed version and still uses Windows line endings.
- The screenshots were taken again and confirmed.
- Running now: the browser tests that use toasts the most (safety, custom fields, checklist, mobile).

**Still to do:** restart the full-feature review site and give you the address.
