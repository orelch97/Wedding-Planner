# 2026-12-04 — Sections #8 + #9 test results

The test run for sections #8 + #9 finished: **89 passed, 2 failed, 4 skipped**. It took 13.1 hours because the computer slept overnight in the middle of the run, instead of the usual ~20 minutes.

**The 2 failures look like the overnight pause, not the dashboard change:**
1. **Sharing, alcohol calculator (desktop):** after a page reload, the page didn't come back within 30 seconds. The test failed while waiting for the page to load, so nothing about the dashboard was checked yet.
2. **Mobile UI check (mobile):** the "פתיחת חשבון" tab on the sign-in screen was found, but the click timed out while the page was still settling. This is the first step of signing up, before the dashboard even opens.

**Passed, including all the dashboard tests:**
- the new test that clicking the "אישרו הגעה" card opens the guest list
- the background-photo and permissions tests
- the safety tests

I'm re-running the two files with the failures (sharing + mobile UI) on their own now. Only if a test fails again will I treat it as a real problem. I'll send the results when they're in. Nothing is committed or pushed.
