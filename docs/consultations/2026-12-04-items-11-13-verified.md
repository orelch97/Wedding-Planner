# 2026-12-04 — Sections #11–#13 confirmed

After the fix, the iPlan tests and the dashboard and guest updates tests pass: **37 passed, 0 failed, 11 skipped**, on desktop and mobile.
- **The 11 skips are intentional and built into the tests:** the iPlan bell and the iPlan review are desktop-only, so those tests don't run on mobile.
- **The other tests passed in the previous run:** safety, mobile UI and guest summary cards. The fix only changed the wording of one subtitle.

Sections #11–#13 are done:
- the "✓ 4" status tag on the closed mobile card
- status colours on the RSVP cards
- an accurate subtitle without the duplicated number
- short import help
- a sort menu on phones and laptops

**Done so far:** sections #1–#13 and #18. Nothing is committed or pushed.

**Next is section #14 (alcohol calculator):**
- replace the gold "מחושב באלכוהול" button on every drink row with a calm status tag: "נכלל ביעד ✓" or "מחוץ ליעד"
- when the list is empty, put the quick-add buttons inside the welcome card

Shall I prepare the before/after preview?
