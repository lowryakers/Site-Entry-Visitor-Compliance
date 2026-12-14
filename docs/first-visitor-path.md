# The real path from sign-up to the first visitor

What every customer actually goes through, with billing on (decision 0011: the
QR code goes live only once the trial starts). The ten-minute eval
(`apps/web/e2e/ten-minute.spec.ts`, first test) runs with billing off, so its
owner budget (8 actions, 4 screens) skips the trial, the Billing screen and
Stripe's Checkout. This page walks the whole path in code and counts it.

**Counting rules** are the eval's: an action is one tap, one field filled or
one choice; a screen is a new `h1` a person faces (returning to a screen after
another counts again). Two additions for the billing-on path:

- switching to the mail app counts as one action, since the owner leaves the
  browser to do it (the billing-off eval counts only the link);
- Stripe's Checkout is one screen, and its fields plus Subscribe are a fixed
  number of actions, `CHECKOUT_ACTIONS` in `apps/web/e2e/billing-double.ts`
  (card number, expiry, CVC, cardholder name, ZIP, Subscribe = 6). The email is
  filled in from the account and the country is pre-selected. With Link, Apple
  Pay or Google Pay turned on in Stripe, it can be one tap (see "For Lowry").

## Before (main, as of December 12, 2026)

| #   | Screen (h1)                        | Actions                                                                                       | Code                                                        |
| --- | ---------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 0   | entrisa.com                        | 1: "Start free trial"                                                                         | `apps/api/src/site/home.ts` (links to `/signup`)            |
| 1   | Set up your site                   | 5: company, industry, your name, work email, Create my site (mobile is optional, not counted) | `SignUpPage`, `apps/web/src/account/AccountPages.tsx`       |
| 2   | Check your email                   | 2: switch to the mail app, tap the link (works once, for 15 minutes)                          | `CheckEmail`, same file                                     |
| 3   | On site now ("Your site is ready") | 1: "Start free trial" (a link to Billing)                                                     | `apps/web/src/staff/GettingStarted.tsx`                     |
| 4   | Billing                            | 1: "Start free trial, (monthly price) a month"                                                | `apps/web/src/staff/BillingPage.tsx`                        |
| 5   | Stripe Checkout                    | 6: card, expiry, CVC, name, ZIP, Subscribe                                                    | `checkoutSessionParams`, `apps/api/src/billing/provider.ts` |
| 6   | Billing (`?started=1`)             | 1: back to On site (Checkout's success address is `/app/billing?started=1`)                   | `apps/api/src/billing/billing.ts`                           |
| 7   | On site now                        | 1: "Print poster"                                                                             | `GettingStarted.tsx`                                        |
| 8   | Sign in here (the poster)          | –                                                                                             | `apps/web/src/staff/PosterPage.tsx`                         |

**Owner, from /signup to the poster: 17 actions, 8 screens** (18 actions with
the homepage tap). Measured, not only read: the billing-on eval run against
main's app code gave exactly this, screens
`Set up your site, Check your email, On site now, Billing, Checkout, Billing, On site now, Sign in here`.

The brief expected Checkout to come back to "Your site is ready". It did not:
it came back to Billing, which said "your trial is starting" but not what to do
next, one more tap from the poster.

Then **the visitor: 9 actions, 4 screens**, unchanged here: the first test in
`ten-minute.spec.ts` counts them (visitor type, name, email or phone, the
essential questions, Continue, and each lean agreement).

## After (this change, decision 0056)

| #   | Screen (h1)               | Actions                                                                       |
| --- | ------------------------- | ----------------------------------------------------------------------------- |
| 0   | entrisa.com               | 1                                                                             |
| 1   | Set up your site          | 5                                                                             |
| 2   | Check your email          | 2 (for a Gmail or Outlook address, "Open Gmail"/"Open Outlook" is the switch) |
| 3   | On site now               | 1: "Start free trial" opens Checkout for the monthly plan                     |
| 4   | Stripe Checkout           | 6                                                                             |
| 5   | On site now               | 1: "Print poster", already the filled button, the trial step checked off      |
| 6   | Sign in here (the poster) | –                                                                             |

**Owner, from /signup to the poster: 15 actions, 6 screens** (16 with the
homepage tap). This is the budget of the eval's billing-on test,
`BILLING_BUDGET` in `ten-minute.spec.ts`. The billing-off budgets are
unchanged.

## After decision 0073

Checkout started on "Your site is ready" lands on the poster, with "Your
trial has started" at the top. Step 5 above, and its tap, are gone.

| #   | Screen (h1)               | Actions                                                                       |
| --- | ------------------------- | ----------------------------------------------------------------------------- |
| 0   | entrisa.com               | 1                                                                             |
| 1   | Set up your site          | 5                                                                             |
| 2   | Check your email          | 2 (for a Gmail or Outlook address, "Open Gmail"/"Open Outlook" is the switch) |
| 3   | On site now               | 1: "Start free trial" opens Checkout for the monthly plan                     |
| 4   | Stripe Checkout           | 6                                                                             |
| 5   | Sign in here (the poster) | –, "Your trial has started" at the top                                        |

**Owner, from /signup to the poster: 14 actions, 5 screens** (15 with the
homepage tap): `BILLING_BUDGET` is `8 + CHECKOUT_ACTIONS` and 5.

## What each change saves (decision 0056)

| Change                                                                                                      | Actions saved | Screens saved     |
| ----------------------------------------------------------------------------------------------------------- | ------------- | ----------------- |
| (a) "Start free trial" on "Your site is ready" goes straight to Checkout (monthly; yearly as a second link) | 1             | 1 (Billing)       |
| (c) Checkout started there comes back there, with the poster next                                           | 1             | 1 (Billing again) |
| (b) "Check your email" names the sender and subject, and opens Gmail or Outlook for those addresses         | 0 counted     | 0                 |

(b) saves no counted action: switching to the mail app is still one action,
whether by "Open Gmail" or by the home screen. What it saves is the search: the
owner knows the sender (`COMPANY.email`) and the subject, and in Gmail the link
opens a search for that sender, so a welcome email in Promotions or spam is
found without hunting.

## Not changed

- `/billing` is as it was for everything else, including a lapsed site's
  "Choose a plan", and any Checkout started there comes back there.
- `checkoutSessionParams`, the charge sentence (decision 0042), the success and
  cancel addresses and everything Stripe-side.
