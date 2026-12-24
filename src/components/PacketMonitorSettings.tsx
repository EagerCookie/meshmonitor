import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { NumberInput } from './common/NumberInput';
import { clearDebugLogs, exportDebugLogs } from '../services/packetApi';
import styles from './PacketMonitorSettings.module.css';

interface PacketMonitorSettingsProps {
  enabled: boolean;
  maxCount: number;
  maxAgeHours: number;
  debugMode: boolean;
  debugLogMaxCount: number;
  debugLogMaxAgeHours: number;
  debugCaptureLogRecords: boolean;
  debugCaptureConfigFrames: boolean;
  debugDecryptPackets: boolean;
  onMaxCountChange: (count: number) => void;
  onMaxAgeHoursChange: (hours: number) => void;
  onDebugModeChange: (enabled: boolean) => void;
  onDebugLogMaxCountChange: (count: number) => void;
  onDebugLogMaxAgeHoursChange: (hours: number) => void;
  onDebugCaptureLogRecordsChange: (enabled: boolean) => void;
  onDebugCaptureConfigFramesChange: (enabled: boolean) => void;
  onDebugDecryptPacketsChange: (enabled: boolean) => void;
}

const PacketMonitorSettings: React.FC<PacketMonitorSettingsProps> = ({
  enabled,
  maxCount,
  maxAgeHours,
  debugMode,
  debugLogMaxCount,
  debugLogMaxAgeHours,
  debugCaptureLogRecords,
  debugCaptureConfigFrames,
  debugDecryptPackets,
  onMaxCountChange,
  onMaxAgeHoursChange,
  onDebugModeChange,
  onDebugLogMaxCountChange,
  onDebugLogMaxAgeHoursChange,
  onDebugCaptureLogRecordsChange,
  onDebugCaptureConfigFramesChange,
  onDebugDecryptPacketsChange,
}) => {
  const { t } = useTranslation();
  const { hasPermission, authStatus } = useAuth();
  const [debugStatusMsg, setDebugStatusMsg] = useState<string | null>(null);
  const [busyDebugAction, setBusyDebugAction] = useState(false);

  // Can only configure if user has settings:write permission.
  const canWrite = hasPermission('settings', 'write', { anySource: true });
  const isAdmin = authStatus?.user?.isAdmin === true;
  const canExportDebug = isAdmin || hasPermission('configuration', 'read', { anySource: true });

  const handleClearDebug = async () => {
    if (!isAdmin || !confirm(t('packet_monitor.debug_settings.confirm_clear', 'Clear all stored Debug Stream entries?'))) {
      return;
    }
    setBusyDebugAction(true);
    setDebugStatusMsg(null);
    try {
      const res = await clearDebugLogs();
      setDebugStatusMsg(
        t('packet_monitor.debug_settings.cleared_count', {
          count: res.deletedCount,
          defaultValue: 'Cleared {{count}} debug log entries.',
        })
      );
    } catch {
      setDebugStatusMsg(t('packet_monitor.clear_failed'));
    } finally {
      setBusyDebugAction(false);
    }
  };

  const handleExportDebug = async () => {
    setBusyDebugAction(true);
    setDebugStatusMsg(null);
    try {
      await exportDebugLogs();
    } catch {
      setDebugStatusMsg(t('packet_monitor.export_failed'));
    } finally {
      setBusyDebugAction(false);
    }
  };

  return (
    <div className={`packet-monitor-settings-container ${styles.wrapper}`}>
      <div className={styles.sectionCard}>
        <div className={styles.sectionHeader}>
          <span className={styles.sectionTitleLabel}>
            {t('packet_monitor.settings.network_section_title', 'Network Packet Monitor (Mesh Traffic)')}
          </span>
        </div>

        {!enabled && (
          <div className="setting-item">
            <p className="setting-description" style={{ color: 'var(--warning-color)', marginBottom: '0.5rem' }}>
              {t('packet_monitor.settings.disabled_warning')}
            </p>
          </div>
        )}

        <div className="setting-item">
          <label htmlFor="packet-max-count">
            {t('packet_monitor.settings.max_packets')}
            <span className="setting-description">
              {t('packet_monitor.settings.max_packets_desc')}
            </span>
          </label>
          <NumberInput
            id="packet-max-count"
            min={100}
            max={10000}
            step={100}
            integer
            value={maxCount}
            onChange={onMaxCountChange}
            className="setting-input"
            disabled={!canWrite || !enabled}
          />
        </div>

        <div className="setting-item">
          <label htmlFor="packet-max-age">
            {t('packet_monitor.settings.keep_packets')}
            <span className="setting-description">
              {t('packet_monitor.settings.keep_packets_desc')}
            </span>
          </label>
          <NumberInput
            id="packet-max-age"
            min={1}
            max={168}
            integer
            value={maxAgeHours}
            onChange={onMaxAgeHoursChange}
            className="setting-input"
            disabled={!canWrite || !enabled}
          />
        </div>

        <div className="packet-monitor-info">
          <p className="setting-description">
            <strong>{t('packet_monitor.settings.storage_estimate')}:</strong>{' '}
            {t('packet_monitor.settings.storage_value', { count: maxCount, size: Math.round(maxCount * 0.5 / 1024) })}
          </p>
          <p className="setting-description">
            <strong>{t('packet_monitor.settings.note')}:</strong> {t('packet_monitor.settings.cleanup_note')}
          </p>
        </div>
      </div>

      <div className={styles.sectionCard}>
        <div className={styles.sectionHeader}>
          <label htmlFor="packet-debug-mode" className={styles.sectionTitleLabel}>
            <input
              id="packet-debug-mode"
              type="checkbox"
              checked={debugMode}
              onChange={(e) => onDebugModeChange(e.target.checked)}
              disabled={!canWrite}
              style={{ cursor: 'pointer' }}
            />
            <span>{t('packet_monitor.settings.debug_section_title', 'Debug Logs (FromRadio / LogRecord / Internal)')}</span>
          </label>
        </div>

        <p className="setting-description">
          {t(
            'packet_monitor.settings.debug_mode_desc',
            'Captures local ADMIN_APP & ROUTING_APP packets, internal state frames, NodeDB replays, duplicates, all ToRadio sends, and the full FromRadio / LogRecord firmware debug stream. Enable "Debug Logs" in Device Configuration -> Security to also stream firmware LogRecord console lines.'
          )}
        </p>

        <div className="setting-item">
          <label htmlFor="radio-debug-max-count">
            {t('packet_monitor.settings.debug_max_logs', 'Maximum Debug Stream Entries')}
            <span className="setting-description">
              {t('packet_monitor.settings.debug_max_logs_desc', 'Separate cap for FromRadio / LogRecord entries so verbose firmware logs do not evict RF packets (Range: 500-50,000)')}
            </span>
          </label>
          <NumberInput
            id="radio-debug-max-count"
            min={500}
            max={50000}
            step={500}
            integer
            value={debugLogMaxCount}
            onChange={onDebugLogMaxCountChange}
            className="setting-input"
            disabled={!canWrite || !debugMode}
          />
        </div>

        <div className="setting-item">
          <label htmlFor="radio-debug-max-age">
            {t('packet_monitor.settings.debug_keep_hours', 'Keep Debug Stream For (hours)')}
            <span className="setting-description">
              {t('packet_monitor.settings.debug_keep_hours_desc', 'Debug stream entries older than this are automatically removed (Range: 1-168 hours)')}
            </span>
          </label>
          <NumberInput
            id="radio-debug-max-age"
            min={1}
            max={168}
            integer
            value={debugLogMaxAgeHours}
            onChange={onDebugLogMaxAgeHoursChange}
            className="setting-input"
            disabled={!canWrite || !debugMode}
          />
        </div>

        <div className={styles.subOptions}>
          <div className="setting-item">
            <label htmlFor="debug-capture-log-records">
              <span className={styles.checkboxRow}>
                <input
                  id="debug-capture-log-records"
                  type="checkbox"
                  checked={debugCaptureLogRecords}
                  onChange={(e) => onDebugCaptureLogRecordsChange(e.target.checked)}
                  disabled={!canWrite || !debugMode}
                />
                <span>
                  {t('packet_monitor.debug_settings.capture_log_records', 'Capture firmware LogRecord console lines')}
                </span>
              </span>
              <span className="setting-description">
                {t('packet_monitor.debug_settings.capture_log_records_desc', 'Records internal firmware thread logs (Router, RadioIf, SX126x, NodeDB) when Security Debug Logs is enabled on the node.')}
              </span>
            </label>
          </div>

          <div className="setting-item">
            <label htmlFor="debug-capture-config-frames">
              <span className={styles.checkboxRow}>
                <input
                  id="debug-capture-config-frames"
                  type="checkbox"
                  checked={debugCaptureConfigFrames}
                  onChange={(e) => onDebugCaptureConfigFramesChange(e.target.checked)}
                  disabled={!canWrite || !debugMode}
                />
                <span>
                  {t('packet_monitor.debug_settings.capture_config_frames', 'Capture Config & NodeDB sync frames')}
                </span>
              </span>
              <span className="setting-description">
                {t('packet_monitor.debug_settings.capture_config_frames_desc', 'Records FromRadio myInfo, nodeInfo, config, moduleConfig, channel, and configComplete frames during radio sync.')}
              </span>
            </label>
          </div>

          <div className="setting-item">
            <label htmlFor="debug-decrypt-packets">
              <span className={styles.checkboxRow}>
                <input
                  id="debug-decrypt-packets"
                  type="checkbox"
                  checked={debugDecryptPackets}
                  onChange={(e) => onDebugDecryptPacketsChange(e.target.checked)}
                  disabled={!canWrite || !debugMode}
                />
                <span>
                  {t('packet_monitor.debug_settings.decrypt_packets', 'Show server-decrypted payloads in Debug Stream')}
                </span>
              </span>
              <span className="setting-description">
                {t('packet_monitor.debug_settings.decrypt_packets_desc', 'Uses configured Channel Database PSK keys and PKI keys to display human-readable decoded payloads instead of raw encrypted bytes.')}
              </span>
            </label>
          </div>
        </div>

        <div className="packet-monitor-info">
          <p className="setting-description">
            <strong>{t('packet_monitor.settings.storage_estimate')}:</strong>{' '}
            {t('packet_monitor.debug_settings.storage_value', {
              count: debugLogMaxCount,
              size: Math.max(1, Math.round(debugLogMaxCount * 1.2 / 1024)),
              defaultValue: 'Up to {{count}} debug entries (~{{size}} MB max)',
            })}
          </p>
        </div>

        {(canExportDebug || isAdmin) && (
          <div className={styles.actionsRow}>
            {canExportDebug && (
              <button
                type="button"
                className={styles.actionBtn}
                onClick={handleExportDebug}
                disabled={busyDebugAction}
              >
                {t('packet_monitor.debug_settings.export_btn', 'Export Debug Logs (JSONL)')}
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                className={`${styles.actionBtn} ${styles.actionBtnDanger}`}
                onClick={handleClearDebug}
                disabled={busyDebugAction}
              >
                {t('packet_monitor.debug_settings.clear_btn', 'Clear Debug Logs')}
              </button>
            )}
            {debugStatusMsg && <span className={styles.statusMsg}>{debugStatusMsg}</span>}
          </div>
        )}
      </div>

      {!canWrite && (
        <div className="packet-monitor-no-permission">
          <p className="setting-description" style={{ color: 'var(--warning-color)' }}>
            {t('packet_monitor.settings.no_permission')}
          </p>
        </div>
      )}
    </div>
  );
};

export default PacketMonitorSettings;
