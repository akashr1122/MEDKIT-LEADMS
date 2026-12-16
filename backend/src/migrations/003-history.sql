ALTER TABLE users ADD COLUMN segments text[] NOT NULL DEFAULT '{}',
 ADD COLUMN "autoAssign" boolean NOT NULL DEFAULT false;
ALTER TABLE lead_statuses ADD COLUMN code text;
UPDATE lead_statuses SET code=name WHERE "isSystem";
CREATE UNIQUE INDEX status_code ON lead_statuses(pipeline,code);
CREATE UNIQUE INDEX status_sort ON lead_statuses(pipeline,"sortOrder",id);

ALTER TABLE leads
 ADD COLUMN "phoneNormalized" text,
 ADD COLUMN "alternatePhone" text, ADD COLUMN state text,
 ADD COLUMN priority text NOT NULL DEFAULT 'warm' CHECK (priority IN ('hot','warm','cold')),
 ADD COLUMN tags text[] NOT NULL DEFAULT '{}', ADD COLUMN "lostReason" text,
 ADD COLUMN "externalSource" text, ADD COLUMN "externalId" text,
 ADD UNIQUE ("externalSource","externalId"),
 ADD COLUMN "lastActivityAt" timestamptz, ADD COLUMN "nextFollowUpAt" timestamptz,
 ADD COLUMN "wonAt" timestamptz, ADD COLUMN "lostAt" timestamptz;
CREATE INDEX lead_phone ON leads("phoneNormalized");
CREATE INDEX lead_next ON leads("nextFollowUpAt");

