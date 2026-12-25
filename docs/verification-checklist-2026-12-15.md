# How to check the changes yourself

> **Updated 16 December 2026:** a refund now needs the associate's approval and then an admin's (section 2.2), associates have their own Refunds screen, and commission is shown product by product (section 2.8). All records were cleared that day, so create test data first (see the user guide, "Setting up before you start testing").

Site: https://zinmatt.aflix.co.in
Each check says **Where** to go, **Do** what, and **You should see**. Marks: **[READ ONLY]** creates nothing. **[CREATES]** leaves a permanent record in your real data (there is no delete for payments, refunds, payouts or GST bills).

## 0. Before you start

1. Open the site and press **Ctrl + F5** (hard refresh) so you get the newest version. On a phone, close the tab and open it again.
2. Sign in as the admin (`zinmatt@example.com`). Most checks can be done as admin alone. Checks marked *(finance)* or *(associate)* need that role's login.
3. Keep Excel or any spreadsheet app handy for the downloads.
4. If you do not want to create records in your live data, say so and I will set up a temporary separate test workspace with a login for every role, and delete it afterwards. That is the cleanest way to test refunds and payouts.

## 1. Proof the new version is live (2 minutes) [READ ONLY]

| # | Where | You should see |
|---|---|---|
| 1.1 | Admin left menu | **Associate Master** and **Refunds** are in the menu |
| 1.2 | Admin → **Settings** | A box called **Business, tax and money rules** with "Refund window (hours from the moment of payment)" showing **24**, "Standard TDS on commission (%)" showing **2**, and "Discounts after enrollment" showing **Off (to be decided)** |
| 1.3 | Admin → **Reports** | A "Report" drop-down with about 23 reports in groups (Students, Money, Commission, Business) |
| 1.4 | Any student's page | Buttons **Move batch**, **Request refund**, **KYC link**, **GST bill**, and a **Ledger** tab. There is **no Discount button** |

## 2. The changes from today's corrections

### 2.1 Refund window is 24 hours [READ ONLY]
- **Where:** Admin → Students → open any student who paid more than a day ago → **Request refund**.
- **You should see:** "Can be refunded (after the window)" with an amount, and a line saying you are refunding after the window. A normal associate sees "The refund window has closed… Only an admin can refund now" and the Send button stays grey.
- **Then press Cancel.** Nothing is created.

### 2.2 Refund goes associate, then admin, then finance [CREATES]
Use a payment recorded within the last 24 hours (for example a ₹1 test payment, reference "TEST").
1. *(admin)* Student page → **Request refund** → amount and reason → **Send for approval**. You should see "Sent to the associate for approval". The admin has no Approve button yet, only **Close**.
2. *(associate)* Left menu **Refunds** → tab **My approval** → **Approve**. You should see "Approved, sent to the admin".
3. *(admin)* **Refunds** → tab **Admin approval** → **Approve**. You should see "Approved, sent to finance". The paid amount has **not** changed yet.
4. *(finance, or admin)* **Refunds** → tab **To transfer** → **Record transfer**. Type a reference → **Mark transferred**.
5. **Now** the student's paid amount drops and the associate's commission reduces (student's **Ledger** tab, and the associate's Commission screen).
6. Shortcut to check: if the **associate** raises the request (**Refunds → New refund request**), it goes straight to the admin.
7. Stop points: finance cannot approve; nobody can approve in the associate's place; a second request for the same course is refused while one is open.

### 2.3 After the window, only the admin [CREATES]
- Student whose payment is older than 24 hours → *(admin)* **Request refund** → amount and reason → **Send to finance**. It goes straight to **Refunds → To transfer**, marked **After the window**. Finance records the transfer as in 2.2.
- *(associate or finance)* on the same screen: the Send button is grey. The database also refuses it.

### 2.4 TDS rate entry (admin)
- **Standard rate:** Admin → **Commission** → button **Commission rate** → box **TDS on commission** → type a rate → **Save TDS rate**. A rate above 30 is refused. Put it back to 2 if you were only testing.
- **One associate's own rate:** Admin → **Associate Master** → **Edit** on an associate → field **TDS rate (%) for this associate** (empty means the standard rate) → **Save**. The list then shows "TDS 10%" (or "standard TDS") on that associate.
- **Used on payouts:** Admin or Finance → **Commission** → **Transfer commission** → choose that associate → type an amount. The screen shows "Less TDS 10%" with the TDS amount and what to send. **Record payment** [CREATES] downloads a slip showing gross, TDS, net and the PAN.

