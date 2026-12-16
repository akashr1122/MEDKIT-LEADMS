-- Keep clinic as the stable segment key and retain the business subtype.
UPDATE leads SET "customFields" = jsonb_build_object('facilityType',segment) || "customFields", segment='clinic'
WHERE segment IN ('clinic','hospital');
UPDATE users SET segments=array_remove(segments,'hospital') ||
 CASE WHEN 'clinic'=ANY(segments) THEN '{}'::text[] ELSE ARRAY['clinic'] END
WHERE 'hospital'=ANY(segments);
UPDATE lead_statuses SET segment='clinic' WHERE segment='hospital';
UPDATE settings SET value=(
 SELECT (cfg || jsonb_build_object('segments',(
    SELECT jsonb_agg(CASE WHEN item->>'key'='clinic' THEN item||jsonb_build_object('label','Clinic & Hospital') ELSE item END ORDER BY idx)
    FROM jsonb_array_elements(cfg->'segments') WITH ORDINALITY s(item,idx) WHERE item->>'key'<>'hospital'
 ),'sheetSegment',CASE WHEN cfg->>'sheetSegment'='hospital' THEN 'clinic' ELSE cfg->>'sheetSegment' END))::text
 FROM (SELECT value::jsonb cfg) saved
), "updatedAt"=now() WHERE key='workspace';
