/**
 * Drizzle schema definition for the radio_debug_log table
 *
 * Captures the full FromRadio / ToRadio / LogRecord debug stream from connected
 * Meshtastic radios (mirroring the native mobile app's Debug Panel).
 * Supports SQLite, PostgreSQL, and MySQL.
 */
import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';
import { pgTable, text as pgText, integer as pgInteger, real as pgReal, bigint as pgBigint, serial as pgSerial } from 'drizzle-orm/pg-core';
import { mysqlTable, varchar as myVarchar, text as myText, int as myInt, double as myDouble, bigint as myBigint, serial as mySerial } from 'drizzle-orm/mysql-core';

// SQLite schema
export const radioDebugLogSqlite = sqliteTable('radio_debug_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sourceId: text('sourceId'),
  timestamp: integer('timestamp').notNull(),
  direction: text('direction').notNull(), // 'rx' | 'tx'
  frame_type: text('frame_type').notNull(),
  level: integer('level'),
  level_name: text('level_name'),
  log_source: text('log_source'),
  from_radio_id: integer('from_radio_id'),
  portnum: integer('portnum'),
  portnum_name: text('portnum_name'),
  from_node: integer('from_node'),
  to_node: integer('to_node'),
  decrypt_status: text('decrypt_status'),
  air_kind: text('air_kind'),
  packet_id: integer('packet_id'),
  request_id: integer('request_id'),
  rx_snr: real('rx_snr'),
  rx_rssi: integer('rx_rssi'),
  hops_used: integer('hops_used'),
  debug_reason: text('debug_reason'),
  summary: text('summary').notNull(),
  details_json: text('details_json'),
  raw_hex: text('raw_hex'),
  created_at: integer('created_at'),
});

// PostgreSQL schema
export const radioDebugLogPostgres = pgTable('radio_debug_log', {
  id: pgSerial('id').primaryKey(),
  sourceId: pgText('sourceId'),
  timestamp: pgBigint('timestamp', { mode: 'number' }).notNull(),
  direction: pgText('direction').notNull(),
  frame_type: pgText('frame_type').notNull(),
  level: pgInteger('level'),
  level_name: pgText('level_name'),
  log_source: pgText('log_source'),
  from_radio_id: pgBigint('from_radio_id', { mode: 'number' }),
  portnum: pgInteger('portnum'),
  portnum_name: pgText('portnum_name'),
  from_node: pgBigint('from_node', { mode: 'number' }),
  to_node: pgBigint('to_node', { mode: 'number' }),
  decrypt_status: pgText('decrypt_status'),
  air_kind: pgText('air_kind'),
  packet_id: pgBigint('packet_id', { mode: 'number' }),
  request_id: pgBigint('request_id', { mode: 'number' }),
  rx_snr: pgReal('rx_snr'),
  rx_rssi: pgInteger('rx_rssi'),
  hops_used: pgInteger('hops_used'),
  debug_reason: pgText('debug_reason'),
  summary: pgText('summary').notNull(),
  details_json: pgText('details_json'),
  raw_hex: pgText('raw_hex'),
  created_at: pgBigint('created_at', { mode: 'number' }),
});

// MySQL schema
export const radioDebugLogMysql = mysqlTable('radio_debug_log', {
  id: mySerial('id').primaryKey(),
  sourceId: myVarchar('sourceId', { length: 64 }),
  timestamp: myBigint('timestamp', { mode: 'number' }).notNull(),
  direction: myVarchar('direction', { length: 8 }).notNull(),
  frame_type: myVarchar('frame_type', { length: 64 }).notNull(),
  level: myInt('level'),
  level_name: myVarchar('level_name', { length: 16 }),
  log_source: myVarchar('log_source', { length: 64 }),
  from_radio_id: myBigint('from_radio_id', { mode: 'number' }),
  portnum: myInt('portnum'),
  portnum_name: myVarchar('portnum_name', { length: 64 }),
  from_node: myBigint('from_node', { mode: 'number' }),
  to_node: myBigint('to_node', { mode: 'number' }),
  decrypt_status: myVarchar('decrypt_status', { length: 32 }),
  air_kind: myVarchar('air_kind', { length: 16 }),
  packet_id: myBigint('packet_id', { mode: 'number' }),
  request_id: myBigint('request_id', { mode: 'number' }),
  rx_snr: myDouble('rx_snr'),
  rx_rssi: myInt('rx_rssi'),
  hops_used: myInt('hops_used'),
  debug_reason: myVarchar('debug_reason', { length: 128 }),
  summary: myText('summary').notNull(),
  details_json: myText('details_json'),
  raw_hex: myText('raw_hex'),
  created_at: myBigint('created_at', { mode: 'number' }),
});

export type RadioDebugLogSqlite = typeof radioDebugLogSqlite.$inferSelect;
export type NewRadioDebugLogSqlite = typeof radioDebugLogSqlite.$inferInsert;
export type RadioDebugLogPostgres = typeof radioDebugLogPostgres.$inferSelect;
export type NewRadioDebugLogPostgres = typeof radioDebugLogPostgres.$inferInsert;
export type RadioDebugLogMysql = typeof radioDebugLogMysql.$inferSelect;
export type NewRadioDebugLogMysql = typeof radioDebugLogMysql.$inferInsert;