CREATE TABLE lead_activities (
 id serial PRIMARY KEY, "leadId" int NOT NULL REFERENCES leads ON DELETE CASCADE,
 "userId" int REFERENCES users, type text NOT NULL, "fromValue" text, "toValue" text,
 note text, meta jsonb NOT NULL DEFAULT '{}', "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_lead ON lead_activities("leadId", "createdAt" DESC);
CREATE TABLE follow_ups (
 id serial PRIMARY KEY, "leadId" int NOT NULL REFERENCES leads ON DELETE CASCADE,
 "assignedToId" int REFERENCES users, type text NOT NULL CHECK(type IN ('call','whatsapp','email','demo','visit')),
 "dueAt" timestamptz NOT NULL, status text NOT NULL DEFAULT 'pending'
 CHECK (status IN ('pending','done','cancelled','missed','rescheduled')),
 "outcomeNote" text, "completedAt" timestamptz, "createdById" int REFERENCES users,
 "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pending_followup ON follow_ups("assignedToId","dueAt") WHERE status='pending';
CREATE INDEX follow_lead ON follow_ups("leadId");
CREATE TABLE demos (
 id serial PRIMARY KEY, "leadId" int NOT NULL REFERENCES leads ON DELETE CASCADE,
 "demoAgentId" int REFERENCES users, "scheduledAt" timestamptz,
 "durationMin" int NOT NULL DEFAULT 30, mode text NOT NULL DEFAULT 'online'
 CHECK(mode IN ('online','in_person','phone')), "meetingLink" text, address text,
 "statusId" int REFERENCES lead_statuses, "outcomeNote" text,
 "rescheduleCount" int NOT NULL DEFAULT 0, source text NOT NULL DEFAULT 'manual',
 "externalId" text UNIQUE, "legacyTime" text,
 "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX demo_lead ON demos("leadId");
CREATE INDEX demo_time ON demos("demoAgentId","scheduledAt");

CREATE FUNCTION lead_phone_normalized(raw text) RETURNS text IMMUTABLE LANGUAGE sql AS $$
 SELECT CASE WHEN n ~ '^[0-9]{10}$' THEN '+91'||n
 WHEN n ~ '^0[0-9]{10}$' THEN '+91'||right(n,10)
 WHEN n ~ '^(91[0-9]{10})$' OR (raw LIKE '+%' AND n ~ '^[1-9][0-9]{7,14}$') THEN '+'||n END
 FROM (SELECT regexp_replace(raw,'[^0-9]','','g') n) digits
$$;
-- Prefer explicit IDs. Keep the compatibility labels for old clients and imports.
CREATE OR REPLACE FUNCTION resolve_lead_status() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s lead_statuses;
BEGIN
 NEW."phoneNormalized"=lead_phone_normalized(NEW.phone);
 IF TG_OP='INSERT' OR NEW."callStatusId" IS DISTINCT FROM OLD."callStatusId" OR NEW."callStatus" IS DISTINCT FROM OLD."callStatus" THEN
  IF NEW."callStatusId" IS NOT NULL AND (TG_OP='INSERT' OR NEW."callStatusId" IS DISTINCT FROM OLD."callStatusId") THEN
   SELECT * INTO STRICT s FROM lead_statuses WHERE id=NEW."callStatusId" AND pipeline='calling';
  ELSE
   SELECT * INTO STRICT s FROM lead_statuses WHERE pipeline='calling' AND (name=NEW."callStatus" OR code=NEW."callStatus") ORDER BY (code=NEW."callStatus") DESC NULLS LAST LIMIT 1;
  END IF;
  NEW."callStatusId"=s.id; NEW."callStatus"=s.name;
 END IF;
 IF TG_OP='INSERT' OR NEW."demoStatusId" IS DISTINCT FROM OLD."demoStatusId" OR NEW."demoStatus" IS DISTINCT FROM OLD."demoStatus" THEN
  IF NEW."demoStatusId" IS NOT NULL AND (TG_OP='INSERT' OR NEW."demoStatusId" IS DISTINCT FROM OLD."demoStatusId") THEN
   SELECT * INTO STRICT s FROM lead_statuses WHERE id=NEW."demoStatusId" AND pipeline='demo';
  ELSE
   SELECT * INTO STRICT s FROM lead_statuses WHERE pipeline='demo' AND (name=NEW."demoStatus" OR code=NEW."demoStatus") ORDER BY (code=NEW."demoStatus") DESC NULLS LAST LIMIT 1;
  END IF;
  NEW."demoStatusId"=s.id; NEW."demoStatus"=s.name;
 END IF;
 RETURN NEW;
END $$;

SET LOCAL TIME ZONE 'Asia/Kolkata';
SET LOCAL DateStyle='ISO, DMY';
CREATE FUNCTION pg_temp.legacy_date(d date, t text) RETURNS timestamptz LANGUAGE plpgsql AS $$
BEGIN
 IF nullif(trim(t),'') IS NULL THEN RETURN d::timestamptz; END IF;
 IF t ~* '^\s*\d{1,2}:\d{2}' THEN RETURN (d + t::time) AT TIME ZONE 'Asia/Kolkata'; END IF;
 RETURN t::timestamptz;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_time_zone_displacement_value THEN
 RETURN d::timestamptz;
END $$;
UPDATE leads SET "lastActivityAt"="updatedAt",
 "nextFollowUpAt"=pg_temp.legacy_date("nextFollowUp","followUpTime"),
 "customFields"=jsonb_strip_nulls(jsonb_build_object('specialization',specialization)) || "customFields",
 "wonAt"=CASE WHEN stage='completed' OR "callStatus"='Converted / Won' OR "demoStatus"='Sale Completed' THEN "updatedAt" END,
 "lostAt"=CASE WHEN stage<>'completed' AND ("callStatus" IN ('Not Interested','Using Competitor','Clinic Closed / Retired') OR "demoStatus"='Doctor Not Interested') THEN "updatedAt" END;
INSERT INTO lead_activities ("leadId", type,note,meta,"createdAt")
 SELECT id,'imported',NULL,jsonb_build_object('followUpTime',"followUpTime",'demoTime',"demoTime"),"createdAt" FROM leads
 UNION ALL SELECT id,'note',notes,'{"pipeline":"calling"}',"updatedAt" FROM leads WHERE nullif(notes,'') IS NOT NULL
 UNION ALL SELECT id,'note',"demoNotes",'{"pipeline":"demo"}',"updatedAt" FROM leads WHERE nullif("demoNotes",'') IS NOT NULL;
INSERT INTO follow_ups ("leadId","assignedToId",type,"dueAt","createdAt")
 SELECT id,coalesce("assignedCallingAgentId","assignedDemoAgentId"),'call',"nextFollowUpAt","updatedAt" FROM leads WHERE "nextFollowUpAt" IS NOT NULL;
INSERT INTO demos ("leadId","demoAgentId","scheduledAt","legacyTime","statusId","outcomeNote","createdAt")
 SELECT id,"assignedDemoAgentId",pg_temp.legacy_date("demoDate","demoTime"),"demoTime","demoStatusId","demoNotes","updatedAt"
 FROM leads WHERE "demoDate" IS NOT NULL OR nullif("demoTime",'') IS NOT NULL;
CREATE FUNCTION activity_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE leads SET "lastActivityAt"=greatest("lastActivityAt",NEW."createdAt"),"updatedAt"=now() WHERE id=NEW."leadId";
 RETURN NEW;
END $$;
CREATE TRIGGER touch_activity AFTER INSERT ON lead_activities FOR EACH ROW EXECUTE FUNCTION activity_time();
CREATE FUNCTION follow_time() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE due timestamptz;
BEGIN
 SELECT min("dueAt") INTO due FROM follow_ups WHERE "leadId"=NEW."leadId" AND status='pending';
 UPDATE leads SET "nextFollowUpAt"=due, "nextFollowUp"=(due AT TIME ZONE 'Asia/Kolkata')::date,
 "followUpTime"=to_char(due AT TIME ZONE 'Asia/Kolkata','HH24:MI') WHERE id=NEW."leadId";
 RETURN NEW;
END $$;
CREATE TRIGGER touch_follow AFTER INSERT OR UPDATE ON follow_ups FOR EACH ROW EXECUTE FUNCTION follow_time();