### 2.5 TDS download [READ ONLY]
- **Where:** Admin/Finance → **Commission** → scroll to **Commission break-up and payouts** → tab **Payouts and slips**.
- **Do:** choose the period (All dates, This month, Last month, Custom range) → in the **TDS statement** box press **CSV**, **Excel** or **PDF**.
- **You should see in the file:** a section **Month-wise summary** (Month, Associate, ID, PAN, Payouts, Gross payout, TDS, Net payout) and a section **Payout-wise detail** (Associate, ID, PAN, Payout date, Gross payout, TDS rate %, TDS, Net payout, Slip, Mode, Reference), with totals.
- **Also:** Admin → **Reports** → "TDS - each payout" and "TDS - month by month". An associate sees their own on **Commission → Payouts and slips**.
- **Your real data:** two old payouts (CS-00001, CS-00002) show TDS 0 and no PAN because they were paid before TDS existed.

### 2.6 Discount is off [READ ONLY]
- Student page: no **Discount** button. Admin → Settings → "Discounts after enrollment" is **Off**. Setting it to **On** and saving makes the button appear; set it back to Off.

### 2.7 Due-collection pop-up for everyone [CREATES a plan you can remove]
- The pop-up opens only when something is due, and once a day per person per browser. Your real data has nothing due today, so create one: Student page (a student who still owes money) → tab **Payments** → **Set up EMI** → first due date **today** → save.
- Sign in as admin, finance and an associate (use a private/incognito window each time). Each should see **Collections due · 1** with the student, the amount, **Call**, **Remind**, **Record payment**, and **Past discussion** (earlier notes and follow-ups). Press **Close for today**; it stays closed after a refresh.
- **Clean up:** on the student's Payments tab press **Remove plan**.

### 2.8 Commission by product [READ ONLY]
- **Where:** *(associate)* Commission; *(admin, finance)* Commission, at the top, and again after opening one associate.
- **You should see:** every active product with its rate, payments, revenue, commission, paid and unpaid, and a total. CSV, Excel and PDF download the same figures.

## 3. The 15 December list (earlier today)

| Client request | Where | Do | You should see |
|---|---|---|---|
| Student wise data | Reports | "Student-wise" | One row per student: courses, fee, paid, refunded, balance, KYC |
| Batch wise data | Reports; Students screen | "Batch-wise", "Students in each batch"; filter **Batch** | Students grouped by batch |
| Batch timing wise | Reports; Students screen; Admin → Courses | "Batch timing-wise"; filter **Batch timing**; each batch has a **Timing** box | Groups like "7-9 PM" ("Not set" until filled) [Courses edit CREATES] |
| New payment, name pops up | Finance → **Manual Payments** → new | Search a student by name or phone | A card "**… is already enrolled**" and a drop-down "Which course is this payment for?" [saving CREATES] |
| Student payment ledger | Student page → **Ledger** tab | Open | Fee, discount, payments, refunds, running balance; CSV/Excel/PDF |
| Product wise | Reports | "Product-wise", "Commission by product" | One row per course |
| Business associate master | Admin/Finance → **Associate Master** | Open; **Give IDs to N** [CREATES] | ID, phone, PAN, bank, franchise, TDS rate |
| Commission break-up | **Commission** → "Break-up" tab | Open | Each payment with its commission and **Unpaid / Part paid / Paid** |
| Several payouts at once | **Commission** → **Pay several** | Tick associates, check amounts [CREATES] | One entry, one slip each, all or nothing |
| Commission slip | **Commission** → Payouts and slips → **Slip** | Press | A page with gross, TDS, net, PAN, bank, payments covered |
| Commission statement | **Statements** → **Commission statement** | Pick dates; Excel/PDF | Revenue, commission, TDS, paid, pending, bank details |
| KYC link | Student page → **KYC link** | **Create link**; open it in a private window | A page "Hi <name>, add your Aadhaar and PAN". Uploading stores real documents, so test on a test student |
| Batch transfer | Student page → **Move batch** | Choose another batch [CREATES] | Moved; Reports → "Batch transfers" lists it |
| Tools issuance | Finance → Tools Requests; Tools dept → Requests → **Issue tools** | Fill items and serial [CREATES] | Items and serial shown in the list and in Reports → "Tools issuance" |
| GST bill | Student page → **GST bill** | Needs business details first (Settings) | Bill numbered GST/2026-27/0001 with CGST+SGST (or IGST). **Do not issue test bills with made-up business details; bills are permanent.** |
| EMI collection | **EMI Collection** | Tabs Due Today / Upcoming / Overdue / Collected; **Collect** | Collect opens the payment with the instalment amount; CSV/Excel/PDF |
| Missed collections | Reports; EMI Collection → Overdue | "Missed collections" | Dues past their date, with days late and last note |
| CSV download | Any list that has Excel/PDF | Press **CSV** | A file that opens in Excel with names and ₹ amounts correct |
| Report module | **Reports** | Try several reports and the filters (date, associate, product, batch) | Rows change with the filters |

