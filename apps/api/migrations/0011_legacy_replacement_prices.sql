-- Legacy replacement values at Canadian single-spool prices from 0010.
-- Do not change the product, supplier URL, physical inventory or owner-entered prices.

-- PETG HF priced like PETG Basic.
UPDATE filament_products
SET retail_price_cad_cents = 2199, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE external_source = 'spoolmandb' AND manufacturer = 'Bambu Lab' AND format = 'spool'
  AND nominal_weight_g = 1000 AND retail_price_cad_cents IS NULL
  AND external_id IN (
    'bambulab_petg_hfblack_1000_175_n',
    'bambulab_petg_hfblue_1000_175_n',
    'bambulab_petg_hfcream_1000_175_n',
    'bambulab_petg_hfdarkgray_1000_175_n',
    'bambulab_petg_hfforestgreen_1000_175_n',
    'bambulab_petg_hfgray_1000_175_n',
    'bambulab_petg_hfgreen_1000_175_n',
    'bambulab_petg_hflakeblue_1000_175_n',
    'bambulab_petg_hflimegreen_1000_175_n',
    'bambulab_petg_hforange_1000_175_n',
    'bambulab_petg_hfpeanutbrown_1000_175_n',
    'bambulab_petg_hfred_1000_175_n',
    'bambulab_petg_hfwhite_1000_175_n',
    'bambulab_petg_hfyellow_1000_175_n'
  );

-- PLA Lite priced like PLA Basic.
UPDATE filament_products
SET retail_price_cad_cents = 2299, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE external_source = 'spoolmandb' AND manufacturer = 'Bambu Lab' AND format = 'spool'
  AND nominal_weight_g = 1000 AND retail_price_cad_cents IS NULL
  AND external_id IN (
    'bambulab_pla_liteblack_1000_175_n',
    'bambulab_pla_liteblue_1000_175_n',
    'bambulab_pla_litecyan_1000_175_n',
    'bambulab_pla_litegray_1000_175_n',
    'bambulab_pla_litered_1000_175_n',
    'bambulab_pla_litewhite_1000_175_n',
    'bambulab_pla_liteyellow_1000_175_n'
  );

-- Original PLA Silk priced like PLA Silk+.
UPDATE filament_products
SET retail_price_cad_cents = 2299, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE external_source = 'spoolmandb' AND manufacturer = 'Bambu Lab' AND format = 'spool'
  AND nominal_weight_g = 1000 AND retail_price_cad_cents IS NULL
  AND external_id IN (
    'bambulab_pla_silkblue_1000_175_n',
    'bambulab_pla_silkcopper_1000_175_n',
    'bambulab_pla_silkgold_1000_175_n',
    'bambulab_pla_silkgreen_1000_175_n',
    'bambulab_pla_silkpink_1000_175_n',
    'bambulab_pla_silkpurple_1000_175_n',
    'bambulab_pla_silksilver_1000_175_n',
    'bambulab_pla_silkwhite_1000_175_n'
  );

-- Original TPU priced like TPU 95A HF.
UPDATE filament_products
SET retail_price_cad_cents = 5399, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE external_source = 'spoolmandb' AND manufacturer = 'Bambu Lab' AND format = 'spool'
  AND nominal_weight_g = 1000 AND retail_price_cad_cents IS NULL
  AND external_id IN (
    'bambulab_tpu_black_1000_175_n',
    'bambulab_tpu_blue_1000_175_n',
    'bambulab_tpu_gray_1000_175_n',
    'bambulab_tpu_red_1000_175_n',
    'bambulab_tpu_white_1000_175_n',
    'bambulab_tpu_yellow_1000_175_n'
  );

-- Support for PA/PET priced like Support for PLA/PETG (price reference only).
UPDATE filament_products
SET retail_price_cad_cents = 4499, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE external_source = 'spoolmandb' AND manufacturer = 'Bambu Lab' AND format = 'spool'
  AND nominal_weight_g = 500 AND retail_price_cad_cents IS NULL
  AND external_id IN (
    'bambulab_pa_supportforpa/pet_500_175_n'
  );
