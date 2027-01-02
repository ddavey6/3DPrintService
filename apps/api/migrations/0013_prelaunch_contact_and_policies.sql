-- Correct only known placeholder/default content; preserve owner customizations,
-- payment email, quote/payment records, and immutable acceptance snapshots.
UPDATE business_settings
SET settings_json = json_set(settings_json, '$.contactEmail', 'ddavey6@icloud.com')
WHERE json_extract(settings_json, '$.contactEmail') = 'quotes@example.invalid';

UPDATE business_settings
SET settings_json = json_set(settings_json,
  '$.policies', json((
    SELECT json_group_array(json(
      CASE json_extract(value, '$.slug')
        WHEN 'terms' THEN json_set(value, '$.content', replace(
          json_extract(value, '$.content'),
          'A binding quote is issued only after we review and slice your model in Bambu Studio.',
          'A binding quote is issued only after we review your model and confirm print data. We print customer-supplied models and do not offer custom 3D modelling or CAD design.'))
        WHEN 'deposits' THEN json_set(value, '$.content', replace(
          json_extract(value, '$.content'),
          'Custom CAD design requires 50%, and rush orders require 100%.',
          'Rush orders require 100%.'))
        ELSE value
      END))
    FROM json_each(settings_json, '$.policies')
  )))
WHERE json_type(settings_json, '$.policies') = 'array'
  AND (instr(settings_json, 'Custom CAD design requires 50%') > 0
       OR instr(settings_json, 'A binding quote is issued only after we review and slice your model in Bambu Studio.') > 0);
