/**
 * Migration 239: create `radio_debug_log` table.
 *
 * Stores the raw FromRadio / ToRadio / LogRecord debug console stream per
 * source when debug packet logging is enabled, giving visibility comparable
 * to the native Meshtastic mobile app's Debug Panel.
 *
 * Idempotent across SQLite / PostgreSQL / MySQL.
 */
import type { Database } from 'better-sqlite3';
import { logger } from '../../utils/logger.js';
import { createTableIfMissingMysql, createIndexIfMissingMysql } from './helpers.js';

const LABEL = 'Migration 239';
const TABLE = 'radio_debug_log';
const SOURCE_TS_INDEX = 'idx_radio_debug_log_source_timestamp';
const TS_INDEX = 'idx_radio_debug_log_timestamp';

// ============ SQLite ============

export const migration = {
  up: (db: Database): void => {
    logger.info(`${LABEL} (SQLite): creating ${TABLE}...`);

    db.exec(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sourceId TEXT,
        timestamp INTEGER NOT NULL,
        direction TEXT NOT NULL,
        frame_type TEXT NOT NULL,
        level INTEGER,
        level_name TEXT,
        log_source TEXT,
        from_radio_id INTEGER,
        summary TEXT NOT NULL,
        details_json TEXT,
        raw_hex TEXT,
        created_at INTEGER
      )
    `);

    db.exec(`CREATE INDEX IF NOT EXISTS ${SOURCE_TS_INDEX} ON ${TABLE}(sourceId, timestamp)`);
    db.exec(`CREATE INDEX IF NOT EXISTS ${TS_INDEX} ON ${TABLE}(timestamp)`);

    logger.info(`${LABEL} complete (SQLite)`);
  },

  down: (db: Database): void => {
    logger.info(`${LABEL} down (SQLite): dropping ${TABLE}`);
    db.exec(`DROP TABLE IF EXISTS ${TABLE}`);
  },
};

// ============ PostgreSQL ============

export async function runMigration239Postgres(client: import('pg').PoolClient): Promise<void> {
  logger.info(`${LABEL} (PostgreSQL): creating ${TABLE}...`);

  await client.query(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      id SERIAL PRIMARY KEY,
      "sourceId" TEXT,
      timestamp BIGINT NOT NULL,
      direction TEXT NOT NULL,
      frame_type TEXT NOT NULL,
      level INTEGER,
      level_name TEXT,
      log_source TEXT,
      from_radio_id BIGINT,
      summary TEXT NOT NULL,
      details_json TEXT,
      raw_hex TEXT,
      created_at BIGINT
    )
  `);

  await client.query(`CREATE INDEX IF NOT EXISTS ${SOURCE_TS_INDEX} ON ${TABLE}("sourceId", timestamp)`);
  await client.query(`CREATE INDEX IF NOT EXISTS ${TS_INDEX} ON ${TABLE}(timestamp)`);

  logger.info(`${LABEL} complete (PostgreSQL)`);
}

// ============ MySQL ============

export async function runMigration239Mysql(pool: import('mysql2/promise').Pool): Promise<void> {
  logger.info(`${LABEL} (MySQL): creating ${TABLE}...`);

  await createTableIfMissingMysql(pool, TABLE, `
    CREATE TABLE ${TABLE} (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sourceId VARCHAR(64),
      timestamp BIGINT NOT NULL,
      direction VARCHAR(8) NOT NULL,
      frame_type VARCHAR(64) NOT NULL,
      level INT,
      level_name VARCHAR(16),
      log_source VARCHAR(64),
      from_radio_id BIGINT,
      summary TEXT NOT NULL,
      details_json LONGTEXT,
      raw_hex LONGTEXT,
      created_at BIGINT
    )
  `);

  await createIndexIfMissingMysql(
    pool,
    TABLE,
    SOURCE_TS_INDEX,
    `CREATE INDEX ${SOURCE_TS_INDEX} ON ${TABLE}(sourceId, timestamp)`
  );
  await createIndexIfMissingMysql(
    pool,
    TABLE,
    TS_INDEX,
    `CREATE INDEX ${TS_INDEX} ON ${TABLE}(timestamp)`
  );

  logger.info(`${LABEL} complete (MySQL)`);
}
