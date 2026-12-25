-- ---------------------------------------------------------------------------
-- Phase 6 (Student Conversion + Central Razorpay Payment Foundation): enum
-- additions in their own dedicated migration first -- same lesson learned in
-- Phase 5 (migration 0045) -- a new enum value cannot be used in the same
-- transaction that adds it.
--
-- payment_method gains 'card' and 'razorpay' (the brief's RAZORPAY/CARD
-- options; CASH/EMI/MANUAL already map to the existing 'cash'/'manual_emi'
-- values -- 'manual_emi' already means "a manually recorded installment-style
-- payment", exactly what the brief's flexible EMI amounts need, so it is
-- reused rather than duplicated).
-- payment_transaction_status gains 'cancelled' (brief section 6:
-- RECORDED/PENDING/FAILED/REFUNDED/CANCELLED -- RECORDED already maps to the
-- existing 'paid' value).
-- ---------------------------------------------------------------------------

alter type payment_method add value 'card';
alter type payment_method add value 'razorpay';
alter type payment_transaction_status add value 'cancelled';
