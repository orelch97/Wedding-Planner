# 2026-12-04 — Custom fields applied, review in progress

The custom fields and summary cards are now in your code, exactly as in the preview you approved. Nothing is committed or pushed.

**Tests so far:**
- **New unit tests:** 25 checks, all passing. They cover field settings, saving values, the cloud round trip, Excel, import of your own columns, and backup.
- **New end-to-end test:** it passed on desktop and mobile. It covers:
  - creating, renaming, hiding, deleting and restoring fields
  - filling in values
  - filtering
  - cards
  - CSV export
  - a reload
  - a partner seeing the same fields

  I also updated the summary-cards test to the new limit of 8.
- **Full test suite:** running now on desktop and mobile.

**QA agent:** it went through the code and found 2 real issues I'm going to fix, plus some smaller ones:
1. **A cleared value could come back:** when you remove a mark from one of your fields while another field still has a value, the cloud save could merge the old value back in. The fix is to replace the whole set of values on save instead of merging.
2. **Moving local data to the cloud:** someone who used the app locally without an account and then moved to the cloud would get the values but not the field definitions, so the values would stop showing. The definitions will now be moved too.

**Smaller fixes:**
- **While loading:** "ניהול שדות" will be disabled until the data finishes loading, so a change made too early isn't lost.
- **Field limit:** a restored field won't push you past the 12 active fields allowed, and a new field won't be dropped because of a backlog of deleted fields.
- **Commas and quotes in field names:** CSV export will keep them, so re-importing the file brings back every value.
- **Your column wins:** in import, your own column takes precedence over a built-in column with a similar name.
- **Summary cards:** a hidden field won't take a slot in the 8-card limit, and if every chosen card ends up hidden, the default cards are shown instead of an empty space.
- **Accessibility:** clearer names for the show/hide and restore buttons for screen readers, and long field names wrap instead of overflowing on narrow screens.

**Known limitation, not fixed:** if you and your partner change the field list at exactly the same time, the last save wins for the whole list. Field definitions are a setting, like the alcohol calculator or categories, so this already applies to every wedding setting today. The guests' values themselves aren't lost.

When the run finishes, I'll make these fixes, re-run the tests, check desktop and mobile visually, and restart the full local environment for you.
