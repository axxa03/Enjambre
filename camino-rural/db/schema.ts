import {sqliteTable,text,integer,index} from 'drizzle-orm/sqlite-core';
export const notices=sqliteTable('notices',{
  id:text('id').primaryKey(), owner:text('owner').notNull(), kind:text('kind').notNull(),
  origin:text('origin').notNull(), destination:text('destination').notNull(),
  starts:integer('starts').notNull(), ends:integer('ends').notNull(),
  kg:integer('kg',{mode:'number'}).notNull(), detail:text('detail').notNull()
}, t=>[index('notice_candidates').on(t.kind,t.origin,t.destination,t.ends)]);

export const chatTurns=sqliteTable('chat_turns',{
  turnId:integer('turn_id').primaryKey({autoIncrement:true}),
  conversation:text('conversation').notNull(), ownerHash:text('owner_hash').notNull(),
  createdAt:integer('created_at').notNull(), model:text('model').notNull(),
  promptVersion:text('prompt_version').notNull(), userText:text('user_text').notNull(),
  reply:text('reply'), status:integer('status').notNull(), contextCount:integer('context_count').notNull()
},t=>[index('chat_history').on(t.ownerHash,t.conversation,t.turnId)]);
