-- Preserve the original system code for imports, reports and legacy API clients.
UPDATE lead_statuses SET "requiresFollowUp"=true
 WHERE pipeline='calling' AND code IN ('Callback Requested','Follow-up Required');
UPDATE lead_statuses SET name=CASE code
 WHEN 'Doctor Interested' THEN 'Decision-maker Interested'
 WHEN 'Doctor Not Interested' THEN 'Decision-maker Not Interested'
 WHEN 'Doctor in OPD / Surgery' THEN 'Decision-maker Unavailable'
 WHEN 'Clinic Closed / Retired' THEN 'Business Closed / Retired' END
 WHERE "isSystem" AND name=code AND code IN ('Doctor Interested','Doctor Not Interested','Doctor in OPD / Surgery','Clinic Closed / Retired')
 AND NOT EXISTS(SELECT 1 FROM lead_statuses WHERE name IN ('Decision-maker Interested','Decision-maker Not Interested','Decision-maker Unavailable','Business Closed / Retired'));
UPDATE leads l SET "demoStatus"=d.name,"callStatus"=c.name
 FROM lead_statuses d,lead_statuses c
 WHERE l."demoStatusId"=d.id AND l."callStatusId"=c.id AND (l."demoStatus"<>d.name OR l."callStatus"<>c.name);
CREATE INDEX demo_external_time ON leads("bookedAt") WHERE segment='website' AND "firstCalledAt" IS NULL;
CREATE INDEX lead_caller ON leads("assignedCallingAgentId");
CREATE INDEX lead_demonstrator ON leads("assignedDemoAgentId");