## 4. The 13 December list

1. **Payment records with their source:** Payments (and Statements → All activity) show a **Source** (Razorpay or Manual, with who recorded it).
2. **Dues / EMI:** student page → Payments tab → **Set up EMI** (the instalments must add up to the amount due; a wrong total is refused). A payment marks the first unpaid instalment paid.
3. **Course-wise commission %:** Admin → Commission → **Commission rate** → **Rate by course**.
4. **Commission for a custom period:** Statements → **Commission statement** → Date → **Custom range**.
5. **Excel/PDF with account details and TDS:** the same screen → Excel/PDF; the file has account number, IFSC, bank/UPI, PAN, and TDS columns.
6. **Transfer commission:** Commission → **Transfer commission** (partial or full; more than pending is refused) [CREATES].
7. **Refunds and payouts show in every panel:** Statements → All activity → "Type" filter: Payment / Refund / Commission paid. Compare the same student in the associate's and admin's panels.
8. **Real time:** open the same student in two windows (admin and associate). Record or refund in one; the other updates within a second or two without refreshing.

## 5. The 12 and 14 December items

1. **Same phone = same student:** Students → **Enroll Student** → type a phone number that already exists. You should see "This number already belongs to …. No second student will be created." (Press Cancel.)
2. **Refund reduces revenue, commission % unchanged:** after a refund (2.2), the associate's revenue falls by the amount, and the rate stays (for example 40%) with commission falling in proportion. See Commission and Statements.
3. **Fully refunded students stay listed, marked:** Students list → filter **Refund** → "Fully refunded"; the student shows a **Refunded** mark.
4. **Autofill shortcuts:** Create Bill → pick a student; Manual Payments → pick a student; Follow-up form → pick a student. Details fill in and stay editable.
5. **No commission hold:** commission is available to pay as soon as the payment is recorded; nothing is held.
6. **Proof for UPI / QR / bank payments:** student page → Payments → **Record payment** → mode **UPI / QR** shows **Payment proof (screenshot)**; Cash does not. After saving, Payments shows **View proof**; it cannot be changed or removed.
7. **Missing Razorpay payment:** Admin/Finance → **Payments** → box "**Find a missing Razorpay payment**": search by the payer's phone or the Razorpay payment id.
8. **Bank transfer now saves:** Record payment → mode **Bank Transfer** → saves and shows as "Bank transfer" (this failed before today).
9. **Associate Aadhaar/PAN file upload:** as an associate, KYC → pick a student → upload a file → **Save Aadhaar** works (this failed before today).
10. **Phone search:** on a phone, the header has a search icon; it opens full-screen search by name or phone.

## 6. If something does not match

Send me: which screen, which login (admin, finance, associate), what you pressed, what you expected, and a screenshot. I will check the live data and fix it.

## Notes
- Things you cannot see until data exists: the due pop-up, missed collections, "Part paid" commission lines, refunds in progress. Section 2.2 and 2.7 create them.
- The Android app has not been rebuilt, so it still has the old screens. Use the website to verify.
