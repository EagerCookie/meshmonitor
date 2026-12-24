/**
 * Migration 240: Add structured filterable columns to `radio_debug_log`.
 *
 * Adds `portnum`, `portnum_name`, `from_node`, `to_node`, and `decrypt_status`
 * so the Debug Stream can filter cleanly by packet type, node, and decryption
 * status across SQLite / PostgreSQL / MySQL without slow JSON LIKE scans.
 *
 * Idempotent across SQLite / PostgreSQL / MySQL.
 */
import type { Database } from 'better-sqlite3';
import { logger } from '../../utils/logger.js';
import {
  addColumnIfMissing,
  addColumnIfMissingPostgres,
  addColumnIfMissingMysql,
} from './helpers.js';

const LABEL = 'Migration 240';
const TABLE = 'radio_debug_log';

// ============ SQLite ============

export const migration = {
  up: (db: Database): void => {
    logger.info(`${LABEL} (SQLite): adding metadata columns to ${TABLE}...`);
    addColumnIfMissing(db, TABLE, 'portnum', 'portnum INTEGER');
    addColumnIfMissing(db, TABLE, 'portnum_name', 'portnum_name TEXT');
    addColumnIfMissing(db, TABLE, 'from_node', 'from_node INTEGER');
    addColumnIfMissing(db, TABLE, 'to_node', 'to_node INTEGER');
    addColumnIfMissing(db, TABLE, 'decrypt_status', 'decrypt_status TEXT');
  },

  down: (_db: Database): void => {
    logger.debug(`${LABEL} down: not implemented (column drops are destructive)`);
  },
};

// ============ PostgreSQL ============

export async function runMigration240Postgres(client: import('pg').PoolClient): Promise<void> {
  logger.info(`${LABEL} (PostgreSQL): adding metadata columns to ${TABLE}...`);
  await addColumnIfMissingPostgres(client, TABLE, 'portnum', 'portnum INTEGER');
  await addColumnIfMissingPostgres(client, TABLE, 'portnum_name', 'portnum_name TEXT');
  await addColumnIfMissingPostgres(client, TABLE, 'from_node', 'from_node BIGINT');
  await addColumnIfMissingPostgres(client, TABLE, 'to_node', 'to_node BIGINT');
  await addColumnIfMissingPostgres(client, TABLE, 'decrypt_status', 'decrypt_status TEXT');
}

// ============ MySQL ============

export async function runMigration240Mysql(pool: import('mysql2/promise').Pool): Promise<void> {
  logger.info(`${LABEL} (MySQL): adding metadata columns to ${TABLE}...`);
  await addColumnIfMissingMysql(pool, TABLE, 'portnum', 'portnum INT');
  await addColumnIfMissingMysql(pool, TABLE, 'portnum_name', 'portnum_name VARCHAR(64)');
  await addColumnIfMissingMysql(pool, TABLE, 'from_node', 'from_node BIGINT');
  await addColumnIfMissingMysql(pool, TABLE, 'to_node', 'to_node BIGINT');
  await addColumnIfMissingMysql(pool, TABLE, 'decrypt_status', 'decrypt_status VARCHAR(32)');
}
