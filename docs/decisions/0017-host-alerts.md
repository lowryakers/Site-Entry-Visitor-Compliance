# 0017 Host alerts

**Decided:** A site keeps a short list of people visitors can ask for (hosts):
a name, an email and the language their emails are written in. Hosts are not
staff accounts; the plant manager a contractor asks for may never sign in.
The owner is on the list from sign-up, so alerts work from the first visitor
with no setup step (decision 0012).

- **Visitor side:** with a list, "Who are you here to see?" is a picker
  (optional, after the required details) showing names only, never emails.
  With no list, it stays a typed name, which is recorded but alerts no one.
- **Arrived:** the host gets an email when someone signs in for them: who,
  company, visitor type, where and when (site time), and anything to watch for,
  such as an expired or missing certificate of insurance.
- **Stopped:** when screening or a document stops a visitor who named a host,
  the host is told they could not sign in and may be waiting at the entrance.
  **Why is never said:** a screening answer can be health information, and the
  host only needs to go and meet them.
- The email is queued in the same transaction as the visit (no alert for a
  sign-in that did not happen) and sent immediately.
- A visitor can only choose a current host of this site. Removing a host keeps
  the record, so past visits still name who was visited.

**Rejected:** using staff accounts as hosts (forces logins on people who only
need an email); alerting everyone on site staff (noise; a small site has one or
two people who care).

**Later:** text-message alerts, a paid extra (decision 0010), once a provider
is chosen; letting the host reply "on my way".
