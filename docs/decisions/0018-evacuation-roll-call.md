# 0018 Evacuation roll call

**Decided:** From "On site now", any staff member (not only owners and admins:
an emergency does not wait for an admin) taps **Roll call**, then **Start**.
That takes a snapshot of everyone signed in. Staff tap each person as they are
accounted for, with a running "n of total" count; **Finish** keeps the record.

- **One roll call at a time per site.** A second warden opening the screen
  joins the running one, and sees the other's taps within a few seconds.
- **Built for no signal.** A tap shows at once and is kept on the phone until
  the server has it; it is resent when the connection returns. Marks are
  idempotent: the first "accounted for" stands, with who marked it and when.
- **A mistaken tap can be undone** while the roll call is open. After it is
  finished it cannot change.
- People who arrive after the roll call starts are not added to it: the list
  is who was inside when the alarm went.
- **The record is the drill record.** Past roll calls (when, who started it,
  how many of how many) are listed on the screen and written to the audit log,
  which is what an SQF auditor asks for about evacuation drills.

**Rejected:** a separate roll-call role; automatic SMS to everyone on site
(texts are a paid extra, decision 0010, and most visitors give no number).

**Later:** roll calls in the audit packet; staff and employees on the list
(today it covers visitors only, who are the ones the site cannot account for
from its own records); text-message roll call, once texts exist.
