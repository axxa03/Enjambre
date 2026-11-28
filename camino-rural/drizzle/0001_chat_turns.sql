CREATE TABLE chat_turns (
  turn_id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation TEXT NOT NULL,
  owner_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  user_text TEXT NOT NULL,
  reply TEXT,
  status INTEGER NOT NULL,
  context_count INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX chat_history ON chat_turns(owner_hash,conversation,turn_id);
