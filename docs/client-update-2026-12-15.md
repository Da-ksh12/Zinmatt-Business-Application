# Update of 15 December 2026

> **16 December 2026 (migration 151):** a refund is now approved by the student's associate, then by an admin, then transferred by finance. Associates have a Refunds screen. Commission is shown product by product to associates, admin and finance. All test records were cleared the same day; logins and setup were kept.

> **Second round, later the same day (migrations 149 and 150):** the refund window is 24 hours; refunds go business associate, then admin, then finance; after the window only an admin can refund; the admin can enter TDS rates; TDS is downloadable; discounts after enrollment are switched off until the meeting; the due-collection pop-up is for everyone. The sections below already reflect this.

Everything below is live at https://zinmatt.aflix.co.in. Database changes are migrations 144 to 150. A full copy of the data was taken before they were applied (`backups\full-2026-12-15-05-09`), and a copy of the previous website is in `backups\website-before-2026-12-15.tgz`.

## Before using it: four things to set up

1. **GST details** (Admin, Settings, "Business, tax and money rules"). GST bills cannot be issued until the registered business name, GSTIN, address and state are filled in. The GST rate (18% to start), whether fees already include GST, and the SAC code are also there.
2. **Associate IDs** (Admin, Associate Master). Press "Give IDs to N" once. Each associate gets BA0001, BA0002 and so on. IDs can be edited later.
3. **Batch timings** (Admin, Courses). Each batch has a timing field (for example 7 to 9 PM). Existing batches show "Not set" until filled.
4. **Money rules** (same Settings box): the refund window in hours (24 now), the standard TDS rate (2%), an optional time limit for the admin to approve a refund request, and the switch for discounts after enrollment (off for now). A TDS rate for one associate is set in Associate Master, and the standard rate can also be changed on the Commission rate page.

## What was asked, and where it is

| Request | Where |
|---|---|
| Student wise data | Reports, "Student-wise" |
| Batch wise student data | Reports, "Batch-wise" and "Students in each batch"; Students screen, Batch filter |
| Batch timing wise student data | Reports, "Batch timing-wise"; Students screen, Batch timing filter |
| New payment: name pops up if the student is already enrolled | Finance, Manual Payments: type or pick the phone and the student's details fill in, a course is chosen, and the payment goes straight onto that course. The date can be set to an earlier day |
| Student payment ledger | A student's page, "Ledger" tab: fee, discount, every payment and refund, running balance. Downloadable |
| Product wise data | Reports, "Product-wise" and "Commission by product" |
| Refund: associate approves, admin approves, finance transfers | See below |
| Refund window (24 hours) | The window is 24 hours from the moment of payment and closes by itself. After it, only an admin can still refund (see below). An optional time limit can close requests the admin has not approved |
| Business associate master data | Associate Master (Admin and Finance), with IDs, joining date, address, PAN, bank, payment link, student and lead counts |
| Commission per product | Per-course rates already existed; the "Commission by product" report adds up what each product earned |
| Commission readjusts on refund | Already working; it now also shows in the break-up |
| Commission break-up, unpaid until transferred | Commission screens: "Break-up" lists every payment with its commission and whether it is Unpaid, Part paid or Paid |
| Several payouts | Commission, "Pay several": tick the associates, check amounts, one entry. All are recorded or none |
| Commission statement | Statements, "Commission statement" (now also shows TDS actually deducted and net paid) |
| Commission slip | Every payout makes a slip (CS-00001 ...), downloaded at once and kept under "Payouts and slips". Associates can download their own |
| TDS deduction and rate entry | Deducted when commission is paid: the screen shows commission, TDS and what to send. The admin enters the standard rate (Commission rate page, or Settings) and can give one associate their own rate (Associate Master) |
| TDS download | Commission screen, "Payouts and slips": pick the period, press CSV, Excel or PDF under "TDS statement". It lists associate name, PAN, payout date, gross payout, TDS and net payout, month by month and payout by payout. The same two lists are in Reports ("TDS - each payout", "TDS - month by month"). An associate can download their own |
| KYC link | A student's page, "KYC link": a link to send on WhatsApp. The student uploads Aadhaar and PAN on their own phone, no account. Works 7 days; a new link stops the old one |
| Discount | Built, but **switched off** until the meeting call. When an admin turns it on in Settings, a student's page shows "Discount" with a reason; it changes the fee and any EMI plan and shows on the ledger and in Reports. (A fee typed lower at enrollment still works as before and now appears in the discount report.) |
| Batch transfer | A student's page, "Move batch". Keeps a history (Reports, "Batch transfers"). Refuses a full batch |
| Tools issuance | Tools department, "Issue tools": says what is given and a serial number. Shown in lists and Reports |
| GST bill | A student's page, "GST bill". CGST and SGST inside the business's state, IGST outside. Numbered GST/2026-27/0001; a cancelled number is never reused |
| Due collection pop-up with past discussion | Opens once a day for everyone (associates, franchise owners, finance, admin) when money is due or overdue, each seeing what their role may see: call, remind, record the payment, add a note, and see every earlier note, follow-up, call and reminder for that student |
| EMI collection | EMI Collection: "Collect" on each instalment opens the payment with that amount ready |
| Missed collection data | Reports, "Missed collections"; EMI Collection, "Overdue" |
| CSV download | CSV button beside Excel and PDF on every list that had them, and on all reports |
| Report module | Reports: 22 reports for admin, 19 to 21 for others, filtered by date, associate, product and batch |

