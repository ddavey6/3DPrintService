-- Bambu Lab Canada, 2026-12-31. CAD regular prices for one spool, before sale or bulk discounts.
-- Only fill empty seeded prices. Preserve custom edits, physical spools and historical quotes.
-- Legacy PETG HF, PLA Lite, original Silk, generic TPU and Support for PA/PET require manual confirmation.

UPDATE filament_products
SET retail_price_cad_cents = 2299, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/abs-filament',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_abs_azure_1000_175_n',
    'bambulab_abs_bambugreen_1000_175_n',
    'bambulab_abs_beige_1000_175_n',
    'bambulab_abs_black_1000_175_n',
    'bambulab_abs_blue_1000_175_n',
    'bambulab_abs_lavender_1000_175_n',
    'bambulab_abs_mint_1000_175_n',
    'bambulab_abs_navyblue_1000_175_n',
    'bambulab_abs_olive_1000_175_n',
    'bambulab_abs_orange_1000_175_n',
    'bambulab_abs_purple_1000_175_n',
    'bambulab_abs_red_1000_175_n',
    'bambulab_abs_silver_1000_175_n',
    'bambulab_abs_tangerineyellow_1000_175_n',
    'bambulab_abs_white_1000_175_n',
    'bambulab_abs_yellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3899, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/abs-gf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_abs-gf_black_1000_175_n',
    'bambulab_abs-gf_blue_1000_175_n',
    'bambulab_abs-gf_gray_1000_175_n',
    'bambulab_abs-gf_green_1000_175_n',
    'bambulab_abs-gf_orange_1000_175_n',
    'bambulab_abs-gf_red_1000_175_n',
    'bambulab_abs-gf_white_1000_175_n',
    'bambulab_abs-gf_yellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 6399, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/asa-aero',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_asa_whiteaero_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3899, nominal_weight_g = 750,
    supplier_url = 'https://ca.store.bambulab.com/products/asa-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_asa-cf_black_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3899, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/asa-filament',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_asa_black_1000_175_n',
    'bambulab_asa_blue_1000_175_n',
    'bambulab_asa_gray_1000_175_n',
    'bambulab_asa_green_1000_175_n',
    'bambulab_asa_red_1000_175_n',
    'bambulab_asa_white_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 5499, nominal_weight_g = 500,
    supplier_url = 'https://ca.store.bambulab.com/products/pa6-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 500
  AND external_id IN (
    'bambulab_pa6-cf_black_500_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 10199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pa6-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pa6-cf_black_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 7699, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pa6-gf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pa6-gf_black_1000_175_n',
    'bambulab_pa6-gf_blue_1000_175_n',
    'bambulab_pa6-gf_brown_1000_175_n',
    'bambulab_pa6-gf_gray_1000_175_n',
    'bambulab_pa6-gf_lime_1000_175_n',
    'bambulab_pa6-gf_orange_1000_175_n',
    'bambulab_pa6-gf_white_1000_175_n',
    'bambulab_pa6-gf_yellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 6399, nominal_weight_g = 500,
    supplier_url = 'https://ca.store.bambulab.com/products/paht-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 500
  AND external_id IN (
    'bambulab_paht-cf_black_500_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 12099, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/paht-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_paht-cf_black_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 5099, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pc-filament',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pc_black_1000_175_n',
    'bambulab_pc_clearblack_1000_175_n',
    'bambulab_pc_transparent_1000_175_n',
    'bambulab_pc_white_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 6999, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pc-fr',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pc_frblack_1000_175_n',
    'bambulab_pc_frgrey_1000_175_n',
    'bambulab_pc_frwhite_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 5799, nominal_weight_g = 500,
    supplier_url = 'https://ca.store.bambulab.com/products/pet-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 500
  AND external_id IN (
    'bambulab_pet-cf_black_500_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 10899, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pet-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pet-cf_black_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/petg-basic',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_petg_black_1000_175_n',
    'bambulab_petg_blue_1000_175_n',
    'bambulab_petg_bluegray_1000_175_n',
    'bambulab_petg_brightgreen_1000_175_n',
    'bambulab_petg_clear_1000_175_n',
    'bambulab_petg_darkbeige_1000_175_n',
    'bambulab_petg_darkbrown_1000_175_n',
    'bambulab_petg_gold_1000_175_n',
    'bambulab_petg_gray_1000_175_n',
    'bambulab_petg_green_1000_175_n',
    'bambulab_petg_hotpink_1000_175_n',
    'bambulab_petg_lakeblue_1000_175_n',
    'bambulab_petg_limegreen_1000_175_n',
    'bambulab_petg_mistyblue_1000_175_n',
    'bambulab_petg_nature_1000_175_n',
    'bambulab_petg_navyblue_1000_175_n',
    'bambulab_petg_orange_1000_175_n',
    'bambulab_petg_pinegreen_1000_175_n',
    'bambulab_petg_purple_1000_175_n',
    'bambulab_petg_red_1000_175_n',
    'bambulab_petg_reflexblue_1000_175_n',
    'bambulab_petg_sunfloweryellow_1000_175_n',
    'bambulab_petg_white_1000_175_n',
    'bambulab_petg_yellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 4499, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/petg-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_petg-cf_black_1000_175_n',
    'bambulab_petg-cf_brickred_1000_175_n',
    'bambulab_petg-cf_indigueblue_1000_175_n',
    'bambulab_petg-cf_malachitegreen_1000_175_n',
    'bambulab_petg-cf_titangray_1000_175_n',
    'bambulab_petg-cf_violetpurple_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/petg-matte',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_petg_matteavocadogreen_1000_175_n',
    'bambulab_petg_mattebabyblue_1000_175_n',
    'bambulab_petg_matteblack_1000_175_n',
    'bambulab_petg_mattegray_1000_175_n',
    'bambulab_petg_mattelime_1000_175_n',
    'bambulab_petg_mattepink_1000_175_n',
    'bambulab_petg_matteviolet_1000_175_n',
    'bambulab_petg_mattewhite_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2299, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/petg-translucent',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_petg_translucentbrown_1000_175_n',
    'bambulab_petg_translucentgray_1000_175_n',
    'bambulab_petg_translucentlightblue_1000_175_n',
    'bambulab_petg_translucentolive_1000_175_n',
    'bambulab_petg_translucentorange_1000_175_n',
    'bambulab_petg_translucentpink_1000_175_n',
    'bambulab_petg_translucentpurple_1000_175_n',
    'bambulab_petg_translucentteal_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 5799, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-aero',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_aeroblack_1000_175_n',
    'bambulab_pla_aerogray_1000_175_n',
    'bambulab_pla_aerowhite_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2299, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-basic-filament',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_bambugreen_1000_175_n',
    'bambulab_pla_beige_1000_175_n',
    'bambulab_pla_black_1000_175_n',
    'bambulab_pla_blue_1000_175_n',
    'bambulab_pla_bluegray_1000_175_n',
    'bambulab_pla_brightgreen_1000_175_n',
    'bambulab_pla_bronze_1000_175_n',
    'bambulab_pla_brown_1000_175_n',
    'bambulab_pla_cobaltblue_1000_175_n',
    'bambulab_pla_cocoabrown_1000_175_n',
    'bambulab_pla_cyan_1000_175_n',
    'bambulab_pla_darkgray_1000_175_n',
    'bambulab_pla_gold_1000_175_n',
    'bambulab_pla_gray_1000_175_n',
    'bambulab_pla_hotpink_1000_175_n',
    'bambulab_pla_indigopurple_1000_175_n',
    'bambulab_pla_jadewhite_1000_175_n',
    'bambulab_pla_lightgray_1000_175_n',
    'bambulab_pla_magenta_1000_175_n',
    'bambulab_pla_maroonred_1000_175_n',
    'bambulab_pla_mistletoegreen_1000_175_n',
    'bambulab_pla_orange_1000_175_n',
    'bambulab_pla_pink_1000_175_n',
    'bambulab_pla_pumpkinorange_1000_175_n',
    'bambulab_pla_purple_1000_175_n',
    'bambulab_pla_red_1000_175_n',
    'bambulab_pla_silver_1000_175_n',
    'bambulab_pla_sunfloweryellow_1000_175_n',
    'bambulab_pla_turquoise_1000_175_n',
    'bambulab_pla_yellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-basic-gradient',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_arcticwhisper_1000_175_n',
    'bambulab_pla_blueberrybubblegum_1000_175_n',
    'bambulab_pla_cottoncandycloud_1000_175_n',
    'bambulab_pla_duskglare_1000_175_n',
    'bambulab_pla_mintlime_1000_175_n',
    'bambulab_pla_oceantomeadow_1000_175_n',
    'bambulab_pla_pinkcitrus_1000_175_n',
    'bambulab_pla_solarbreeze_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 4499, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla-cf_black_1000_175_n',
    'bambulab_pla-cf_burgundyred_1000_175_n',
    'bambulab_pla-cf_irispurple_1000_175_n',
    'bambulab_pla-cf_jeansblue_1000_175_n',
    'bambulab_pla-cf_lavagray_1000_175_n',
    'bambulab_pla-cf_matchagreen_1000_175_n',
    'bambulab_pla-cf_royalblue_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-galaxy',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_browngalaxy_1000_175_n',
    'bambulab_pla_greengalaxy_1000_175_n',
    'bambulab_pla_nebulaegalaxy_1000_175_n',
    'bambulab_pla_purplegalaxy_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-glow',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_glowblue_1000_175_n',
    'bambulab_pla_glowgreen_1000_175_n',
    'bambulab_pla_gloworange_1000_175_n',
    'bambulab_pla_glowpink_1000_175_n',
    'bambulab_pla_glowyellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-marble',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_redgranite_1000_175_n',
    'bambulab_pla_whitemarble_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2299, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-matte',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_matteapplegreen_1000_175_n',
    'bambulab_pla_matteashgray_1000_175_n',
    'bambulab_pla_mattebonewhite_1000_175_n',
    'bambulab_pla_mattecaramel_1000_175_n',
    'bambulab_pla_mattecharcoal_1000_175_n',
    'bambulab_pla_mattedarkblue_1000_175_n',
    'bambulab_pla_mattedarkbrown_1000_175_n',
    'bambulab_pla_mattedarkchocolate_1000_175_n',
    'bambulab_pla_mattedarkgreen_1000_175_n',
    'bambulab_pla_mattedarkred_1000_175_n',
    'bambulab_pla_mattedeserttan_1000_175_n',
    'bambulab_pla_mattegrassgreen_1000_175_n',
    'bambulab_pla_matteiceblue_1000_175_n',
    'bambulab_pla_matteivorywhite_1000_175_n',
    'bambulab_pla_mattelattebrown_1000_175_n',
    'bambulab_pla_mattelemonyellow_1000_175_n',
    'bambulab_pla_mattelilacpurple_1000_175_n',
    'bambulab_pla_mattemandarinorange_1000_175_n',
    'bambulab_pla_mattemarineblue_1000_175_n',
    'bambulab_pla_mattenardogray_1000_175_n',
    'bambulab_pla_matteplum_1000_175_n',
    'bambulab_pla_mattesakurapink_1000_175_n',
    'bambulab_pla_mattescarletred_1000_175_n',
    'bambulab_pla_matteskyblue_1000_175_n',
    'bambulab_pla_matteterracotta_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-metal',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_cobaltbluemetallic_1000_175_n',
    'bambulab_pla_copperbrownmetallic_1000_175_n',
    'bambulab_pla_iridiumgoldmetallic_1000_175_n',
    'bambulab_pla_irongraymetallic_1000_175_n',
    'bambulab_pla_oxidegreenmetallic_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2299, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-palette',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_palettecyan_1000_175_n',
    'bambulab_pla_palettekey_1000_175_n',
    'bambulab_pla_palettemagenta_1000_175_n',
    'bambulab_pla_palettewhite_1000_175_n',
    'bambulab_pla_paletteyellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2599, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-pure',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_pureabsoluteblack_1000_175_n',
    'bambulab_pla_pureapricot_1000_175_n',
    'bambulab_pla_purebabyblue_1000_175_n',
    'bambulab_pla_puremilkypink_1000_175_n',
    'bambulab_pla_purewhite_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-silk-multi-color',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_silkaurorapurple(blue-purple)_1000_175_n',
    'bambulab_pla_silkbluehawaii(blue-green)_1000_175_n',
    'bambulab_pla_silkdawnradiance_1000_175_n',
    'bambulab_pla_silkgildedrose(pink-gold)_1000_175_n',
    'bambulab_pla_silkmidnightblaze(blue-red)_1000_175_n',
    'bambulab_pla_silkmysticmagenta(green-purple)_1000_175_n',
    'bambulab_pla_silkneoncity(blue-magenta)_1000_175_n',
    'bambulab_pla_silkphantomblue(blue-black)_1000_175_n',
    'bambulab_pla_silksouthbeach_1000_175_n',
    'bambulab_pla_silkvelveteclipse(black-red)_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2299, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-silk-upgrade',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_silk+babyblue_1000_175_n',
    'bambulab_pla_silk+blue_1000_175_n',
    'bambulab_pla_silk+candygreen_1000_175_n',
    'bambulab_pla_silk+candyred_1000_175_n',
    'bambulab_pla_silk+champagne_1000_175_n',
    'bambulab_pla_silk+gold_1000_175_n',
    'bambulab_pla_silk+mint_1000_175_n',
    'bambulab_pla_silk+pink_1000_175_n',
    'bambulab_pla_silk+purple_1000_175_n',
    'bambulab_pla_silk+rosegold_1000_175_n',
    'bambulab_pla_silk+silver_1000_175_n',
    'bambulab_pla_silk+titangray_1000_175_n',
    'bambulab_pla_silk+white_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-sparkle',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_alpinegreensparkle_1000_175_n',
    'bambulab_pla_classicgoldsparkle_1000_175_n',
    'bambulab_pla_crimsonredsparkle_1000_175_n',
    'bambulab_pla_onyxblacksparkle_1000_175_n',
    'bambulab_pla_royalpurplesparkle_1000_175_n',
    'bambulab_pla_slategraysparkle_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3099, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-tough-upgrade',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_tough+black_1000_175_n',
    'bambulab_pla_tough+cyan_1000_175_n',
    'bambulab_pla_tough+gray_1000_175_n',
    'bambulab_pla_tough+orange_1000_175_n',
    'bambulab_pla_tough+silver_1000_175_n',
    'bambulab_pla_tough+white_1000_175_n',
    'bambulab_pla_tough+yellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2299, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-translucent',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla_translucentblue_1000_175_n',
    'bambulab_pla_translucentcherrypink_1000_175_n',
    'bambulab_pla_translucenticeblue_1000_175_n',
    'bambulab_pla_translucentlavender_1000_175_n',
    'bambulab_pla_translucentlightjade_1000_175_n',
    'bambulab_pla_translucentmellowyellow_1000_175_n',
    'bambulab_pla_translucentorange_1000_175_n',
    'bambulab_pla_translucentpurple_1000_175_n',
    'bambulab_pla_translucentred_1000_175_n',
    'bambulab_pla_translucentteal_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 3199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/pla-wood',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pla+wood_blackwalnut_1000_175_n',
    'bambulab_pla+wood_classicbirch_1000_175_n',
    'bambulab_pla+wood_claybrown_1000_175_n',
    'bambulab_pla+wood_ochreyellow_1000_175_n',
    'bambulab_pla+wood_rosewood_1000_175_n',
    'bambulab_pla+wood_whiteoak_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 16599, nominal_weight_g = 750,
    supplier_url = 'https://ca.store.bambulab.com/products/pps-cf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_pps-cf_black_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 5099, nominal_weight_g = 500,
    supplier_url = 'https://ca.store.bambulab.com/products/pva',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 500
  AND external_id IN (
    'bambulab_pva_clear_500_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 1999, nominal_weight_g = 500,
    supplier_url = 'https://ca.store.bambulab.com/products/support-for-abs',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 500
  AND external_id IN (
    'bambulab_abs_supportforabs_500_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 2999, nominal_weight_g = 500,
    supplier_url = 'https://ca.store.bambulab.com/products/support-for-pla-new',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 500
  AND external_id IN (
    'bambulab_pla_supportforplawhite_500_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 4499, nominal_weight_g = 500,
    supplier_url = 'https://ca.store.bambulab.com/products/support-for-pla-petg',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 500
  AND external_id IN (
    'bambulab_pla_supportforpla/petgblack_500_175_n',
    'bambulab_pla_supportforpla/petgnature_500_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 6199, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/tpu-75a-2-85mm',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_tpu-75a_black_1000_285_n',
    'bambulab_tpu-75a_cyan_1000_285_n',
    'bambulab_tpu-75a_darkgreen_1000_285_n',
    'bambulab_tpu-75a_darkivory_1000_285_n',
    'bambulab_tpu-75a_grassgreen_1000_285_n',
    'bambulab_tpu-75a_lemonyellow_1000_285_n',
    'bambulab_tpu-75a_mandarinorange_1000_285_n',
    'bambulab_tpu-75a_pink_1000_285_n',
    'bambulab_tpu-75a_purple_1000_285_n',
    'bambulab_tpu-75a_red_1000_285_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 5399, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/tpu-85a-tpu-90a',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_tpu-90a_black_1000_175_n',
    'bambulab_tpu-90a_cocoabrown_1000_175_n',
    'bambulab_tpu-90a_crystalblue_1000_175_n',
    'bambulab_tpu-90a_grapejelly_1000_175_n',
    'bambulab_tpu-90a_quicksilver_1000_175_n',
    'bambulab_tpu-90a_white_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 5799, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/tpu-85a-tpu-90a',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_tpu-85a_black_1000_175_n',
    'bambulab_tpu-85a_lightcyan_1000_175_n',
    'bambulab_tpu-85a_limegreen_1000_175_n',
    'bambulab_tpu-85a_neonorange_1000_175_n',
    'bambulab_tpu-85a_rosebeige(flesh)_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 7699, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/tpu-85a-tpu-90a',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_tpu-90a_blaze_1000_175_n',
    'bambulab_tpu-90a_frozen_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 5399, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/tpu-95a-hf',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_tpu-95a_hfblack_1000_175_n',
    'bambulab_tpu-95a_hfblue_1000_175_n',
    'bambulab_tpu-95a_hfgray_1000_175_n',
    'bambulab_tpu-95a_hfred_1000_175_n',
    'bambulab_tpu-95a_hfwhite_1000_175_n',
    'bambulab_tpu-95a_hfyellow_1000_175_n'
  );

UPDATE filament_products
SET retail_price_cad_cents = 4999, nominal_weight_g = 1000,
    supplier_url = 'https://ca.store.bambulab.com/products/tpu-for-ams',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer = 'Bambu Lab' AND format = 'spool' AND external_source = 'spoolmandb'
  AND retail_price_cad_cents IS NULL AND supplier_url = '' AND nominal_weight_g = 1000
  AND external_id IN (
    'bambulab_tpu_foramsblack_1000_175_n',
    'bambulab_tpu_foramsblue_1000_175_n',
    'bambulab_tpu_foramsgray_1000_175_n',
    'bambulab_tpu_foramsneongreen_1000_175_n',
    'bambulab_tpu_foramsred_1000_175_n',
    'bambulab_tpu_foramswhite_1000_175_n',
    'bambulab_tpu_foramsyellow_1000_175_n'
  );
