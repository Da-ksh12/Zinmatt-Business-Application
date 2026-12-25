# Zinmatt: what has changed, and what to confirm

13 December 2026

## Added today (live)

| Request | What the app does now | Where |
|---|---|---|
| Commission percentage by course | Each course can have its own percentage; other courses use the default. Past commissions do not change. | Admin → Commission → Commission rate |
| Commission for any date range | Pick this month, last month or your own dates. Shows revenue, refunds, commission, TDS, paid and pending per associate. | Statements → Commission statement |
| Excel and PDF with account details and TDS | Downloads for the commission statement, commission detail, all activity and payments. The statement includes bank details and a TDS column. | Excel / PDF buttons |
| Associate bank details | Account, IFSC, UPI and PAN. Seen only by the associate, admin and finance. | Associate → Settings; Admin → Associates → open one |
| Transfer commission | Admin can now do it too (finance already could). It shows the bank details and the pending amount. | Commission → Transfer commission |
| Record of every payment with its source | Payments, refunds and commission transfers in one list, marked Direct associate, Franchise or Sub-franchise. | Statements → All activity |
| Refunds and transfers in every panel | Admin and finance see everything, a franchise or sub-franchise sees its own network, an associate sees their own. | Statements (all panels) |
| EMI and dues | Set up instalments for a student. They mark themselves paid as money arrives, and overdue ones are listed with a WhatsApp reminder. | Student → Payments; EMI Collection |
| Student notes | Now saved (before, they disappeared on refresh). | Student → Notes |

## Added 14 December

- Payment proof: attach a screenshot or PDF to any UPI, QR, card or bank payment. It cannot be changed or deleted.
- "Record payment" button on a student's Payments tab.
- Refunds made in Razorpay are recorded automatically.
- Search for a Razorpay payment that did not reach the app.
- EMI due and overdue notifications.

## Added earlier

- The "403 Forbidden" error on the website (7 December).
- The same phone number is treated as one student, and their payments attach automatically.
- A refund reduces revenue and commission together, so the percentage stays the same.
- Refunds are allowed for 7 days. Fully refunded students stay in the list, marked.
- Forms fill themselves when you pick a student: bill, manual payment, follow-up, enrollment, lead, refund.
- A permissions gap that let staff give themselves higher access has been closed.

## Before showing the client

- **No bank details are saved yet.** Associates (or admin) need to enter them.
- **No course has its own percentage yet**, and no EMI plan exists yet.
- **Test records are mixed with real ones** (test students, ₹1 payments, test accounts). They appear in every total. Clean them up first.
- **The Android app is older** and does not have these screens.

## Questions for us (please confirm)

1. "Course commission percentage": we built a percentage **per course**. Or did they mean slabs by fee amount?
2. TDS is **shown** at 2% but not deducted from transfers. Should the transfer be the amount after TDS?
3. Franchise and sub-franchise owners can now see their network's payments, refunds and commission (not bank details). Is that right?
4. Should cash typed in by an associate wait for finance approval before it earns commission? Today it earns at once.
5. A franchise owner cannot record a sale of their own; every payment belongs to an associate. Do they need to?

## Questions to ask the client

**Business models**
- What is a **managed agency**? It does not exist in the app yet. Who runs it, how is it paid, what may it see?
- Do franchises and sub-franchises earn their own commission or margin? Today only associates earn.
- Is "institute owner" the admin, or a separate login with different rights?

**Money**
- When is commission paid (monthly, weekly), and is there a minimum amount?
- Is TDS deducted? Is GST charged, and do bills need a GST number and tax lines?
- EMI: is there a down payment, a late fee, a maximum number of instalments?
- Who approves a refund? Are 7 days counted from payment or from joining?

**Daily work**
- Which screens of the old CRM do they use every day? Screenshots or a login would help.
- Which data must move from the old CRM (students, payments, leads)?
- Which columns do they need in the Excel and PDF reports?
- Should WhatsApp reminders and receipts go automatically? That needs a WhatsApp Business account.
- Do they use the Android app?
- Anything else: attendance, certificates, batches, trainer logins, another business model?

## Suggested next improvements

1. Finance approval for cash and UPI entries.
2. Record refunds made inside Razorpay automatically.
3. A payment link for each student, so payments never need matching by hand.
4. Monthly commission statement sent to each associate.
5. A separate test copy, so changes are not tried on real data.