## Refunds, in detail

1. **Request.** Press "Request refund" on the student's page, or "New refund request" under Refunds; give an amount and a reason. Only money received in the last 24 hours can be asked for. No money moves.
2. **Associate approval, then admin approval.** The student's associate approves first; an admin approves second. Either can reject with a reason. When the associate raises the request, that counts as their approval. A student with no active associate goes straight to the admin.
3. **Finance transfer.** Finance sends the money to the student, then presses "Record transfer" and enters the reference (UTR or note). Only then is the refund marked done: the student's paid amount, revenue and the associate's commission reduce. Finance can also send an approved request back, with a reason.
4. **After the 24 hours.** Only an admin can refund. On the student's page the admin sees "Can be refunded (after the window)", enters the amount and reason, and presses "Send to finance". That counts as the admin's approval and goes straight to finance. The list marks it "After the window". Associates and finance cannot do this, and the database refuses it too.
5. Everyone involved is notified at each step. The screens update by themselves. Reports has a "Refunds and approvals" report with who asked, who approved, who transferred, the reference and the after-window flag.
6. The 24 hours are counted from the payment time and judged when the request is made, so a slow approval cannot make a refund fail afterwards. Refunds that Razorpay itself reports are recorded automatically as before.

## What was tested

- 177 database checks on a copy of the whole database (discounts, batch moves, both approval levels, TDS, slips, bulk payouts, GST, KYC links, tools, dues, ledger, every report for every kind of user, who can and cannot see what).
- A separate test organisation, removed afterwards, was used in a real browser as associate, finance, admin, franchise owner, sub-franchise owner and tools department: every new screen, each refusal (too large a refund, a second request, a wrong IFSC, a wrong GSTIN, a fake image sent as a card), live refresh between screens, downloads (CSV, Excel, PDF, bill, slip), and phone-size screens. Afterwards 124 screens were opened for all six roles and 73 on the live site with no errors.
- Your real organisation's data was identical before and after.

## Also fixed along the way

- **Bank transfer could never be saved** as a payment method (the screens used a value the database refuses). Fixed everywhere and shown as "Bank transfer".
- **Associates could not upload Aadhaar or PAN files** (a storage permission mistake). Fixed. The masked PAN also showed the wrong characters.
- A follow-up set from the call screen was saved 5½ hours late; saving a follow-up from a lead showed an error although it had saved.
- Dates and times in activity notes are now Indian time.
- On phones: search is available, the header no longer crowds the page title, and some buttons that should hide on small screens now do.
- Unknown addresses show a "page not found" screen instead of a blank one.
- Receipt on a student's page now downloads like the one on the bill page.

## Questions for the client

1. Should the person who asked for a refund be barred from approving it (when an admin asks)?
2. Discounts: what should the rule be (who may give, how much, with what approval)? It stays switched off until decided.
3. TDS is a flat percentage of every payout. Should a higher rate apply when an associate has no PAN, or should TDS apply only above a yearly amount? Two earlier payouts were made before TDS existed, so they show TDS 0 and no PAN.
4. Should the admin's time limit for approving a refund request be set (it is optional and empty now), and should finance have a time limit to transfer?
5. Which GST rate, SAC code and state should be used, and are course fees GST-inclusive?

## Still open from earlier

The blockers in `production-readiness-2026-12-14.md` are unchanged: database backups are not switched on in Supabase, the shared Razorpay account, the unexplained "Zinmatt Leads" table, and the Android app being out of date. The access token and passwords shared in chat should be replaced.
