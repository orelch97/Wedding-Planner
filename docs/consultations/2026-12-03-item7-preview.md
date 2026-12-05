# 2026-12-03 — Section #7 preview (sign-in screen)

The preview for **section #7** is open in the browser, with mobile and desktop buttons at the top. Before is on the right, after is on the left. Your real code is unchanged; I built this in the separate preview copy.

**What the change does**
- **Tabs at the top of the card:** "התחברות | פתיחת חשבון". The current mode is a white tab, so you can see right away whether you're signing in or creating an account.
- **"שכחתי סיסמה":** now a small gold link on the same line as the "סיסמה" label, instead of a full-width button.
- **Only 2 buttons left:** "התחברות" (gold) and "כניסה מהירה עם Passkey" (cream). The wall of 5 stacked buttons is gone.
- **"איך פותחים חשבון?":** a text link with a `?` icon at the bottom of the card. It opens the same guided tour as before.
- **Password-reset screen:** the tabs are hidden, and a "חזרה להתחברות" link appears at the bottom.
- **Unchanged:**
  - every field: date, password, partner's email
  - the invite message
  - passkey warm-up
  - error messages
- **Accessibility:** every link and tab is at least 44px tall for a finger tap and shows a focus ring for keyboard users.
- **Tour:** the guided-tour step for the tabs now explains the new layout.

If you approve, I'll apply it to the real code, update the test helpers for the new tabs, and run the sign-in, sign-up, password-reset, passkey and tour tests on desktop and mobile.

Do you approve?
