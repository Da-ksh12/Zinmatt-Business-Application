# Is Zinmatt ready for production? (14 December 2026)

**Private.** Describes weaknesses that are still open.

## Verdict

**Not yet.** The app's records agree with each other and its screens work. Four things outside the code still make it unsafe to rely on fully:

| # | Blocker | Why it matters | What to do |
|---|---|---|---|
| 1 | **No database backups.** Supabase lists none, and point-in-time recovery is off. | A mistake or fault could lose every record, with no way back. | Move the project to a paid Supabase plan with daily backups. Until then run `node scripts/backup.mjs` daily. |
| 2 | **One Razorpay payment page has taken ₹6,34,498 that is not in the app.** It is the page assigned to "UAT Test Associate 01" (rzp.io/rzp/PLgvV9y). | If it is your live page, real student payments are missing from revenue and commission. | Check in Razorpay what that page is. |
| 3 | **Passwords and an access token were shared in chat.** | Anyone who sees them can read or change everything. | Delete the Supabase token; change the admin and hosting passwords. |
| 4 | **Test records are mixed with real ones.** | Every total includes test students and ₹1 payments. | Decide what to remove before real use. |

## The Razorpay account

The account also takes money for other things. About 2,400 captured payments in it are not in the app, most of them for other activities. A payment does not say which page it came from, so the app can only guess by comparing amounts, and on a shared account the guess often fails.

The lasting fix is one of:

1. A Razorpay account used only for Zinmatt, or
2. A payment link created for each student, which carries the student's identity.

Meanwhile, **Payments → "A Razorpay payment is missing?"** finds a payment by phone, name or payment id and adds it.

The app also stores the phone and email of everyone who pays on that account, including people unrelated to Zinmatt. Choosing option 1 ends this.

## Checked and fixed on 14 December

| Gap | Now |
|---|---|
| 7 students and 11 leads were filed under a different franchise than their associate, so franchise screens disagreed. | Corrected, and they follow the associate from now on. |
| A refund made inside Razorpay never reached the app. | Recorded automatically, with revenue and commission reduced. |
| EMI due and overdue reminders were never sent. | The associate is notified. |
| Lists stopped at 100 or 200 records, so totals would become wrong as data grew. | All records are read. |
| Any signed-in user could see the takings of any page on the Razorpay account. | Only those who can create associates. |
| Any member could edit anyone's call list. Live-update messages carried amounts. | Restricted; messages carry no details. |
| Minimum password length was 6 on the server, 8 in the app. | 8 on both. |
| A payment had no proof. | Screenshot or PDF for UPI, QR, card and bank payments. It cannot be changed or deleted. |

## Evidence

- Record agreement checks on the live database: all zero, apart from the Razorpay payments above.
- 18 screen totals (dashboards, ledger, statements, commission, finance) match the raw records.
- Proof upload and viewing tried on the live system, then removed.
- A database change made an open admin screen and an open associate screen refresh by themselves.
- 81 screens in 6 panels opened on the live site without errors.
- Database rules: 29 same-phone, 24 refund, 36 feature and 29 sync and proof checks pass.

## Still open, not blocking

- Cash typed by an associate earns commission with no approval.
- The code is not in version control.
- The Android app is older than the website and lacks the new screens.
- Leaked-password protection is off.
- No alert if the website or webhook stops working.
- A table named "Zinmatt Leads", created outside the app, exists and is empty. Who made it?
- Franchise, finance and associate screens were previewed with the admin login. Someone should sign in with each real account and try a normal day.
- Commission rate is the one in force when a payment is linked, not when it was paid. TDS is shown but not deducted.
