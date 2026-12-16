ALTER TABLE leads ADD COLUMN segment text NOT NULL DEFAULT 'clinic',
 ADD COLUMN "customFields" jsonb NOT NULL DEFAULT '{}';
CREATE INDEX leads_segment ON leads(segment);

CREATE TABLE lead_statuses (
 id serial PRIMARY KEY, name varchar(255) NOT NULL, pipeline text NOT NULL CHECK (pipeline IN ('calling','demo')),
 "groupName" text NOT NULL DEFAULT 'Custom', color text NOT NULL DEFAULT '#64748b',
 "sortOrder" integer NOT NULL DEFAULT 1000, segment text,
 outcome text NOT NULL DEFAULT 'open' CHECK (outcome IN ('open','won','lost')),
 "requiresFollowUp" boolean NOT NULL DEFAULT false, "requiresNote" boolean NOT NULL DEFAULT false,
 "isSystem" boolean NOT NULL DEFAULT false, "isActive" boolean NOT NULL DEFAULT true,
 "createdById" integer REFERENCES users ON DELETE SET NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE(pipeline, name)
);
INSERT INTO lead_statuses (name,pipeline,"groupName",color,"sortOrder",outcome,"isSystem") VALUES
 ('Pending','calling','Uncontacted & Queue','#64748b',0,'open',true),
 ('No Response','calling','Uncontacted & Queue','#64748b',1,'open',true),
 ('Busy / Line Engaged','calling','Uncontacted & Queue','#64748b',2,'open',true),
 ('Switch Off / Unreachable','calling','Uncontacted & Queue','#64748b',3,'open',true),
 ('Invalid / Wrong Number','calling','Uncontacted & Queue','#64748b',4,'open',true),
 ('Spoke with Receptionist','calling','Clinic & Doctor Availability','#0284c7',5,'open',true),
 ('Doctor in OPD / Surgery','calling','Clinic & Doctor Availability','#0284c7',6,'open',true),
 ('Call Done','calling','Active Follow-up','#d97706',7,'open',true),
 ('Callback Requested','calling','Active Follow-up','#d97706',8,'open',true),
 ('Follow-up Required','calling','Active Follow-up','#d97706',9,'open',true),
 ('Interested','calling','Qualified & Progressing','#059669',10,'open',true),
 ('Demo Scheduled','calling','Qualified & Progressing','#059669',11,'open',true),
 ('Demo Completed','calling','Qualified & Progressing','#059669',12,'open',true),
 ('Proposal Sent','calling','Qualified & Progressing','#059669',13,'open',true),
 ('Converted / Won','calling','Qualified & Progressing','#059669',14,'won',true),
 ('Not Interested','calling','Disqualified / Closed','#dc2626',15,'lost',true),
 ('Using Competitor','calling','Disqualified / Closed','#dc2626',16,'lost',true),
 ('Clinic Closed / Retired','calling','Disqualified / Closed','#dc2626',17,'lost',true),
 ('Not Started','demo','Demo','#7c3aed',18,'open',true),
 ('Demo Scheduled','demo','Demo','#7c3aed',19,'open',true),
 ('Demo Completed','demo','Demo','#7c3aed',20,'open',true),
 ('Demo Cancelled','demo','Demo','#7c3aed',21,'open',true),
 ('Doctor Interested','demo','Demo','#7c3aed',22,'open',true),
 ('Doctor Not Interested','demo','Demo','#7c3aed',23,'lost',true),
 ('Sale Completed','demo','Demo','#7c3aed',24,'won',true),
 ('Rescheduled','demo','Demo','#7c3aed',25,'open',true),
 ('No-Show','demo','Demo','#7c3aed',26,'open',true),
 ('Proposal / Quotation Sent','demo','Demo','#7c3aed',27,'open',true),
 ('Negotiation','demo','Demo','#7c3aed',28,'open',true),
 ('Trial Started','demo','Demo','#7c3aed',29,'open',true);

-- Keep the old columns readable by existing clients while removing the demo enum restriction.
ALTER TABLE leads ALTER COLUMN "demoStatus" DROP DEFAULT,
 ALTER COLUMN "demoStatus" TYPE varchar(255) USING "demoStatus"::text,
 ALTER COLUMN "demoStatus" SET DEFAULT 'Not Started';
INSERT INTO lead_statuses (name,pipeline,"groupName")
 SELECT DISTINCT "callStatus",'calling','Imported' FROM leads WHERE "callStatus" IS NOT NULL
 UNION SELECT DISTINCT "demoStatus",'demo','Imported' FROM leads WHERE "demoStatus" IS NOT NULL
 ON CONFLICT DO NOTHING;
ALTER TABLE leads ADD COLUMN "callStatusId" integer REFERENCES lead_statuses,
 ADD COLUMN "demoStatusId" integer REFERENCES lead_statuses;

-- Includes bulk assignments and sheet imports as well as single-lead writes.
CREATE FUNCTION resolve_lead_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'INSERT' OR NEW."callStatus" IS DISTINCT FROM OLD."callStatus" OR NEW."callStatusId" IS NULL THEN
  SELECT id INTO STRICT NEW."callStatusId" FROM lead_statuses
   WHERE pipeline='calling' AND name=coalesce(NEW."callStatus",'Pending') AND "isActive";
 END IF;
 IF TG_OP = 'INSERT' OR NEW."demoStatus" IS DISTINCT FROM OLD."demoStatus" OR NEW."demoStatusId" IS NULL THEN
  SELECT id INTO STRICT NEW."demoStatusId" FROM lead_statuses
   WHERE pipeline='demo' AND name=coalesce(NEW."demoStatus",'Not Started') AND "isActive";
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER resolve_status BEFORE INSERT OR UPDATE ON leads
 FOR EACH ROW EXECUTE FUNCTION resolve_lead_status();
UPDATE leads SET "callStatus"=coalesce("callStatus",'Pending'), "demoStatus"=coalesce("demoStatus",'Not Started');
ALTER TABLE leads ALTER COLUMN "callStatusId" SET NOT NULL, ALTER COLUMN "demoStatusId" SET NOT NULL;
