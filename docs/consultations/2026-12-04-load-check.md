# Status update: load check results
Date: 2026-12-04

The load check finished: 170 passed, 2 failed and 4 were skipped. Nothing has been committed or deployed.

- **Custom-fields test:** it failed once on desktop, but this time at the very start. Right after the account was created, the test's own setup step couldn't write the starting guests because the cloud refused permission. None of the new feature's code had run yet.
- **An older seating test** that existed before my changes failed at the same setup step with the same error. The filter-panel test in the full run failed the same way too. So this is a weakness in the test setup when the machine is busy, not in the app.
- **Still unexplained:** in the full run, the custom-fields test failed at a different point. There, the cloud copy of the fields and guest values didn't reach the expected state within 30 seconds. That failure hasn't come back in 12 isolated runs, and the next run overwrote its screenshots, so I can't see why.

To try to reproduce it, I'm now running the custom-fields test 6 times on each device, 4 at a time.
