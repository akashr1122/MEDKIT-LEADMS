DO $$
BEGIN
 ASSERT (SELECT count(*) FROM leads l JOIN lead_statuses c ON c.id=l."callStatusId" AND c.name=l."callStatus" JOIN lead_statuses d ON d.id=l."demoStatusId" AND d.name=l."demoStatus" WHERE l.segment='clinic')=136;
 ASSERT (SELECT count(*) FROM lead_activities a JOIN leads l ON a."leadId"=l.id WHERE a.note IN (l.notes,l."demoNotes"))=272;
 ASSERT (SELECT count(*) FROM follow_ups WHERE "dueAt"='2026-10-30 08:00Z')=136;
 ASSERT (SELECT count(*) FROM demos WHERE "scheduledAt"='2026-10-29 07:40Z')=46;
END $$;
