/**
 * Radio Debug Log Service
 *
 * Manages persistence, retention, and cleanup of the FromRadio / ToRadio / LogRecord
 * debug stream captured when debug packet logging is active.
 */
import databaseService from '../../services/database.js';
import type { DbRadioDebugLog } from '../../db/types.js';
import type { RadioDebugLogFilterOptions, RadioDebugSummaryCounts } from '../../db/repositories/radioDebugLog.js';
import { logger } from '../../utils/logger.js';

export const DEFAULT_RADIO_DEBUG_LOG_MAX_COUNT = 5000;
export const DEFAULT_RADIO_DEBUG_LOG_MAX_AGE_HOURS = 24;

class RadioDebugLogService {
  private cleanupInterval: ReturnType<typeof setInterval> | null = null;
  private readonly CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

  constructor() {
    this.startCleanupScheduler();
  }

  private startCleanupScheduler(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    this.cleanupInterval = setInterval(() => {
      void this.runCleanup();
    }, this.CLEANUP_INTERVAL_MS);
  }

  async runCleanup(): Promise<void> {
    try {
      const deletedCount = await databaseService.cleanupOldRadioDebugLogsAsync();
      if (deletedCount > 0) {
        logger.debug(`🧹 Radio debug log cleanup: removed ${deletedCount} old entries`);
      }
    } catch (error) {
      logger.error('❌ Failed to cleanup radio debug logs:', error);
    }
  }

  async isEnabled(): Promise<boolean> {
    if (typeof databaseService.getSettingAsync !== 'function') return false;
    const debugMode = await databaseService.getSettingAsync('packet_log_debug_mode');
    return debugMode === '1';
  }

  async shouldCaptureLogRecords(): Promise<boolean> {
    if (typeof databaseService.getSettingAsync !== 'function') return true;
    const val = await databaseService.getSettingAsync('radio_debug_log_capture_log_records');
    return val !== '0';
  }

  async shouldCaptureConfigFrames(): Promise<boolean> {
    if (typeof databaseService.getSettingAsync !== 'function') return true;
    const val = await databaseService.getSettingAsync('radio_debug_log_capture_config_frames');
    return val !== '0';
  }

  async shouldDecryptDebugPackets(): Promise<boolean> {
    if (typeof databaseService.getSettingAsync !== 'function') return true;
    const val = await databaseService.getSettingAsync('radio_debug_log_decrypt');
    return val !== '0';
  }

  async getMaxCount(): Promise<number> {
    const raw = await databaseService.getSettingAsync('radio_debug_log_max_count');
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RADIO_DEBUG_LOG_MAX_COUNT;
  }

  async getMaxAgeHours(): Promise<number> {
    const raw = await databaseService.getSettingAsync('radio_debug_log_max_age_hours');
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RADIO_DEBUG_LOG_MAX_AGE_HOURS;
  }

  async logEntry(entry: Omit<DbRadioDebugLog, 'id' | 'created_at'>): Promise<number> {
    try {
      return await databaseService.insertRadioDebugLogAsync(entry);
    } catch (error) {
      logger.error('❌ Failed to log radio debug entry:', error);
      return 0;
    }
  }

  async getLogsAsync(options: RadioDebugLogFilterOptions & { offset?: number; limit?: number }): Promise<DbRadioDebugLog[]> {
    return databaseService.getRadioDebugLogsAsync(options);
  }

  async getLogCountAsync(options?: RadioDebugLogFilterOptions): Promise<number> {
    return databaseService.getRadioDebugLogCountAsync(options);
  }

  async getSummaryCountsAsync(sourceId?: string): Promise<RadioDebugSummaryCounts> {
    if (typeof databaseService.getRadioDebugSummaryCountsAsync === 'function') {
      return databaseService.getRadioDebugSummaryCountsAsync(sourceId);
    }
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

  async getDistinctFrameTypesAsync(sourceId?: string): Promise<string[]> {
    return databaseService.getDistinctRadioDebugFrameTypesAsync(sourceId);
  }

  async clearLogsAsync(sourceId?: string): Promise<number> {
    return databaseService.clearRadioDebugLogsAsync(sourceId);
  }

  stop(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }
}

export default new RadioDebugLogService();

