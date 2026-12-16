-- Keep the entered number for display. Match Indian national, trunk and international forms.
CREATE OR REPLACE FUNCTION lead_phone_normalized(raw text) RETURNS text IMMUTABLE LANGUAGE sql AS $$
  SELECT CASE
    WHEN n ~ '^(0091|91)0?[0-9]{10}$' THEN '+91'||right(n,10)
    WHEN trim(raw) LIKE '+%' AND n ~ '^[1-9][0-9]{7,14}$' THEN '+'||n
    WHEN n ~ '^0?[0-9]{10}$' THEN '+91'||right(n,10)
  END
  FROM (SELECT regexp_replace(raw,'[^0-9]','','g') n) digits
$$;
UPDATE leads SET "phoneNormalized"=lead_phone_normalized(phone)
WHERE "phoneNormalized" IS DISTINCT FROM lead_phone_normalized(phone);
