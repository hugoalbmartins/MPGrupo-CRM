/*
# Include power_value in the commission configurations unique index

1. Problem
- When saving energy operator commission configurations in "by power" mode
  (tier_mode = 'by_power'), two configurations that differ only in the
  contracted power value (e.g. 7.35 kW vs 10.35 kW) for the same
  operator/partner type/level/client type/service combination collided on the
  unique index `unique_commission_config_complete`, failing with:
  "duplicate key value violates unique constraint unique_commission_config_complete".

2. Root cause
- Migration 20260320210145 recreated the unique index to include
  `additional_service_name` but omitted `power_value`, which earlier migration
  20260218112317 had included.

3. Changes
- Drop and recreate the unique index `unique_commission_config_complete` with
  `COALESCE(power_value, '')` included, so configurations with different power
  values no longer collide while NULL power values still collapse to a single
  row per combination (backward compatible with non-power configs).

4. Security
- No RLS or grant changes; index-only change.
*/

DROP INDEX IF EXISTS unique_commission_config_complete;

CREATE UNIQUE INDEX unique_commission_config_complete ON commission_configurations (
  operator_id,
  partner_type,
  COALESCE(d2d_level, ''),
  COALESCE(rev_level::text, ''),
  client_type,
  service_type,
  tier_mode,
  min_sales,
  COALESCE(monthly_value_min, 0),
  COALESCE(monthly_value_max, 0),
  COALESCE(activation_type, ''),
  COALESCE(refid_operation_type, ''),
  COALESCE(additional_service_name, ''),
  COALESCE(power_value::text, '')
);

COMMENT ON INDEX unique_commission_config_complete IS
'Unique index covering all configuration dimensions including additional_service_name and power_value. NULL values treated as empty string. Allows multiple additional services and power tiers per operator/partner/level/client combination.';
