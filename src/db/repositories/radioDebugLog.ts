/**
 * Radio Debug Log Repository
 *
 * Stores and queries the FromRadio / ToRadio / LogRecord debug console stream
 * per source. Supports SQLite, PostgreSQL, and MySQL through Drizzle ORM.
 */
import { asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { BaseRepository, DrizzleDatabase } from './base.js';
import { likeContains } from './likeSearch.js';
import { DatabaseType, DbRadioDebugLog } from '../types.js';
import { logger } from '../../utils/logger.js';

export type DebugDecryptStatusFilter = 'node' | 'server' | 'encrypted' | 'decoded' | 'tx';
export type DebugFrameCategory = 'packets' | 'firmware' | 'control' | 'tx';
export type DebugAirKindFilter = 'air_rx' | 'air_tx' | 'mqtt' | 'replay' | 'local' | 'airwaves' | 'issues';
export type DebugSortField =
  | 'timestamp'
  | 'air_kind'
  | 'level'
  | 'frame_type'
  | 'direction'
  | 'from_node'
  | 'portnum'
  | 'decrypt_status'
  | 'rx_snr'
  | 'rx_rssi'
  | 'hops_used'
  | 'packet_id';

export interface RadioDebugSummaryCounts {
  total: number;
  air_rx: number;
  air_tx: number;
  mqtt: number;
  replay: number;
  local: number;
  server_decrypted: number;
  encrypted: number;
  issues: number;
}

export interface RadioDebugLogFilterOptions {
  sourceId?: string;
  frame_type?: string;
  frame_category?: DebugFrameCategory;
  air_kind?: DebugAirKindFilter;
  direction?: 'rx' | 'tx';
  min_level?: number;
  log_source?: string;
  portnum?: number;
  node?: number;
  decrypt_status?: DebugDecryptStatusFilter;
  debug_reason?: string;
  correlate_id?: number;
  since?: number;
  until?: number;
  sort?: 'asc' | 'desc';
  sort_by?: DebugSortField;
  search?: string;
}

const SORTABLE_COLUMNS: Record<DebugSortField, { col: string; nullable: boolean }> = {
  timestamp: { col: 'timestamp', nullable: false },
  air_kind: { col: 'air_kind', nullable: true },
  level: { col: 'level', nullable: true },
  frame_type: { col: 'frame_type', nullable: false },
  direction: { col: 'direction', nullable: false },
  from_node: { col: 'from_node', nullable: true },
  portnum: { col: 'portnum', nullable: true },
  decrypt_status: { col: 'decrypt_status', nullable: true },
  rx_snr: { col: 'rx_snr', nullable: true },
  rx_rssi: { col: 'rx_rssi', nullable: true },
  hops_used: { col: 'hops_used', nullable: true },
  packet_id: { col: 'packet_id', nullable: true },
};

export class RadioDebugLogRepository extends BaseRepository {
  constructor(db: DrizzleDatabase, dbType: DatabaseType) {
    super(db, dbType);
  }

  private buildWhere(options: RadioDebugLogFilterOptions): SQL[] {
    const conditions: SQL[] = [];
    if (options.sourceId !== undefined) {
      conditions.push(sql`${sql.identifier('sourceId')} = ${options.sourceId}`);
    }
    if (options.frame_type) {
      conditions.push(sql`frame_type = ${options.frame_type}`);
    }
    if (options.frame_category) {
      if (options.frame_category === 'packets') {
        conditions.push(sql`frame_type = 'meshPacket'`);
      } else if (options.frame_category === 'firmware') {
        conditions.push(sql`frame_type = 'logRecord'`);
      } else if (options.frame_category === 'tx') {
        conditions.push(sql`direction = 'tx'`);
      } else if (options.frame_category === 'control') {
        conditions.push(sql`frame_type NOT IN ('meshPacket', 'logRecord')`);
      }
    }
    if (options.air_kind) {
      if (options.air_kind === 'airwaves') {
        conditions.push(sql`air_kind IN ('air_rx', 'air_tx')`);
      } else if (options.air_kind === 'issues') {
        conditions.push(sql`(level >= 30 OR decrypt_status = 'encrypted' OR frame_type IN ('clientNotification', 'rebooted') OR (portnum = 5 AND summary LIKE '%NAK%'))`);
      } else {
        conditions.push(sql`air_kind = ${options.air_kind}`);
      }
    }
    if (options.direction) {
      conditions.push(sql`direction = ${options.direction}`);
    }
    if (options.min_level !== undefined) {
      conditions.push(sql`level IS NOT NULL AND level >= ${options.min_level}`);
    }
    if (options.log_source) {
      conditions.push(likeContains([sql`log_source`], options.log_source, this.isPostgres()));
    }
    if (options.portnum !== undefined) {
      conditions.push(sql`portnum = ${options.portnum}`);
    }
    if (options.node !== undefined) {
      conditions.push(sql`(from_node = ${options.node} OR to_node = ${options.node})`);
    }
    if (options.decrypt_status) {
      if (options.decrypt_status === 'decoded') {
        conditions.push(sql`decrypt_status IN ('node', 'server')`);
      } else {
        conditions.push(sql`decrypt_status = ${options.decrypt_status}`);
      }
    }
    if (options.debug_reason) {
      conditions.push(likeContains([sql`debug_reason`], options.debug_reason, this.isPostgres()));
    }
    if (options.correlate_id !== undefined) {
      conditions.push(sql`(packet_id = ${options.correlate_id} OR request_id = ${options.correlate_id})`);
    }
    if (options.since !== undefined) {
      conditions.push(sql`timestamp >= ${options.since}`);
    }
    if (options.until !== undefined) {
      conditions.push(sql`timestamp <= ${options.until}`);
    }
    if (options.search !== undefined && options.search !== '') {
      conditions.push(
        likeContains(
          [sql`summary`, sql`details_json`, sql`log_source`, sql`portnum_name`, sql`debug_reason`],
          options.search,
          this.isPostgres()
        )
      );
    }
    return conditions;
  }

  private combineConditions(conditions: SQL[]): SQL {
    if (conditions.length === 0) return sql`1=1`;
    return conditions.reduce((acc, cond) => sql`${acc} AND ${cond}`);
  }

  private buildOrderClause(sortBy?: DebugSortField, sort?: 'asc' | 'desc'): SQL {
    const dir = sort === 'asc' ? 'ASC' : 'DESC';
    const field = sortBy && sortBy in SORTABLE_COLUMNS ? sortBy : 'timestamp';
    if (field === 'timestamp') {
      return dir === 'ASC'
        ? sql`ORDER BY timestamp ASC, id ASC`
        : sql`ORDER BY timestamp DESC, id DESC`;
    }
    const spec = SORTABLE_COLUMNS[field];
    const colSql = sql.raw(spec.col);
    const dirSql = sql.raw(dir);
    if (spec.nullable) {
      return sql`ORDER BY CASE WHEN ${colSql} IS NULL THEN 1 ELSE 0 END ASC, ${colSql} ${dirSql}, timestamp DESC, id DESC`;
    }
    return sql`ORDER BY ${colSql} ${dirSql}, timestamp DESC, id DESC`;
  }

  private normalizeRow(row: Record<string, unknown>): DbRadioDebugLog {
    return {
      id: row.id != null ? Number(row.id) : (row.id as number | undefined),
      sourceId: (row.sourceId ?? row.sourceid ?? null) as string | null,
      timestamp: Number(row.timestamp),
      direction: row.direction as 'rx' | 'tx',
      frame_type: String(row.frame_type),
      level: row.level != null ? Number(row.level) : null,
      level_name: (row.level_name ?? null) as string | null,
      log_source: (row.log_source ?? null) as string | null,
      from_radio_id: row.from_radio_id != null ? Number(row.from_radio_id) : null,
      portnum: row.portnum != null ? Number(row.portnum) : null,
      portnum_name: (row.portnum_name ?? null) as string | null,
      from_node: row.from_node != null ? Number(row.from_node) : null,
      to_node: row.to_node != null ? Number(row.to_node) : null,
      decrypt_status: (row.decrypt_status ?? null) as string | null,
      air_kind: (row.air_kind ?? null) as string | null,
      packet_id: row.packet_id != null ? Number(row.packet_id) : null,
      request_id: row.request_id != null ? Number(row.request_id) : null,
      rx_snr: row.rx_snr != null ? Number(row.rx_snr) : null,
      rx_rssi: row.rx_rssi != null ? Number(row.rx_rssi) : null,
      hops_used: row.hops_used != null ? Number(row.hops_used) : null,
      debug_reason: (row.debug_reason ?? null) as string | null,
      summary: String(row.summary),
      details_json: (row.details_json ?? null) as string | null,
      raw_hex: (row.raw_hex ?? null) as string | null,
      created_at: row.created_at != null ? Number(row.created_at) : null,
    };
  }

  async insertLog(entry: Omit<DbRadioDebugLog, 'id' | 'created_at'>): Promise<number> {
    const { radioDebugLog } = this.tables;
    try {
      await this.db.insert(radioDebugLog).values({
        sourceId: entry.sourceId ?? null,
        timestamp: entry.timestamp,
        direction: entry.direction,
        frame_type: entry.frame_type,
        level: entry.level ?? null,
        level_name: entry.level_name ?? null,
        log_source: entry.log_source ?? null,
        from_radio_id: entry.from_radio_id ?? null,
        portnum: entry.portnum ?? null,
        portnum_name: entry.portnum_name ?? null,
        from_node: entry.from_node ?? null,
        to_node: entry.to_node ?? null,
        decrypt_status: entry.decrypt_status ?? null,
        air_kind: entry.air_kind ?? null,
        packet_id: entry.packet_id ?? null,
        request_id: entry.request_id ?? null,
        rx_snr: entry.rx_snr ?? null,
        rx_rssi: entry.rx_rssi ?? null,
        hops_used: entry.hops_used ?? null,
        debug_reason: entry.debug_reason ?? null,
        summary: entry.summary,
        details_json: entry.details_json ?? null,
        raw_hex: entry.raw_hex ?? null,
        created_at: Date.now(),
      });
      return 0;
    } catch (error) {
      logger.error(`[RadioDebugLogRepository] Failed to insert debug log: ${error}`);
      return 0;
    }
  }

  async enforceMaxCount(maxCount: number): Promise<void> {
    try {
      const { radioDebugLog } = this.tables;
      const countResult = await this.db
        .select({ count: sql<number>`count(*)` })
        .from(radioDebugLog);
      const currentCount = Number(countResult[0]?.count ?? 0);

      if (currentCount > maxCount) {
        const deleteCount = currentCount - maxCount;
        const oldest = await this.db
          .select({ id: radioDebugLog.id })
          .from(radioDebugLog)
          .orderBy(asc(radioDebugLog.timestamp), asc(radioDebugLog.id))
          .limit(deleteCount);

        if (oldest.length > 0) {
          const ids = oldest.map((row: { id: number }) => row.id);
          await this.db.delete(radioDebugLog).where(inArray(radioDebugLog.id, ids));
        }
      }
    } catch (error) {
      logger.error('[RadioDebugLogRepository] Failed to enforce max count:', error);
    }
  }

  async getLogs(options: RadioDebugLogFilterOptions & { offset?: number; limit?: number }): Promise<DbRadioDebugLog[]> {
    const { offset = 0, limit = 200, sort, sort_by } = options;
    const whereClause = this.combineConditions(this.buildWhere(options));
    const orderClause = this.buildOrderClause(sort_by, sort);

    try {
      const rows = await this.executeQuery(sql`
        SELECT *
        FROM radio_debug_log
        WHERE ${whereClause}
        ${orderClause}
        LIMIT ${limit} OFFSET ${offset}
      `);
      return (rows as Record<string, unknown>[]).map((r) => this.normalizeRow(r));
    } catch (error) {
      logger.error('[RadioDebugLogRepository] Failed to get debug logs:', error);
      return [];
    }
  }

  async getLogCount(options: RadioDebugLogFilterOptions = {}): Promise<number> {
    const whereClause = this.combineConditions(this.buildWhere(options));
    try {
      const rows = await this.executeQuery(sql`
        SELECT COUNT(*) as count
        FROM radio_debug_log
        WHERE ${whereClause}
      `);
      return Number(rows[0]?.count ?? 0);
    } catch (error) {
      logger.error('[RadioDebugLogRepository] Failed to count debug logs:', error);
      return 0;
    }
  }

  async getSummaryCounts(sourceId?: string): Promise<RadioDebugSummaryCounts> {
    const whereClause = sourceId !== undefined
      ? sql`${sql.identifier('sourceId')} = ${sourceId}`
      : sql`1=1`;
    try {
      const rows = await this.executeQuery(sql`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN air_kind = 'air_rx' THEN 1 ELSE 0 END) as air_rx,
          SUM(CASE WHEN air_kind = 'air_tx' THEN 1 ELSE 0 END) as air_tx,
          SUM(CASE WHEN air_kind = 'mqtt' THEN 1 ELSE 0 END) as mqtt,
          SUM(CASE WHEN air_kind = 'replay' THEN 1 ELSE 0 END) as replay,
          SUM(CASE WHEN air_kind = 'local' THEN 1 ELSE 0 END) as local_count,
          SUM(CASE WHEN decrypt_status = 'server' THEN 1 ELSE 0 END) as server_decrypted,
          SUM(CASE WHEN decrypt_status = 'encrypted' THEN 1 ELSE 0 END) as encrypted,
          SUM(CASE WHEN (level >= 30 OR decrypt_status = 'encrypted' OR frame_type IN ('clientNotification', 'rebooted') OR (portnum = 5 AND summary LIKE '%NAK%')) THEN 1 ELSE 0 END) as issues
        FROM radio_debug_log
        WHERE ${whereClause}
      `);
      const row = (rows[0] ?? {}) as Record<string, unknown>;
      return {
        total: Number(row.total ?? 0),
        air_rx: Number(row.air_rx ?? 0),
        air_tx: Number(row.air_tx ?? 0),
        mqtt: Number(row.mqtt ?? 0),
        replay: Number(row.replay ?? 0),
        local: Number(row.local_count ?? 0),
        server_decrypted: Number(row.server_decrypted ?? 0),
        encrypted: Number(row.encrypted ?? 0),
        issues: Number(row.issues ?? 0),
      };
    } catch (error) {
      logger.error('[RadioDebugLogRepository] Failed to get summary counts:', error);
      return {
        total: 0,
        air_rx: 0,
        air_tx: 0,
        mqtt: 0,
        replay: 0,
        local: 0,
        server_decrypted: 0,
        encrypted: 0,
        issues: 0,
      };
    }
  }

  async getDistinctFrameTypes(sourceId?: string): Promise<string[]> {
    try {
      const whereClause = sourceId !== undefined
        ? sql`${sql.identifier('sourceId')} = ${sourceId}`
        : sql`1=1`;
      const rows = await this.executeQuery(sql`
        SELECT DISTINCT frame_type
        FROM radio_debug_log
        WHERE ${whereClause}
        ORDER BY frame_type ASC
      `);
      return (rows as Array<{ frame_type: unknown }>).map((r) => String(r.frame_type)).filter(Boolean);
    } catch (error) {
      logger.error('[RadioDebugLogRepository] Failed to get frame types:', error);
      return [];
    }
  }

  async clearLogs(sourceId?: string): Promise<number> {
    const { radioDebugLog } = this.tables;
    try {
      const results = sourceId
        ? await this.executeRun(this.db.delete(radioDebugLog).where(eq(radioDebugLog.sourceId, sourceId)))
        : await this.executeRun(sql`DELETE FROM radio_debug_log`);
      return this.getAffectedRows(results);
    } catch (error) {
      logger.error('[RadioDebugLogRepository] Failed to clear debug logs:', error);
      throw error;
    }
  }

  async cleanupOldLogs(maxAgeHours: number): Promise<number> {
    const cutoffTimestamp = Date.now() - (maxAgeHours * 60 * 60 * 1000);
    try {
      const results = await this.executeRun(
        sql`DELETE FROM radio_debug_log WHERE timestamp < ${cutoffTimestamp}`
      );
      return this.getAffectedRows(results);
    } catch (error) {
      logger.error('[RadioDebugLogRepository] Failed to cleanup old debug logs:', error);
      return 0;
    }
  }
}
