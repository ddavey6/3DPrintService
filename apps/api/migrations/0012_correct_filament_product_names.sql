-- Correct owner catalogue labels. Keep original identities, stock and quote history.
-- Unstocked obsolete/duplicate variants remain in admin history but are not selectable publicly.
UPDATE filament_products
SET is_active=0, special_orderable=0, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer='Bambu Lab' AND external_source='spoolmandb'
  AND external_id IN (
    'bambulab_pla_liteblack_1000_175_n',
    'bambulab_pla_liteblue_1000_175_n',
    'bambulab_pla_litecyan_1000_175_n',
    'bambulab_pla_litegray_1000_175_n',
    'bambulab_pla_litered_1000_175_n',
    'bambulab_pla_litewhite_1000_175_n',
    'bambulab_pla_liteyellow_1000_175_n',
    'bambulab_pla_silkblue_1000_175_n',
    'bambulab_pla_silkcopper_1000_175_n',
    'bambulab_pla_silkgold_1000_175_n',
    'bambulab_pla_silkgreen_1000_175_n',
    'bambulab_pla_silkpink_1000_175_n',
    'bambulab_pla_silkpurple_1000_175_n',
    'bambulab_pla_silksilver_1000_175_n',
    'bambulab_pla_silkwhite_1000_175_n',
    'bambulab_tpu_black_1000_175_n',
    'bambulab_tpu_blue_1000_175_n',
    'bambulab_tpu_gray_1000_175_n',
    'bambulab_tpu_red_1000_175_n',
    'bambulab_tpu_white_1000_175_n',
    'bambulab_tpu_yellow_1000_175_n',
    'bambulab_pa_supportforpa/pet_500_175_n',
    'bambulab_pla_supportforplawhite_500_175_n'
  )
  AND NOT EXISTS (SELECT 1 FROM spools s WHERE s.product_id=filament_products.id);

-- Source URLs identify the exact current product family; retain existing colour labels and SKU IDs.
UPDATE filament_products
SET product_name=CASE supplier_url
  WHEN 'https://ca.store.bambulab.com/products/pla-basic-filament' THEN 'PLA Basic'
  WHEN 'https://ca.store.bambulab.com/products/pla-silk-upgrade' THEN 'PLA Silk+'
  WHEN 'https://ca.store.bambulab.com/products/pla-silk-multi-color' THEN 'PLA Silk Multi-Color'
  WHEN 'https://ca.store.bambulab.com/products/pla-metal' THEN 'PLA Metal'
  WHEN 'https://ca.store.bambulab.com/products/pla-galaxy' THEN 'PLA Galaxy'
  WHEN 'https://ca.store.bambulab.com/products/tpu-for-ams' THEN 'TPU for AMS'
  WHEN 'https://ca.store.bambulab.com/products/tpu-95a-hf' THEN 'TPU 95A HF'
  WHEN 'https://ca.store.bambulab.com/products/support-for-abs' THEN 'Support for ABS'
  WHEN 'https://ca.store.bambulab.com/products/support-for-pla-petg' THEN 'Support for PLA/PETG'
END,
  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE manufacturer='Bambu Lab' AND external_source='spoolmandb'
  AND supplier_url IN (
    'https://ca.store.bambulab.com/products/pla-basic-filament',
    'https://ca.store.bambulab.com/products/pla-silk-upgrade',
    'https://ca.store.bambulab.com/products/pla-silk-multi-color',
    'https://ca.store.bambulab.com/products/pla-metal',
    'https://ca.store.bambulab.com/products/pla-galaxy',
    'https://ca.store.bambulab.com/products/tpu-for-ams',
    'https://ca.store.bambulab.com/products/tpu-95a-hf',
    'https://ca.store.bambulab.com/products/support-for-abs',
    'https://ca.store.bambulab.com/products/support-for-pla-petg'
  );
