import { sql } from 'drizzle-orm';
import { sqliteTable,text,integer,primaryKey,index,check } from 'drizzle-orm/sqlite-core';

export const book=sqliteTable('family_book',{
  id:integer('id').primaryKey(),revision:integer('revision').notNull(),content:text('content').notNull()
},t=>[check('single_family_book',sql`${t.id}=1`)]);
export const fact=sqliteTable('family_fact',{
  day:text('day').notNull(),key:text('key').notNull(),value:text('value').notNull()
},t=>[primaryKey({columns:[t.day,t.key]})]);
export const request=sqliteTable('family_request',{
  id:text('id').primaryKey(),day:text('day').notNull(),text:text('text').notNull(),
  confirmed:integer('confirmed').notNull().default(0),created:integer('created').notNull()
},t=>[index('family_request_day').on(t.day,t.created)]);
export const media=sqliteTable('family_media',{
  id:text('id').primaryKey(),day:text('day').notNull(),object_key:text('object_key').notNull(),
  mime:text('mime').notNull(),name:text('name').notNull(),size:integer('size').notNull(),
  author:text('author').notNull(),created:integer('created').notNull()
},t=>[index('family_media_day').on(t.day,t.created)]);
export const change=sqliteTable('family_change',{
  id:integer('id').primaryKey(),revision:integer('revision').notNull()
},t=>[check('single_family_change',sql`${t.id}=1`)]);
export const member=sqliteTable('family_member',{email:text('email').primaryKey()});
export const pushDevice=sqliteTable('family_push_device',{
  endpoint:text('endpoint').primaryKey(),
  user_id:text('user_id').notNull(),
  email:text('email').notNull().references(()=>member.email,{onDelete:'cascade'})
});
export const parentDevice=sqliteTable('family_parent_device',{
  endpoint:text('endpoint').primaryKey(),user_id:text('user_id').notNull(),email:text('email').notNull(),
  p256dh:text('p256dh').notNull(),auth:text('auth').notNull()
});
