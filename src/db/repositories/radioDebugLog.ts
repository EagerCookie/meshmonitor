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

export interface RadioDebugLogFilterOptions {
  sourceId?: string;
  frame_type?: string;
  frame_category?: DebugFrameCategory;
  direction?: 'rx' | 'tx';
  min_level?: number;
  log_source?: string;
  portnum?: number;
  node?: number;
  decrypt_status?: DebugDecryptStatusFilter;
  since?: number;
  until?: number;
  sort?: 'asc' | 'desc';
  search?: string;
}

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
    if (options.since !== undefined) {
      conditions.push(sql`timestamp >= ${options.since}`);
    }
    if (options.until !== undefined) {
      conditions.push(sql`timestamp <= ${options.until}`);
    }
    if (options.search !== undefined && options.search !== '') {
      conditions.push(
        likeContains(
          [sql`summary`, sql`details_json`, sql`log_source`, sql`portnum_name`],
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
    const { offset = 0, limit = 200, sort } = options;
    const whereClause = this.combineConditions(this.buildWhere(options));
    const orderClause = sort === 'asc'
      ? sql`ORDER BY timestamp ASC, id ASC`
      : sql`ORDER BY timestamp DESC, id DESC`;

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
