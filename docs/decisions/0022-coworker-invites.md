# 0022 Coworkers and roles

**Decided:** A site has any number of people who can sign in, each an
**owner**, **admin** or **staff** member, invited by email from Setup → Your
team. No passwords: the invitation is a sign-in link that works once, for 7
days; after that they ask for a link like anyone else (decision 0009).

| Role  | Can                                                                                                   |
| ----- | ----------------------------------------------------------------------------------------------------- |
| Staff | Who is on site, visit log and visit details, sign visitors out, the QR page, evacuation roll call     |
| Admin | All of that, plus Setup (questions, agreements, hosts, settings, team) and exports                    |
| Owner | All of that, plus billing (trial, card, plan, cancellation), and making, changing and removing owners |

- **Billing is the owner's alone** (owner's decision, December 7, 2026): only
  an owner can start the trial or open the billing portal. Admins and staff
  see the plan and trial dates, not the controls.
- **Only an owner can make, change or remove an owner**, so an admin can never
  lock the owner out.
- **Nobody changes their own role or removes themselves**, so every site keeps
  someone who can manage it.
- **Removing someone** ends their sessions at once and voids their unused
  links; their name stays on what they did (sign-outs, roll calls, the audit
  log). Inviting the same email again brings back the same person.
- Each invitation, role change and removal is in the audit log.
- **Roll call is open to every role** (decision 0018): an emergency does not
  wait for an admin.

**Rejected:** passwords (one more thing to forget or reuse); letting admins
manage owners; a separate "people" page (Setup already holds the site's
settings, one place fewer to learn).

**Later:** an owner handing over ownership in one step (today: make the other
person an owner, and they remove you).
