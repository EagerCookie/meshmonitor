import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Copy, Check } from 'lucide-react';
import type {
  DebugDecryptStatusFilter,
  DebugFrameCategory,
  RadioDebugLog,
  RadioDebugLogFilters,
} from '../../types/packet';
import { getDebugLogs } from '../../services/packetApi';
import {
  formatPacketTimestamp,
  formatPacketDateColumn,
  PORTNUM_NAMES,
} from '../../utils/packetFormat';
import { useSettings } from '../../contexts/SettingsContext';
import SearchableSelect, { type SearchableSelectOption } from '../common/SearchableSelect';
import styles from './RadioDebugStreamView.module.css';

interface NodeLike {
  nodeNum: number;
  user?: {
    id?: string;
    shortName?: string;
    longName?: string;
  };
}

interface RadioDebugStreamViewProps {
  sourceId?: string | null;
  canWriteSettings: boolean;
  debugMode: boolean | null;
  onEnableDebugMode: () => Promise<void>;
  autoScroll: boolean;
  showFilters: boolean;
  onTotalChange?: (total: number, shown: number) => void;
  refreshToken: number;
  currentFiltersRef: React.MutableRefObject<RadioDebugLogFilters>;
  nodes?: NodeLike[];
}

type DebugTimePreset = 'all' | '1h' | '6h' | '24h' | '7d' | 'custom';

const POLL_MS = 3000;

const PORTNUM_OPTIONS = Object.entries(PORTNUM_NAMES)
  .map(([num, name]) => ({ value: Number(num), label: name }))
  .filter((o) => o.value !== 0 && o.value !== 511)
  .sort((a, b) => a.value - b.value);

function getLevelClass(level: number | null | undefined): string {
  if (level == null) return styles.levelDebug;
  if (level >= 40) return styles.levelError;
  if (level >= 30) return styles.levelWarn;
  if (level >= 20) return styles.levelInfo;
  return styles.levelDebug;
}

function presetToSince(preset: DebugTimePreset): number | undefined {
  const now = Date.now();
  if (preset === '1h') return now - 60 * 60 * 1000;
  if (preset === '6h') return now - 6 * 60 * 60 * 1000;
  if (preset === '24h') return now - 24 * 60 * 60 * 1000;
  if (preset === '7d') return now - 7 * 24 * 60 * 60 * 1000;
  return undefined;
}

