CREATE TYPE "enum_leads_demoStatus" AS ENUM ('Not Started','Demo Scheduled','Demo Completed','Demo Cancelled','Doctor Interested','Doctor Not Interested','Sale Completed');
ALTER TABLE leads ALTER COLUMN "demoStatus" DROP DEFAULT, ALTER COLUMN "demoStatus" TYPE "enum_leads_demoStatus" USING "demoStatus"::"enum_leads_demoStatus",ALTER COLUMN "demoStatus" SET DEFAULT 'Not Started';
INSERT INTO leads ("doctorName","clinicName",phone,stage,"demoStatus","callStatus",notes,"demoNotes","nextFollowUp","followUpTime","demoTime","demoDate","createdAt","updatedAt")
SELECT 'Sample '||n,'Test clinic '||n,'900000'||lpad(n::text,4,'0'),
 CASE WHEN n<=72 THEN 'new' WHEN n<=90 THEN 'calling' WHEN n<=133 THEN 'demo' ELSE 'completed' END,
 (CASE WHEN n<=90 THEN 'Not Started' WHEN n<=121 THEN 'Demo Scheduled' WHEN n<=133 THEN 'Demo Completed' ELSE 'Sale Completed' END)::"enum_leads_demoStatus",
 CASE WHEN n<=72 THEN 'Pending' WHEN n<=75 THEN 'Interested' ELSE 'Legacy status' END,
 'Note '||n, 'Outcome '||n,'2026-10-30','1:30 PM',CASE WHEN n>90 THEN '29/10/2026 1:10 PM' END, NULL,now(),now()
FROM generate_series(1,136) n;
