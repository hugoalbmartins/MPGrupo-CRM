/*
# Manual payment marks for sales and chargebacks

1. Purpose
- Allow admins/BO to mark sales as paid to the partner manually (without a
  commission report) and to mark chargebacks as already deducted from the
  partner manually. Both marks exclude the items from future commission
  reports ("autos").

2. Schema changes
- `sales.paid_to_partner` (boolean, default false): sale commission already
  paid to the partner outside a report.
- `sales.paid_to_partner_at` (timestamptz, nullable): when it was marked.
- `chargebacks.manually_settled` (boolean, default false): chargeback already
  deducted from the partner outside a report.
- `chargebacks.manually_settled_at` (timestamptz, nullable): when it was marked.

3. Security
- Grant UPDATE on the new columns to `anon` and `authenticated` (the app's
  existing RLS policies on sales/chargebacks still gate every write).
- No policy changes.

4. Notes
- Idempotent via IF NOT EXISTS.
*/

ALTER TABLE sales ADD COLUMN IF NOT EXISTS paid_to_partner boolean NOT NULL DEFAULT false;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS paid_to_partner_at timestamptz;
ALTER TABLE chargebacks ADD COLUMN IF NOT EXISTS manually_settled boolean NOT NULL DEFAULT false;
ALTER TABLE chargebacks ADD COLUMN IF NOT EXISTS manually_settled_at timestamptz;

GRANT UPDATE (paid_to_partner, paid_to_partner_at) ON sales TO anon, authenticated;
GRANT UPDATE (manually_settled, manually_settled_at) ON chargebacks TO anon, authenticated;
GRANT SELECT (paid_to_partner, paid_to_partner_at) ON sales TO anon, authenticated;
GRANT SELECT (manually_settled, manually_settled_at) ON chargebacks TO anon, authenticated;
