# Launch checklist: company, money, Stripe

What the owner does by hand before the first paying customer, in order. The
code side of billing is done (decision 0011, `docs/deploy.md`); this is the
paperwork and accounts around it. Not legal or tax advice: the CPA confirms the
starred items; a legal review is optional and has not happened.

## 0. Decide the product name first

The legal entity name can be neutral and never change (e.g. "Clinker Software
LLC"). The product name is a DBA on top of it. Choose the product name before
the steps below so the domain, DBA, Stripe statement descriptor and support
email are set up once, not twice.

Before buying the domain: search the name at the USPTO trademark search
(tmsearch.uspto.gov) in classes 9 and 42, and search "<name> visitor" and
"<name> software".

## 1. The entity

- **Type: a single-member LLC**, taxed as a disregarded entity for now. Cheap,
  simple, and it keeps the product's liability (visitor personal data, signed
  agreements) away from you, Powder Ops and Clinker. Convert to a Delaware
  C-corp only if you ever raise outside money. \*
- **State: where you live and work.** A Delaware or Wyoming LLC still has to
  register in your home state, so you pay twice for nothing.
- **Owner: you, or Clinker LLC as the single member.** Clinker as a holding
  company is fine if Clinker itself carries no operating risk; if Clinker runs
  anything, own the new LLC directly so one can't drag down the other. \*
- **Not owned by or through Powder Ops.** Powder Ops is the first customer,
  not an owner.
- File: articles of organization, a registered agent (yourself or a service
  around $50–$125/yr), and a short operating agreement even for one member.
- **EIN** at irs.gov (free, ten minutes, after the state approves the LLC).
- **DBA / assumed name** for the product name in your state, so payments and
  contracts under the product name tie back to the LLC.
- **Business bank account** in the LLC's name (EIN letter + articles). Nothing
  personal runs through it, and nothing of the business runs through yours.

## 2. The code belongs to the LLC

This is the one most people skip and regret.

- **Check Powder Ops has no claim on ReadyDoc.** If you built it on Powder Ops
  time or equipment, or you have an employment, contractor or owner agreement
  with an IP clause, Powder Ops may own part of it. Get that answered in
  writing (a short release or confirmation signed by Powder Ops). \*
- **Assign the code to the LLC**: a one-page IP assignment from you to the LLC
  covering this repository and the ReadyDoc code it was derived from (or an
  exclusive license if you want to keep ReadyDoc personally). \*
- Move the GitHub repository to an organization the LLC owns, and the Railway
  project to a team billed to the LLC.

## 3. Before you charge anyone

- **Domain + email on it** (support@, billing@). Stripe reviews the website;
  a `*.up.railway.app` address with no policies is a common reason accounts get
  held.
- **Pages on the site**: Terms of Service, Privacy Policy, refund/cancellation
  policy, contact details (email and a mailing address). The owner decides the
  wording, including the Spanish and the prefilled signer name; a legal review
  is optional and has not happened. \*
- **A Data Processing Addendum** to offer customers: you hold their visitors'
  names, answers and signatures. Food plants under audit will ask for it.
- [ ] Restore test run once; date in `docs/restore-test.md`.
- [ ] Do not set DEMO_ENABLED=true until Privacy Policy 2026-12-6 is published and live.
- **Insurance**: tech errors-and-omissions plus cyber liability. Customers who
  collect COIs from their contractors will want one from you.
- **Sales tax: decide on Stripe Managed Payments.** The new Stripe account
  has it on by default: Stripe becomes the merchant of record and calculates,
  collects and files sales tax for you, for a fee on top of normal processing.
  The alternative is Stripe Tax (Stripe calculates; you register and file
  where you owe). For a one-person company selling to many states, Managed
  Payments removes most of the tax work; check the current fee and its
  eligibility rules for SaaS with your CPA before going live. \*

## 4. Stripe

### Close the old account (Global Talent Payments)

Already done from here: its one product and price are archived; nothing was
ever charged.

1. Dashboard → account switcher (top left) → Global Talent Payments.
2. Settings → Business → Account details → **Close account**.
3. In Claude: the environment settings → network secrets → delete the old
   Stripe key. It is a live key for that account and should not sit there.

### Create the new account

Same Stripe login is fine.

1. Account switcher → **New account** → name it with the product name.
2. Settings → **Two-step authentication** on (it holds your bank details).
3. **Activate payments** (Settings → Business):
   - Business type: LLC; legal name and EIN exactly as on the IRS letter.
   - Address: the LLC's (registered agent address is fine if you use one).
   - Industry: Software → SaaS. Website: the product domain.
   - Product description, one sentence: "Subscription software that lets
     small industrial sites sign in visitors, contractors and drivers, with
     signed agreements and safety screening."
   - Representative: you (name, DOB, last four of SSN, home address).
   - Payout bank account: the LLC's account, not a personal one.
4. Public details: **statement descriptor** = product name (5–22 characters,
   what shows on the customer's card statement); support email and phone.
5. Settings → Billing → **Subscriptions and emails**:
   - Send emails about upcoming renewals and expiring cards: on.
   - **Trial ending reminder: on, 7 days before.** Card networks expect it
     for trials that convert to paid.
   - Failed payments: Smart Retries on; after all retries fail, cancel the
     subscription (the app turns the QR off at that point, not before).
   - Send receipts for successful payments: on.
6. Radar: leave the defaults.

### Then hand it to me (test mode first)

1. Dashboard → **Test mode** toggle on → Developers → API keys → reveal the
   **secret key** (`sk_test_...`).
2. Tell me, and I open the secure credential form. Never paste it in chat.
3. I create the product, the $49/month and $490/year prices (found by lookup
   key, decision 0067), the webhook and
   the customer portal through the API, and run a checkout with test cards
   (trial start, renewal, failed payment, cancel).
4. You put the Railway variables I give you into Railway (they are listed in
   `docs/deploy.md`, "Switching on billing").
5. Live: once the test run is clean and the account is activated, repeat with
   the live key. You paste the live values straight into Railway.

## 5. Monitoring the database disk and the file bucket

Two alerts, both yours to set (details in `docs/deploy.md`, "Monitoring"):

1. Railway **Observability** tab: add a **Disk usage** widget for the Postgres
   service, then its **three-dot menu** → **Add monitor** → above **70%** →
   email.
2. The existing uptime monitor gets a second check on `/api/health/storage`
   with the keyword `"storage":"ok"`, alerting when it is missing for 5
   minutes.

Remember: the Postgres backups do not cover the file bucket (decision 0058).
A weekly copy of the bucket to a second provider is the recommended next step.

## Who does what

| Item                                    | You | CPA             | Me                     |
| --------------------------------------- | --- | --------------- | ---------------------- |
| Name (trademark search)                 | ✓   |                 | shortlist + web checks |
| LLC, EIN, DBA, bank                     | ✓   | owner/structure |                        |
| Powder Ops release, IP assignment       | ✓   |                 |                        |
| ToS, privacy, DPA, agreement templates  | ✓   |                 | drafts on request      |
| Sales tax                               |     | ✓               | Stripe Tax wiring      |
| Stripe account, activation              | ✓   |                 |                        |
| Stripe product, prices, webhook, portal |     |                 | ✓                      |
| Railway variables                       | ✓   |                 | values to paste        |
| Disk and bucket alerts (section 5)      | ✓   |                 | steps                  |
