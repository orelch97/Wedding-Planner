# Ready for your review: custom guest fields and QA fixes
Date: 2026-12-04

Everything is done and checked, and a full-feature local copy is running for you to try. Nothing has been committed, pushed or deployed.

**Test results:**
- The browser tests that use toasts the most (safety, custom fields, checklist, mobile) passed: 66 passed, 0 failed, 4 skipped.
- The last full browser run had 145 passed and 2 failed. Both passed every time when rerun on their own (12/12).
- The custom-fields test passed 8/8 with two copies running at once.
- All 9 unit-test suites pass, and the app builds.
- `src/App.jsx` has the same 21 lint errors as the committed version (none new).

**Local review copy (all features, including sharing, wedding switching, settings and passkeys):**
- Address: http://127.0.0.1:5178
- Sign in with: `review@demo.test` / `Review-Demo-2026!`
- It only works on this computer, and its data is temporary demo data.

To try the custom fields, go to "מוזמנים" and open "ניהול שדות".

**Still open:**
- **Test setup:** when the computer is very busy, the tests sometimes can't write their starting data right after creating an account. This also hits older tests and isn't related to my changes.
- **One unexplained failure:** the custom-fields test failed once in a full run (the cloud copy didn't match within 30 seconds). It hasn't come back in later runs, and I couldn't see the cause because the next run overwrote its screenshots.
- **Partner edits:** if you and your partner edit the field list at the same moment, the last save wins.

When you approve, I'll commit, push to `main` and check that Render is serving the new version. Firebase doesn't need a deploy, because the functions and rules haven't changed.
