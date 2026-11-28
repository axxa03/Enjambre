CREATE TABLE notices (id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, kind TEXT NOT NULL, origin TEXT NOT NULL, destination TEXT NOT NULL, starts INTEGER NOT NULL, ends INTEGER NOT NULL, kg INTEGER NOT NULL, detail TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX notice_candidates ON notices(kind,origin,destination,ends);