function parseJsonSafe(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function formatEndpoint(val: unknown): string | null {
  if (!val || typeof val !== 'object') return null;
  const obj = val as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id : '';
  const name = typeof obj.name === 'string' ? obj.name : '';
  if (name && id && name !== id) return `${name} (${id})`;
  return name || id || null;
}

export const RadioDebugStreamView: React.FC<RadioDebugStreamViewProps> = ({
  sourceId,
  canWriteSettings,
  debugMode,
  onEnableDebugMode,
  autoScroll,
  showFilters,
  onTotalChange,
  refreshToken,
  currentFiltersRef,
  nodes = [],
}) => {
  const { t } = useTranslation();
  const { timeFormat, dateFormat } = useSettings();

  const [logs, setLogs] = useState<RadioDebugLog[]>([]);
  const [frameTypes, setFrameTypes] = useState<string[]>([]);
  const [nodeDebugLogApiEnabled, setNodeDebugLogApiEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [selectedLog, setSelectedLog] = useState<RadioDebugLog | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [enabling, setEnabling] = useState(false);

  const [filters, setFilters] = useState<RadioDebugLogFilters>({ sort: 'desc' });
  const [timePreset, setTimePreset] = useState<DebugTimePreset>('all');
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');
  const [presetSince, setPresetSince] = useState<number | undefined>(undefined);

  const handleTimePresetChange = (next: DebugTimePreset) => {
    setTimePreset(next);
    if (next === 'custom') {
      setPresetSince(undefined);
    } else {
      setPresetSince(presetToSince(next));
      setCustomFrom('');
      setCustomTo('');
    }
  };

  const effectiveFilters = useMemo<RadioDebugLogFilters>(() => {
    let since = presetSince;
    let until: number | undefined;
    if (timePreset === 'custom') {
      const fromMs = customFrom ? Date.parse(customFrom) : NaN;
      const toMs = customTo ? Date.parse(customTo) : NaN;
      since = Number.isFinite(fromMs) ? fromMs : undefined;
      until = Number.isFinite(toMs) ? toMs : undefined;
    }
    return {
      ...filters,
      since,
      until,
      ...(sourceId ? { sourceId } : {}),
    };
  }, [filters, presetSince, timePreset, customFrom, customTo, sourceId]);

  const nodeOptions = useMemo<SearchableSelectOption[]>(() => (
    nodes
      .filter((n) => n.user?.id || n.nodeNum)
      .map((n) => {
        const hex = `!${(n.nodeNum >>> 0).toString(16).padStart(8, '0')}`;
        return {
          value: String(n.nodeNum),
          label: n.user?.longName || n.user?.shortName || hex,
          keywords: [n.user?.shortName, n.user?.longName, n.user?.id, hex].filter(Boolean).join(' '),
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label))
  ), [nodes]);

  const onTotalChangeRef = useRef(onTotalChange);
  useEffect(() => {
    onTotalChangeRef.current = onTotalChange;
  }, [onTotalChange]);

  const hasLoadedRef = useRef(false);

  useEffect(() => {
    currentFiltersRef.current = effectiveFilters;
  }, [effectiveFilters, currentFiltersRef]);

  const fetchLogs = useCallback(async () => {
    try {
      const res = await getDebugLogs(0, 300, effectiveFilters);
      setLogs(res.logs);
      setFrameTypes(res.frameTypes || []);
      setNodeDebugLogApiEnabled(res.nodeDebugLogApiEnabled);
      setForbidden(false);
      onTotalChangeRef.current?.(res.total, res.logs.length);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('403') || msg.toLowerCase().includes('forbidden')) {
        setForbidden(true);
      }
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, [effectiveFilters]);

  useEffect(() => {
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    void fetchLogs();
  }, [fetchLogs, refreshToken]);

  useEffect(() => {
    if (!autoScroll) return;
    const id = setInterval(() => {
      void fetchLogs();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [autoScroll, fetchLogs]);

  const handleEnable = async () => {
    setEnabling(true);
    try {
      await onEnableDebugMode();
      await fetchLogs();
    } finally {
      setEnabling(false);
    }
  };

  const toggleDateSort = () => {
    setFilters((f) => ({ ...f, sort: f.sort === 'asc' ? 'desc' : 'asc' }));
  };

  const resetFilters = () => {
    setFilters((f) => ({ sort: f.sort ?? 'desc' }));
    setTimePreset('all');
    setPresetSince(undefined);
    setCustomFrom('');
    setCustomTo('');
  };

  const renderStatusOrLevel = (row: RadioDebugLog) => {
    if (row.decrypt_status === 'server') {
      return (
        <span className={`${styles.badge} ${styles.badgeServer}`}>
          {t('packet_monitor.debug_stream.badge_server', 'DECRYPTED')}
        </span>
      );
    }
    if (row.decrypt_status === 'encrypted') {
      return (
        <span className={`${styles.badge} ${styles.badgeEncrypted}`}>
          {t('packet_monitor.debug_stream.badge_encrypted', 'ENCRYPTED')}
        </span>
      );
    }
    if (row.decrypt_status === 'node') {
      return (
        <span className={`${styles.badge} ${styles.levelInfo}`}>
          {t('packet_monitor.debug_stream.badge_node', 'NODE DEC')}
        </span>
      );
    }
    if (row.level_name) {
      return (
        <span className={`${styles.badge} ${getLevelClass(row.level)}`}>
          {row.level_name}
        </span>
      );
    }
    return '-';
  };

  const selectedParsed = useMemo(() => parseJsonSafe(selectedLog?.details_json), [selectedLog]);

  const handleCopyJson = async () => {
    if (!selectedLog?.details_json) return;
    try {
      const text = selectedParsed ? JSON.stringify(selectedParsed, null, 2) : selectedLog.details_json;
      await navigator.clipboard.writeText(text);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1500);
    } catch {
      // Clipboard API unavailable
    }
  };

  if (forbidden) {
    return (
      <div className={styles.empty}>
        {t(
          'packet_monitor.debug_stream.no_permission',
          'You need configuration:read permission or admin access to view the FromRadio / LogRecord debug stream.'
        )}
      </div>
    );
  }

  const sortOrder = filters.sort ?? 'desc';
  const SortIcon = sortOrder === 'asc' ? ArrowUp : ArrowDown;

  return (
    <div className={styles.container}>
      {debugMode === false && (
        <div className={styles.banner}>
          <span className={styles.bannerWarn}>
            {t(
              'packet_monitor.debug_stream.disabled_banner',
              'Debug Packet Logging is currently off. Enable it to record all FromRadio frames, firmware LogRecords, ToRadio commands, and local/internal packets.'
            )}
          </span>
          {canWriteSettings && (
            <button
              type="button"
              className={styles.bannerBtn}
              onClick={handleEnable}
              disabled={enabling}
            >
              {enabling
                ? t('common.saving', 'Saving…')
                : t('packet_monitor.debug_stream.enable_btn', 'Enable Debug Logging')}
            </button>
          )}
        </div>
      )}

      {debugMode !== false && nodeDebugLogApiEnabled === false && (
        <div className={styles.banner}>
          <span>
            {t(
              'packet_monitor.debug_stream.device_log_off_hint',
              'Connected radio has "Debug Logs (debug_log_api_enabled)" turned OFF in Security Config. Enable it under Device Configuration -> Security to receive firmware LogRecord console lines.'
            )}
          </span>
        </div>
      )}

      {showFilters && (
        <div className={styles.filters}>
          <input
            type="text"
            className={styles.filterInput}
            placeholder={t('packet_monitor.debug_stream.search_placeholder', 'Search summary, thread, port, or JSON…')}
            value={filters.search ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value || undefined }))}
          />

          <select
            className={styles.filterSelect}
            value={timePreset}
            onChange={(e) => handleTimePresetChange(e.target.value as DebugTimePreset)}
            title={t('packet_monitor.debug_stream.time_window_title', 'Time window')}
          >
            <option value="all">{t('packet_monitor.debug_stream.time_all', 'All time')}</option>
            <option value="1h">{t('packet_monitor.debug_stream.time_1h', 'Last 1h')}</option>
            <option value="6h">{t('packet_monitor.debug_stream.time_6h', 'Last 6h')}</option>
            <option value="24h">{t('packet_monitor.debug_stream.time_24h', 'Last 24h')}</option>
            <option value="7d">{t('packet_monitor.debug_stream.time_7d', 'Last 7d')}</option>
            <option value="custom">{t('packet_monitor.debug_stream.time_custom', 'Custom range…')}</option>
          </select>

          {timePreset === 'custom' && (
            <>
              <input
                type="datetime-local"
                className={styles.dateInput}
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                aria-label={t('packet_monitor.debug_stream.date_from', 'From')}
              />
              <input
                type="datetime-local"
                className={styles.dateInput}
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                aria-label={t('packet_monitor.debug_stream.date_to', 'To')}
              />
            </>
          )}

          <select
            className={styles.filterSelect}
            value={sortOrder}
            onChange={(e) => setFilters((f) => ({ ...f, sort: e.target.value === 'asc' ? 'asc' : 'desc' }))}
            title={t('packet_monitor.sort_label', 'Sort by date')}
          >
            <option value="desc">{t('packet_monitor.sort_newest', 'Newest first')}</option>
            <option value="asc">{t('packet_monitor.sort_oldest', 'Oldest first')}</option>
          </select>

          <select
            className={styles.filterSelect}
            value={filters.frame_category ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              const cat: DebugFrameCategory | undefined =
                v === 'packets' || v === 'firmware' || v === 'control' || v === 'tx' ? v : undefined;
              setFilters((f) => ({ ...f, frame_category: cat }));
            }}
          >
            <option value="">{t('packet_monitor.debug_stream.all_categories', 'All Categories')}</option>
            <option value="packets">{t('packet_monitor.debug_stream.cat_packets', 'Mesh Packets')}</option>
            <option value="firmware">{t('packet_monitor.debug_stream.cat_firmware', 'Firmware Console (LogRecord)')}</option>
            <option value="control">{t('packet_monitor.debug_stream.cat_control', 'Config / Queue / Control')}</option>
            <option value="tx">{t('packet_monitor.debug_stream.cat_tx', 'Outgoing (TX)')}</option>
          </select>

          <select
            className={styles.filterSelect}
            value={filters.frame_type ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, frame_type: e.target.value || undefined }))}
          >
            <option value="">{t('packet_monitor.debug_stream.all_frames', 'All Frame Types')}</option>
            {frameTypes.map((ft) => (
              <option key={ft} value={ft}>{ft}</option>
            ))}
          </select>

          <select
            className={styles.filterSelect}
            value={filters.direction ?? ''}
            onChange={(e) => setFilters((f) => ({
              ...f,
              direction: e.target.value === 'rx' || e.target.value === 'tx' ? e.target.value : undefined,
            }))}
          >
            <option value="">{t('packet_monitor.debug_stream.all_directions', 'RX & TX')}</option>
            <option value="rx">RX (FromRadio)</option>
            <option value="tx">TX (ToRadio)</option>
          </select>

          <select
            className={styles.filterSelect}
            value={filters.portnum ?? ''}
            onChange={(e) => setFilters((f) => ({
              ...f,
              portnum: e.target.value !== '' ? parseInt(e.target.value, 10) : undefined,
            }))}
          >
            <option value="">{t('packet_monitor.filter.all_types')}</option>
            {PORTNUM_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>

          <SearchableSelect
            value={filters.node !== undefined ? String(filters.node) : ''}
            onChange={(val) => setFilters((f) => ({ ...f, node: val ? parseInt(val, 10) : undefined }))}
            options={nodeOptions}
            emptyLabel={t('packet_monitor.filter.all_nodes')}
            placeholder={t('packet_monitor.filter.search_nodes', 'Search nodes…')}
            ariaLabel={t('packet_monitor.debug_stream.node_filter', 'Filter by node')}
            noMatchesText={t('packet_monitor.filter.no_matches', 'No matches')}
            moreMatchesText={(n) => t('packet_monitor.filter.more_matches', {
              count: n,
              defaultValue: '…and {{count}} more — keep typing to narrow',
            })}
          />

          <select
            className={styles.filterSelect}
            value={filters.decrypt_status ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              const status: DebugDecryptStatusFilter | undefined =
                v === 'node' || v === 'server' || v === 'encrypted' || v === 'decoded' || v === 'tx'
                  ? v
                  : undefined;
              setFilters((f) => ({ ...f, decrypt_status: status }));
            }}
          >
            <option value="">{t('packet_monitor.debug_stream.decrypt_all', 'Any Encryption Status')}</option>
            <option value="decoded">{t('packet_monitor.debug_stream.decrypt_decoded', 'Decoded (Node + Server)')}</option>
            <option value="server">{t('packet_monitor.debug_stream.decrypt_server', 'Decrypted by Server')}</option>
            <option value="node">{t('packet_monitor.debug_stream.decrypt_node', 'Decoded by Node')}</option>
            <option value="encrypted">{t('packet_monitor.debug_stream.decrypt_encrypted', 'Still Encrypted (raw)')}</option>
          </select>

          <select
            className={styles.filterSelect}
            value={filters.min_level ?? ''}
            onChange={(e) => setFilters((f) => ({
              ...f,
              min_level: e.target.value !== '' ? parseInt(e.target.value, 10) : undefined,
            }))}
          >
            <option value="">{t('packet_monitor.debug_stream.all_levels', 'All Levels')}</option>
            <option value="5">TRACE+</option>
            <option value="10">DEBUG+</option>
            <option value="20">INFO+</option>
            <option value="30">WARNING+</option>
            <option value="40">ERROR+</option>
            <option value="50">CRITICAL</option>
          </select>

          <input
            type="text"
            className={styles.filterSelect}
            placeholder={t('packet_monitor.debug_stream.source_placeholder', 'Thread (Router, RadioIf…)')}
            value={filters.log_source ?? ''}
            onChange={(e) => setFilters((f) => ({ ...f, log_source: e.target.value || undefined }))}
          />

          <button
            type="button"
            className="clear-filters-btn"
            onClick={resetFilters}
          >
            {t('packet_monitor.filter.clear')}
          </button>
        </div>
      )}

      <div className={styles.tableWrap}>
        {loading ? (
          <div className={styles.empty}>{t('packet_monitor.loading')}</div>
        ) : logs.length === 0 ? (
          <div className={styles.empty}>
            {t(
              'packet_monitor.debug_stream.empty',
              'No debug stream entries logged yet.'
            )}
          </div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th
                  style={{ width: '65px' }}
                  className={styles.sortableTh}
                  onClick={toggleDateSort}
                  title={t('packet_monitor.sort_toggle_tooltip', 'Click to toggle newest/oldest sort')}
                >
                  <span className={styles.sortHeaderContent}>
                    {t('packet_monitor.column.date')}
                    <SortIcon size={12} />
                  </span>
                </th>
                <th
                  style={{ width: '105px' }}
                  className={styles.sortableTh}
                  onClick={toggleDateSort}
                  title={t('packet_monitor.sort_toggle_tooltip', 'Click to toggle newest/oldest sort')}
                >
                  <span className={styles.sortHeaderContent}>
                    {t('packet_monitor.column.time')}
                    <SortIcon size={12} />
                  </span>
                </th>
                <th style={{ width: '38px' }}>{t('packet_monitor.column.dir')}</th>
                <th style={{ width: '115px' }}>{t('packet_monitor.debug_stream.col_frame', 'Frame')}</th>
                <th style={{ width: '95px' }}>{t('packet_monitor.debug_stream.col_status', 'Status / Lvl')}</th>
                <th style={{ width: '140px' }}>{t('packet_monitor.debug_stream.col_source_port', 'Thread / Port')}</th>
                <th>{t('packet_monitor.debug_stream.col_summary', 'Readable Summary')}</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((row) => (
                <tr key={row.id} className={styles.row} onClick={() => setSelectedLog(row)}>
                  <td>{formatPacketDateColumn(row.timestamp, dateFormat, t('packet_monitor.today', 'Today'))}</td>
                  <td>{formatPacketTimestamp(row.timestamp, timeFormat)}</td>
                  <td className={row.direction === 'tx' ? styles.dirTx : styles.dirRx}>
                    {row.direction.toUpperCase()}
                  </td>
                  <td>
                    <span className={styles.badge}>{row.frame_type}</span>
                  </td>
                  <td>{renderStatusOrLevel(row)}</td>
                  <td>{row.portnum_name ?? row.log_source ?? '-'}</td>
                  <td className={styles.summaryCell} title={row.summary}>
                    {row.summary}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selectedLog &&
        createPortal(
          <div className="packet-detail-modal" onClick={() => setSelectedLog(null)}>
            <div className="packet-detail-content" onClick={(e) => e.stopPropagation()}>
              <div className="packet-detail-header">
                <h4>{t('packet_monitor.debug_stream.detail_title', 'Debug Frame Details')}</h4>
                <button className="close-btn" onClick={() => setSelectedLog(null)} aria-label={t('common.close')}>
                  ×
                </button>
              </div>
              <div className="packet-detail-body">
                <div className="packet-detail-fields">
                  <div className="detail-row">
                    <span className="detail-label">{t('packet_monitor.debug_stream.field_timestamp', 'Timestamp')}</span>
                    <span className="detail-value">{new Date(selectedLog.timestamp).toLocaleString()} ({new Date(selectedLog.timestamp).toISOString()})</span>
                  </div>
                  <div className="detail-row">
                    <span className="detail-label">{t('packet_monitor.debug_stream.field_direction', 'Direction')}</span>
                    <span className="detail-value">{selectedLog.direction.toUpperCase()}</span>
                  </div>
                  <div className="detail-row">
                    <span className="detail-label">{t('packet_monitor.debug_stream.field_frame', 'Frame Type')}</span>
                    <span className="detail-value">{selectedLog.frame_type}</span>
                  </div>
                  {selectedLog.portnum_name && (
                    <div className="detail-row">
                      <span className="detail-label">{t('packet_monitor.debug_stream.field_portnum', 'PortNum')}</span>
                      <span className="detail-value">
                        {selectedLog.portnum_name}{selectedLog.portnum != null ? ` (${selectedLog.portnum})` : ''}
                      </span>
                    </div>
                  )}
                  {selectedLog.decrypt_status && (
                    <div className="detail-row">
                      <span className="detail-label">{t('packet_monitor.debug_stream.field_decryption', 'Decryption')}</span>
                      <span className="detail-value">
                        {selectedLog.decrypt_status}
                        {typeof (selectedParsed?.decryption as Record<string, unknown> | undefined)?.channel_name === 'string'
                          ? ` (${String((selectedParsed?.decryption as Record<string, unknown>).channel_name)})`
                          : ''}
                      </span>
                    </div>
                  )}
                  {formatEndpoint(selectedParsed?.from) && (
                    <div className="detail-row">
                      <span className="detail-label">{t('packet_monitor.column.from')}</span>
                      <span className="detail-value">{formatEndpoint(selectedParsed?.from)}</span>
                    </div>
                  )}
                  {formatEndpoint(selectedParsed?.to) && (
                    <div className="detail-row">
                      <span className="detail-label">{t('packet_monitor.column.to')}</span>
                      <span className="detail-value">{formatEndpoint(selectedParsed?.to)}</span>
                    </div>
                  )}
                  {selectedLog.level_name && (
                    <div className="detail-row">
                      <span className="detail-label">{t('packet_monitor.debug_stream.col_level', 'Level')}</span>
                      <span className="detail-value">{selectedLog.level_name} ({selectedLog.level})</span>
                    </div>
                  )}
                  {selectedLog.log_source && (
                    <div className="detail-row">
                      <span className="detail-label">{t('packet_monitor.debug_stream.col_source', 'Thread')}</span>
                      <span className="detail-value">{selectedLog.log_source}</span>
                    </div>
                  )}
                  {selectedLog.from_radio_id != null && (
                    <div className="detail-row">
                      <span className="detail-label">FromRadio ID</span>
                      <span className="detail-value">{selectedLog.from_radio_id}</span>
                    </div>
                  )}
                  <div className="detail-row detail-row-full">
                    <span className="detail-label">{t('packet_monitor.debug_stream.field_summary', 'Readable Summary')}</span>
                    <pre className="detail-value-json">{selectedLog.summary}</pre>
                  </div>
                  {selectedParsed?.decoded_payload !== undefined && selectedParsed?.decoded_payload !== null && (
                    <div className="detail-row detail-row-full">
                      <span className="detail-label">{t('packet_monitor.debug_stream.field_decoded_payload', 'Decoded Payload')}</span>
                      <pre className="detail-value-json">
                        {typeof selectedParsed.decoded_payload === 'string'
                          ? selectedParsed.decoded_payload
                          : JSON.stringify(selectedParsed.decoded_payload, null, 2)}
                      </pre>
                    </div>
                  )}
                  {selectedLog.details_json && (
                    <div className="detail-row detail-row-full">
                      <div className={styles.modalSubHeader}>
                        <span className="detail-label">
                          {t('packet_monitor.debug_stream.field_details_json', 'Structured Details (Secrets Redacted)')}
                        </span>
                        <button type="button" className={styles.copyBtn} onClick={handleCopyJson}>
                          {copiedJson ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedJson ? t('common.copied', 'Copied') : t('common.copy', 'Copy JSON')}</span>
                        </button>
                      </div>
                      <pre className="detail-value-json">
                        {selectedParsed ? JSON.stringify(selectedParsed, null, 2) : selectedLog.details_json}
                      </pre>
                    </div>
                  )}
                  {selectedLog.raw_hex && (
                    <div className="detail-row detail-row-full">
                      <details className={styles.rawDetails}>
                        <summary className={styles.rawSummary}>
                          {t('packet_monitor.debug_stream.field_raw_hex', 'Raw Wire Hex')} ({Math.floor(selectedLog.raw_hex.length / 2)} bytes)
                        </summary>
                        <pre className="detail-value-json">{selectedLog.raw_hex}</pre>
                      </details>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
