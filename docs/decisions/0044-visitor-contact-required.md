# 0044 A visitor gives an email or a phone; nothing on the details screen is hidden

**Context:** company, email and phone sat behind a collapsed "More details
(optional)" link on the visitor's details screen. Almost nobody opened it, so
sites had no way to reach a visitor after they left (a forgotten badge, an
incident, a document to follow up). The owner wants at least one way to reach
every visitor, and a simpler screen.

**Decided:**

- **One contact is required: an email or a mobile phone.** Either is enough.
  Every value typed must look right; a wrong value is pointed out, never
  dropped.
- **One definition of "looks right",** in `packages/shared/src/rules.ts` (no
  validation library, so the phone can import it):
  - `looksLikeEmail` is the check the phone already used;
  - `looksLikePhone` takes out spaces, dashes, dots, brackets and one leading
    "+", and then needs 7 to 15 digits and nothing else;
  - `hasContact` needs at least one of the two, each valid.
  - The API applies the same rules in `SignInRequest`, on every entry point,
    kiosk tablets included. It keeps its stricter email check (`z.email()`)
    on top, so it accepts no email it refused before.
  - The phone is stored as typed (trimmed).
- **The details screen, in order:** first name, last name, "How can we reach
  you?" (mobile phone, then email), the site's questions, who they are here to
  see (optional), company (optional, last). The "More details" collapse is
  gone.
- **Errors:**
  - a failed Continue moves focus to the first field to fix;
  - with neither contact, one message under the group's question is announced
    (`role="alert"`), and both fields are marked invalid and point at it.
- **The email hint says why it helps:** "With an email, you may not need to
  sign again next time." Agreement reuse needs the email (decision 0035).
- **The ten-minute visitor budget is 9 actions, up from 8** (decision 0012).
  The contact is one more typed field; the owner chose to raise the budget
  rather than remove another step. Screens stay at 4. The returning visitor is
  unchanged: their details are remembered.
- **Privacy Policy 2026-12-5** says it: "name, company (optional), and an email
  address or phone number (at least one)". The owner approved the wording;
  nothing else in the policy changed, and 2026-12-4 stays as it was.

**Unchanged:** returning visitors, agreement reuse, what a kiosk remembers
(nothing), and the procedure's other steps. The procedure template and the
security guide now say "an email or phone".
