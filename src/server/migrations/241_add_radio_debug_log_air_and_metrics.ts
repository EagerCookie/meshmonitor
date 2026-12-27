/**
 * Migration 241: Add air-origin classification, RF metrics, and correlation IDs
 * to `radio_debug_log`, plus idempotent backfill from `details_json`.
 *
 * Adds: `air_kind`, `packet_id`, `request_id`, `rx_snr`, `rx_rssi`,
 * `hops_used`, and `debug_reason` across SQLite / PostgreSQL / MySQL.
 */
import type { Database } from 'better-sqlite3';
import { logger } from '../../utils/logger.js';
import {
  addColumnIfMissing,
  addColumnIfMissingPostgres,
  addColumnIfMissingMysql,
  createIndexIfMissingMysql,
} from './helpers.js';

const LABEL = 'Migration 241';
const TABLE = 'radio_debug_log';

interface BackfillRow {
  id: number;
  direction: string;
  frame_type: string;
  from_node: number | null;
  to_node: number | null;
  details_json: string | null;
}

interface BackfillUpdate {
  id: number;
  air_kind: string;
  packet_id: number | null;
  request_id: number | null;
  rx_snr: number | null;
  rx_rssi: number | null;
  hops_used: number | null;
  debug_reason: string | null;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function finiteNum(v: unknown): number | null {
  if (typeof v !== 'number' && typeof v !== 'bigint') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function classifyBackfillRow(row: BackfillRow): BackfillUpdate {
  let details: Record<string, unknown> | null = null;
  if (row.details_json) {
    try {
      details = asObj(JSON.parse(row.details_json));
    } catch {
      details = null;
    }
  }

  let packet_id = finiteNum(details?.packet_id ?? details?.packetId);
  let request_id = finiteNum(details?.request_id);
  const reply_id = finiteNum(details?.reply_id);
  if (request_id == null && reply_id != null) {
    request_id = reply_id;
  }

  const radio = asObj(details?.radio);
  const rx_snr = finiteNum(radio?.rx_snr ?? details?.rxSnr);
  const rx_rssi = finiteNum(radio?.rx_rssi ?? details?.rxRssi);
  const hopStart = finiteNum(radio?.hop_start ?? details?.hopStart);
  const hopLimit = finiteNum(radio?.hop_limit ?? details?.hopLimit);
  const hops_used = hopStart != null && hopLimit != null && hopStart >= hopLimit
    ? hopStart - hopLimit
    : null;

  const reasonsArr = Array.isArray(details?.debug_reasons)
    ? details.debug_reasons.filter((r): r is string => typeof r === 'string' && r.length > 0)
    : [];
  const debug_reason = reasonsArr.length > 0 ? reasonsArr.join(',').slice(0, 128) : null;

  if (row.frame_type === 'queueStatus' && packet_id == null) {
    packet_id = finiteNum(details?.meshPacketId);
  }

  let air_kind = 'local';
  if (row.frame_type === 'meshPacket') {
    const viaMqtt = radio?.via_mqtt === true || details?.viaMqtt === true || radio?.transport === 'MQTT';
    if (reasonsArr.includes('nodedb_replay')) {
      air_kind = 'replay';
    } else if (reasonsArr.includes('local_admin_routing') || reasonsArr.includes('phantom_internal')) {
      air_kind = 'local';
    } else if (row.direction === 'tx') {
      air_kind = 'air_tx';
    } else if (viaMqtt) {
      air_kind = 'mqtt';
    } else {
      air_kind = 'air_rx';
    }
  } else if (row.frame_type === 'toRadio') {
    const label = typeof details?.label === 'string' ? details.label : '';
    const hasDestination = details?.to != null || details?.destination != null || details?.packet != null;
    const isSelfOnly =
      label === 'LocalAdminPacket' ||
      (row.from_node != null && row.to_node != null && row.from_node === row.to_node) ||
      reasonsArr.includes('virtual_node_local_tx');
    if (hasDestination && !isSelfOnly) {
      air_kind = 'air_tx';
    }
  } else if (row.frame_type === 'mqttClientProxyMessage') {
    air_kind = 'mqtt';
  }

  return {
    id: row.id,
    air_kind,
    packet_id,
    request_id,
    rx_snr,
    rx_rssi: rx_rssi != null ? Math.round(rx_rssi) : null,
    hops_used,
    debug_reason,
  };
}

// ============ SQLite ============

export const migration = {
  up: (db: Database): void => {
    logger.info(`${LABEL} (SQLite): adding air_kind & metrics columns to ${TABLE}...`);
    addColumnIfMissing(db, TABLE, 'air_kind', 'air_kind TEXT');
    addColumnIfMissing(db, TABLE, 'packet_id', 'packet_id INTEGER');
    addColumnIfMissing(db, TABLE, 'request_id', 'request_id INTEGER');
    addColumnIfMissing(db, TABLE, 'rx_snr', 'rx_snr REAL');
    addColumnIfMissing(db, TABLE, 'rx_rssi', 'rx_rssi INTEGER');
    addColumnIfMissing(db, TABLE, 'hops_used', 'hops_used INTEGER');
    addColumnIfMissing(db, TABLE, 'debug_reason', 'debug_reason TEXT');

    db.exec(`CREATE INDEX IF NOT EXISTS idx_radio_debug_log_air_kind ON ${TABLE}(air_kind, timestamp)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_radio_debug_log_packet_id ON ${TABLE}(packet_id)`);

    const rows = db
      .prepare(`SELECT id, direction, frame_type, from_node, to_node, details_json FROM ${TABLE} WHERE air_kind IS NULL`)
      .all() as BackfillRow[];
    if (rows.length > 0) {
      const stmt = db.prepare(`
        UPDATE ${TABLE}
        SET air_kind = @air_kind,
            packet_id = @packet_id,
            request_id = @request_id,
            rx_snr = @rx_snr,
            rx_rssi = @rx_rssi,
            hops_used = @hops_used,
            debug_reason = @debug_reason
        WHERE id = @id
      `);
      const applyAll = db.transaction((items: BackfillRow[]) => {
        for (const r of items) {
          stmt.run(classifyBackfillRow(r));
        }
      });
      applyAll(rows);
      logger.info(`${LABEL} (SQLite): backfilled ${rows.length} existing rows`);
    }
  },

  down: (_db: Database): void => {
    logger.debug(`${LABEL} down: not implemented (column drops are destructive)`);
  },
};

// ============ PostgreSQL ============

export async function runMigration241Postgres(client: import('pg').PoolClient): Promise<void> {
  logger.info(`${LABEL} (PostgreSQL): adding air_kind & metrics columns to ${TABLE}...`);
  await addColumnIfMissingPostgres(client, TABLE, 'air_kind', 'air_kind TEXT');
  await addColumnIfMissingPostgres(client, TABLE, 'packet_id', 'packet_id BIGINT');
  await addColumnIfMissingPostgres(client, TABLE, 'request_id', 'request_id BIGINT');
  await addColumnIfMissingPostgres(client, TABLE, 'rx_snr', 'rx_snr REAL');
  await addColumnIfMissingPostgres(client, TABLE, 'rx_rssi', 'rx_rssi INTEGER');
  await addColumnIfMissingPostgres(client, TABLE, 'hops_used', 'hops_used INTEGER');
  await addColumnIfMissingPostgres(client, TABLE, 'debug_reason', 'debug_reason TEXT');

  await client.query(`CREATE INDEX IF NOT EXISTS idx_radio_debug_log_air_kind ON ${TABLE}(air_kind, timestamp)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_radio_debug_log_packet_id ON ${TABLE}(packet_id)`);

  const res = await client.query<BackfillRow>(
    `SELECT id, direction, frame_type, from_node, to_node, details_json FROM ${TABLE} WHERE air_kind IS NULL`
  );
  for (const r of res.rows) {
    const u = classifyBackfillRow(r);
    await client.query(
      `UPDATE ${TABLE} SET air_kind=$1, packet_id=$2, request_id=$3, rx_snr=$4, rx_rssi=$5, hops_used=$6, debug_reason=$7 WHERE id=$8`,
      [u.air_kind, u.packet_id, u.request_id, u.rx_snr, u.rx_rssi, u.hops_used, u.debug_reason, u.id]
    );
  }
}

// ============ MySQL ============

export async function runMigration241Mysql(pool: import('mysql2/promise').Pool): Promise<void> {
  logger.info(`${LABEL} (MySQL): adding air_kind & metrics columns to ${TABLE}...`);
  await addColumnIfMissingMysql(pool, TABLE, 'air_kind', 'air_kind VARCHAR(16)');
  await addColumnIfMissingMysql(pool, TABLE, 'packet_id', 'packet_id BIGINT');
  await addColumnIfMissingMysql(pool, TABLE, 'request_id', 'request_id BIGINT');
  await addColumnIfMissingMysql(pool, TABLE, 'rx_snr', 'rx_snr DOUBLE');
  await addColumnIfMissingMysql(pool, TABLE, 'rx_rssi', 'rx_rssi INT');
  await addColumnIfMissingMysql(pool, TABLE, 'hops_used', 'hops_used INT');
  await addColumnIfMissingMysql(pool, TABLE, 'debug_reason', 'debug_reason VARCHAR(128)');

  await createIndexIfMissingMysql(pool, TABLE, 'idx_radio_debug_log_air_kind', '(air_kind, timestamp)');
  await createIndexIfMissingMysql(pool, TABLE, 'idx_radio_debug_log_packet_id', '(packet_id)');

  const [rows] = await pool.query(
    `SELECT id, direction, frame_type, from_node, to_node, details_json FROM ${TABLE} WHERE air_kind IS NULL`
  );
  for (const r of rows as BackfillRow[]) {
    const u = classifyBackfillRow(r);
    await pool.query(
      `UPDATE ${TABLE} SET air_kind=?, packet_id=?, request_id=?, rx_snr=?, rx_rssi=?, hops_used=?, debug_reason=? WHERE id=?`,
      [u.air_kind, u.packet_id, u.request_id, u.rx_snr, u.rx_rssi, u.hops_used, u.debug_reason, u.id]
    );
  }
}
