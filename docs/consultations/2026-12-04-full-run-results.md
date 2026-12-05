# Status update: full run results and load check
Date: 2026-12-04

The full browser test run finished, but it isn't a clean pass yet. Nothing has been committed or deployed.

**Full run:** 145 passed, 2 failed and 15 were skipped. Both failures were on desktop:
- **Custom-fields test:** the cloud check right after editing the fields and guest values didn't reach the expected state within 30 seconds. This is the step that matters most for the new feature.
- **Filter-panel test:** the cloud blocked writing the test's starting data. This happened in the test setup right after creating the account, before any of my changes run.

**Rerun:** run on their own, three times each on desktop and mobile, both tests passed every time (12/12).

I can't see what state the custom-fields test was in when it failed, because the next run overwrote the screenshots and video. So I can't yet show whether it's a real timing problem in the saves or just a slow machine. I'm now running it twice more, alongside the two heaviest test files so the machine is under load.

The previous update was saved under the wrong date. The correct copy is `2026-12-04-custom-fields-qa-fixes-status.md`, and the file dated 2026-10-05 is still there to delete.
