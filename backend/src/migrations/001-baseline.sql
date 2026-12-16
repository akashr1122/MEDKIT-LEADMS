CREATE TABLE IF NOT EXISTS users (
 id serial PRIMARY KEY, name varchar(255) NOT NULL, email varchar(255) UNIQUE NOT NULL,
 password varchar(255) NOT NULL, role varchar(30) NOT NULL CHECK (role IN ('admin','calling_agent','demo_agent')),
 phone varchar(255), "isActive" boolean DEFAULT true,
 "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
 key varchar(255) PRIMARY KEY, value text, "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS leads (
 id serial PRIMARY KEY, "doctorName" varchar(255) NOT NULL, "clinicName" varchar(255),
 phone varchar(255), email varchar(255), city varchar(255), address text, specialization varchar(255),
 source varchar(255) DEFAULT 'manual', "needForClinic" text, "demoTime" varchar(255),
 stage varchar(30) DEFAULT 'new' CHECK (stage IN ('new','calling','demo','completed')),
 "callStatus" varchar(255) DEFAULT 'Pending', "demoStatus" varchar(255) DEFAULT 'Not Started',
 notes text, "demoNotes" text, "nextFollowUp" date, "followUpTime" varchar(255), "demoDate" date,
 "assignedCallingAgentId" integer REFERENCES users ON DELETE SET NULL,
 "assignedDemoAgentId" integer REFERENCES users ON DELETE SET NULL,
 sheet_row_id varchar(255) UNIQUE, "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
