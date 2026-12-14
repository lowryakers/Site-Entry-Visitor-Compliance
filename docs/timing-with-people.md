# Timing real people: homepage to the first visitor signed in

The ten-minute evals (`apps/web/e2e/ten-minute.spec.ts`) count actions and
screens and time the app's own waits (decision 0069). They cannot time a
person: reading, typing, finding the email, fetching a card, walking to the
printer. This is how Lowry times five real people doing the whole thing.

## Who

Five people who have not used Entrisa and do not work on it. Best: people
like the customers in `docs/brief.md` (someone who runs a plant, a warehouse
or a site). At least one does it in Spanish. At least two on an iPhone and at
least one on an Android phone; the rest on whatever they use.

## Before

- A **production** trial is not used for this. Use staging, with billing on
  and Stripe in **test mode**, so each person meets Checkout as a customer
  does without a real card or subscription. They pay with Stripe's test card
  `4242 4242 4242 4242`, any future date, any CVC, any ZIP.
- Each person uses their own email address and their own phone.
- Have a printer on hand, or say "printing" counts as done when they tap
  Print and the print dialog opens.
- A second phone (yours) to act as the first visitor, or ask a second person.
- A stopwatch (a phone's is fine) and the sheet below.

## What to say

Read it, word for word, to every person:

> "Your company wants people who come on site to sign in on their phone. Go
> to entrisa.com and set it up for your site. When the poster is up, sign in
> one visitor with this phone. Do it as you would at work. I'll stay quiet
> unless you're stuck for two minutes."

Then say nothing. Do not point at the screen. If they are stuck for two
minutes, give the smallest hint that moves them on and write it down.

## Start and stop

- **Start** when they open entrisa.com.
- **Stop** when the visitor's phone shows "Visitor pass".

## The sheet (one per person)

Note the clock time at each mark. The marks are things you can see.

| Mark                             | Clock time | Notes (hesitations, hints, errors) |
| -------------------------------- | ---------- | ---------------------------------- |
| Opens entrisa.com                |            |                                    |
| Taps sign-up                     |            |                                    |
| Sees "Check your email"          |            |                                    |
| Opens the email                  |            |                                    |
| Sees "Your site is ready"        |            |                                    |
| Taps "Start free trial"          |            |                                    |
| Sees Stripe's page               |            |                                    |
| Taps Subscribe                   |            |                                    |
| Sees the poster, "trial started" |            |                                    |
| Taps "Print poster"              |            |                                    |
| Visitor scans the code           |            |                                    |
| Visitor sees "Visitor pass"      |            |                                    |

Also note: phone and browser, language, how many hints, and anything they
said out loud.

## After

1. Write each person's total, and the time between each pair of marks.
2. Put the five totals side by side. Look at the median, not the average: one
   person whose email took five minutes should not hide the others.
3. For each long gap, ask: is it the app's wait (a page loading, the email
   not arriving), the person reading or typing, or a place they got stuck?
   The app's waits should match the stopwatch table in the CI report (the
   `stopwatch-billing-on` and `stopwatch-billing-off` attachments); if a
   real one is much longer, that is a finding.
4. Each place two or more people got stuck is a change to consider, measured
   against decision 0012 (fewest clicks) before it is built.
5. Keep the sheets in a private folder, not in this repository. Do not write
   down anyone's email address or company in a shared place.

## What it does not tell you

Five people show where people get stuck and roughly how long it takes. Five is
too few for a reliable average or a percentage. Do not put a time from this
in the product's copy.
