# Status update: QA fixes for custom fields
Date: 2026-12-04

I've applied all the QA fixes for the custom fields and the checks pass so far. Nothing is committed, pushed or deployed.

**What changed:**
- **Clearing a value:** when you clear a field's value, the cloud copy now really clears it instead of bringing it back.
- **Saving the field list:** saves of the field list now happen in order, so an older list can no longer overwrite a newer one. This caused the "מספר ילדים" field to vanish after a reload in the last full test run.
- **Data upgrades:** custom fields are now kept when moving data from the old local storage to the cloud. If you set up fields before the cloud copy existed, they're uploaded.
- **Deleted fields:** a long list of deleted fields can no longer push out fields you're still using.
- **Excel / CSV:** field names containing commas or quotes are kept intact on export. On import, a column with your field's exact name now goes to that field, even if it looks like a built-in column.
- **Summary cards:**
  - Cards for hidden fields no longer use up the 8-card limit.
  - If every chosen card is hidden, the default cards come back.
- **Fields screen:**
  - Long field names now wrap instead of overflowing.
  - Screen readers now read the show/hide button as "השדה X: מוצג/מוסתר", and the restore button names the field.
  - The "ניהול שדות" button is disabled while data is loading.

**Results so far:**
- The app builds.
- `src/App.jsx` has the same 21 lint errors as the committed version (none new) and still uses Windows line endings.
- All 9 unit-test suites pass; the custom-fields suite has 3 new checks (28/28).
- I added an E2E test that clears one value, reloads and confirms it stays cleared in the cloud, and updated the existing test to the new button names.

**Still running / still to do:**
- The browser tests on desktop and mobile for custom fields, summary cards and the other planner updates. Results are pending.
- After those: a broader E2E run and a visual check of the fields screens on desktop and mobile.
- Restarting the local site (on `http://localhost:5177`) and the full-feature review site so you can try it.

One limitation remains: if you and your partner edit the field list at the same moment, the last save wins.
