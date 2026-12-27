import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type {
  DebugAirKindFilter,
  DebugDecryptStatusFilter,
  DebugFrameCategory,
  DebugSortField,
  RadioDebugLog,
  RadioDebugLogFilters,
  RadioDebugSummaryCounts,
} from '../../types/packet';
import { getDebugLogs } from '../../services/packetApi';
import {
  formatPacketTimestamp,
  formatPacketDateColumn,
  PORTNUM_NAMES,
} from '../../utils/packetFormat';
import {
  explainDebugPacket,
  explainDebugReason,
  getAirKindLabel,
} from '../../utils/packetExplainer';
import { useSettings } from '../../contexts/SettingsContext';
import SearchableSelect, { type SearchableSelectOption } from '../common/SearchableSelect';
import { DebugPacketInspector } from './DebugPacketInspector';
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

const PAGE_SIZE = 200;
const POLL_MS = 3000;
const STORAGE_KEY_AIR = 'packetMonitor.debug.airKind';
const STORAGE_KEY_SORT_BY = 'packetMonitor.debug.sortBy';
const STORAGE_KEY_SORT_DIR = 'packetMonitor.debug.sortDir';

const VALID_AIR_FILTERS = new Set<string>(['airwaves', 'air_rx', 'air_tx', 'mqtt', 'issues', 'replay', 'local']);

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

function getAirBadgeClass(airKind: string | null | undefined): string {
  switch (airKind) {
    case 'air_rx':
      return styles.airRxBadge;
    case 'air_tx':
      return styles.airTxBadge;
    case 'mqtt':
      return styles.airMqttBadge;
    case 'replay':
      return styles.airReplayBadge;
    default:
      return styles.airLocalBadge;
  }
}

function presetToSince(preset: DebugTimePreset): number | undefined {
  const now = Date.now();
  if (preset === '1h') return now - 60 * 60 * 1000;
  if (preset === '6h') return now - 6 * 60 * 60 * 1000;
  if (preset === '24h') return now - 24 * 60 * 60 * 1000;
  if (preset === '7d') return now - 7 * 24 * 60 * 60 * 1000;
  return undefined;
}

function readStoredAirKind(): DebugAirKindFilter | undefined {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_AIR);
    if (raw === 'all') return undefined;
    if (raw && VALID_AIR_FILTERS.has(raw)) return raw as DebugAirKindFilter;
  } catch {
    // ignore storage errors
  }
  return 'airwaves';
}

function readStoredSortBy(): DebugSortField {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SORT_BY);
    if (
      raw === 'timestamp' || raw === 'air_kind' || raw === 'level' || raw === 'frame_type' ||
      raw === 'direction' || raw === 'from_node' || raw === 'portnum' || raw === 'decrypt_status' ||
      raw === 'rx_snr' || raw === 'rx_rssi' || raw === 'hops_used' || raw === 'packet_id'
    ) {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'timestamp';
}

function readStoredSortDir(): 'asc' | 'desc' {
  try {
    return localStorage.getItem(STORAGE_KEY_SORT_DIR) === 'asc' ? 'asc' : 'desc';
  } catch {
    return 'desc';
  }
}

function shortReasonTag(reason: string): string {
  switch (reason) {
    case 'nodedb_replay':
      return 'REPLAY';
    case 'phantom_internal':
      return 'INTERNAL';
    case 'local_admin_routing':
      return 'LOCAL';
    case 'duplicate':
      return 'DUP';
    case 'virtual_node_local_tx':
      return 'VN-LOCAL';
    default:
      return reason.toUpperCase();
  }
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
  const [total, setTotal] = useState<number>(0);
  const [counts, setCounts] = useState<RadioDebugSummaryCounts | null>(null);
  const [frameTypes, setFrameTypes] = useState<string[]>([]);
  const [nodeDebugLogApiEnabled, setNodeDebugLogApiEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [selectedLog, setSelectedLog] = useState<RadioDebugLog | null>(null);
  const [enabling, setEnabling] = useState(false);

  const [filters, setFilters] = useState<RadioDebugLogFilters>(() => ({
    air_kind: readStoredAirKind(),
    sort_by: readStoredSortBy(),
    sort: readStoredSortDir(),
  }));
  const [timePreset, setTimePreset] = useState<DebugTimePreset>('all');
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');
  const [presetSince, setPresetSince] = useState<number | undefined>(undefined);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_AIR, filters.air_kind ?? 'all');
      localStorage.setItem(STORAGE_KEY_SORT_BY, filters.sort_by ?? 'timestamp');
      localStorage.setItem(STORAGE_KEY_SORT_DIR, filters.sort ?? 'desc');
    } catch {
      // ignore
    }
  }, [filters.air_kind, filters.sort_by, filters.sort]);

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
  const loadedLimitRef = useRef(PAGE_SIZE);

  useEffect(() => {
    currentFiltersRef.current = effectiveFilters;
  }, [effectiveFilters, currentFiltersRef]);

  const fetchLogs = useCallback(async (limitOverride?: number) => {
    try {
      const limit = limitOverride ?? loadedLimitRef.current;
      const res = await getDebugLogs(0, limit, effectiveFilters);
      setLogs(res.logs);
      setTotal(res.total);
      if (res.counts) setCounts(res.counts);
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
    loadedLimitRef.current = PAGE_SIZE;
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    void fetchLogs(PAGE_SIZE);
  }, [fetchLogs, refreshToken]);

  const sortBy = filters.sort_by ?? 'timestamp';
  const sortDir = filters.sort ?? 'desc';
  // Pause automatic poll reshuffling while user is inspecting a packet or sorting by custom metric
  const shouldPoll = autoScroll && !selectedLog && sortBy === 'timestamp' && sortDir === 'desc';

  useEffect(() => {
    if (!shouldPoll) return;
    const id = setInterval(() => {
      void fetchLogs();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [shouldPoll, fetchLogs]);

  const handleLoadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const nextLimit = loadedLimitRef.current + PAGE_SIZE;
      loadedLimitRef.current = nextLimit;
      await fetchLogs(nextLimit);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleEnable = async () => {
    setEnabling(true);
    try {
      await onEnableDebugMode();
      await fetchLogs();
    } finally {
      setEnabling(false);
    }
  };

  const handleColumnSort = (field: DebugSortField) => {
    setFilters((f) => {
      const currentField = f.sort_by ?? 'timestamp';
      const currentDir = f.sort ?? 'desc';
      if (currentField === field) {
        return { ...f, sort: currentDir === 'asc' ? 'desc' : 'asc' };
      }
      const defaultDir: 'asc' | 'desc' =
        field === 'rx_rssi' || field === 'rx_snr' || field === 'level' || field === 'timestamp' ? 'desc' : 'asc';
      return { ...f, sort_by: field, sort: defaultDir };
    });
  };

  const resetFilters = () => {
    setFilters((f) => ({
      air_kind: undefined,
      sort_by: f.sort_by ?? 'timestamp',
      sort: f.sort ?? 'desc',
    }));
    setTimePreset('all');
    setPresetSince(undefined);
    setCustomFrom('');
    setCustomTo('');
  };

  const renderSortIcon = (field: DebugSortField) => {
    if (sortBy !== field) return null;
    return sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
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

  const airwavesTotal = counts ? counts.air_rx + counts.air_tx : null;
  const triageItems: Array<{ key: DebugAirKindFilter | 'all'; label: string; count: number | null }> = [
    {
      key: 'airwaves',
      label: t('packet_monitor.debug_stream.preset_airwaves', 'Airwaves (RX + TX)'),
      count: airwavesTotal,
    },
    {
      key: 'air_rx',
      label: t('packet_monitor.debug_stream.preset_air_rx', 'Incoming RF'),
      count: counts ? counts.air_rx : null,
    },
    {
      key: 'air_tx',
      label: t('packet_monitor.debug_stream.preset_air_tx', 'Outgoing RF'),
      count: counts ? counts.air_tx : null,
    },
    {
      key: 'mqtt',
      label: 'MQTT',
      count: counts ? counts.mqtt : null,
    },
    {
      key: 'issues',
      label: t('packet_monitor.debug_stream.preset_issues', 'Issues / Encrypted'),
      count: counts ? counts.issues : null,
    },
    {
      key: 'replay',
      label: t('packet_monitor.debug_stream.preset_replays', 'NodeDB Replays'),
      count: counts ? counts.replay : null,
    },
    {
      key: 'local',
      label: t('packet_monitor.debug_stream.preset_local', 'Local / Sync'),
      count: counts ? counts.local : null,
    },
    {
      key: 'all',
      label: t('packet_monitor.debug_stream.preset_all', 'All Stream'),
      count: counts ? counts.total : null,
    },
  ];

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

      <div className={styles.triageBar}>
        {triageItems.map((item) => {
          const isActive = (filters.air_kind ?? 'all') === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className={`${styles.triageChip} ${isActive ? styles.triageChipActive : ''}`}
              onClick={() =>
                setFilters((f) => ({
                  ...f,
                  air_kind: item.key === 'all' ? undefined : item.key,
                }))
              }
            >
              <span>{item.label}</span>
              {item.count != null && <span className={styles.triageCount}>({item.count})</span>}
            </button>
          );
        })}

        {filters.correlate_id !== undefined && (
          <button
            type="button"
            className={styles.correlateChip}
            onClick={() => setFilters((f) => ({ ...f, correlate_id: undefined }))}
            title={t('packet_monitor.inspector.clear_trace', 'Clear packet chain trace')}
          >
            <span>
              {t('packet_monitor.inspector.tracing_id', {
                id: `0x${(filters.correlate_id >>> 0).toString(16)}`,
                defaultValue: 'Chain: {{id}}',
              })}
            </span>
            <X size={12} />
          </button>
        )}
      </div>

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
            value={sortBy}
            onChange={(e) => setFilters((f) => ({ ...f, sort_by: e.target.value as DebugSortField }))}
            title={t('packet_monitor.debug_stream.sort_by_label', 'Sort field')}
          >
            <option value="timestamp">{t('packet_monitor.debug_stream.sort_field_time', 'Sort: Date / Time')}</option>
            <option value="air_kind">{t('packet_monitor.debug_stream.sort_field_air', 'Sort: Air / Origin')}</option>
            <option value="level">{t('packet_monitor.debug_stream.sort_field_level', 'Sort: Severity Level')}</option>
            <option value="portnum">{t('packet_monitor.debug_stream.sort_field_port', 'Sort: Packet Type')}</option>
            <option value="rx_snr">{t('packet_monitor.debug_stream.sort_field_snr', 'Sort: SNR')}</option>
            <option value="rx_rssi">{t('packet_monitor.debug_stream.sort_field_rssi', 'Sort: RSSI')}</option>
            <option value="hops_used">{t('packet_monitor.debug_stream.sort_field_hops', 'Sort: Hops')}</option>
            <option value="from_node">{t('packet_monitor.debug_stream.sort_field_node', 'Sort: Sender Node')}</option>
            <option value="packet_id">{t('packet_monitor.debug_stream.sort_field_packet_id', 'Sort: Packet ID')}</option>
          </select>

          <select
            className={styles.filterSelect}
            value={sortDir}
            onChange={(e) => setFilters((f) => ({ ...f, sort: e.target.value === 'asc' ? 'asc' : 'desc' }))}
            title={t('packet_monitor.sort_label', 'Sort direction')}
          >
            <option value="desc">{t('packet_monitor.sort_newest', 'Descending / Newest')}</option>
            <option value="asc">{t('packet_monitor.sort_oldest', 'Ascending / Oldest')}</option>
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

      <div className={styles.splitBody}>
        <div className={styles.tableWrap}>
          {loading ? (
            <div className={styles.empty}>{t('packet_monitor.loading')}</div>
          ) : logs.length === 0 ? (
            <div className={styles.empty}>
              {filters.air_kind === 'airwaves'
                ? t(
                    'packet_monitor.debug_stream.empty_airwaves',
                    'No live RF airwaves entries match the current filter. Switch to "All Stream" above to inspect ConfigSync, NodeDB replays, and firmware LogRecords.'
                  )
                : t(
                    'packet_monitor.debug_stream.empty',
                    'No debug stream entries logged yet.'
                  )}
            </div>
          ) : (
            <>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th
                      style={{ width: '62px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('timestamp')}
                    >
                      <span className={styles.sortHeaderContent}>
                        {t('packet_monitor.column.date')}
                        {renderSortIcon('timestamp')}
                      </span>
                    </th>
                    <th
                      style={{ width: '100px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('timestamp')}
                    >
                      <span className={styles.sortHeaderContent}>
                        {t('packet_monitor.column.time')}
                        {renderSortIcon('timestamp')}
                      </span>
                    </th>
                    <th
                      style={{ width: '82px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('air_kind')}
                    >
                      <span className={styles.sortHeaderContent}>
                        {t('packet_monitor.debug_stream.col_air', 'Air / Link')}
                        {renderSortIcon('air_kind')}
                      </span>
                    </th>
                    <th
                      style={{ width: '100px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('frame_type')}
                    >
                      <span className={styles.sortHeaderContent}>
                        {t('packet_monitor.debug_stream.col_frame', 'Frame')}
                        {renderSortIcon('frame_type')}
                      </span>
                    </th>
                    <th
                      style={{ width: '92px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('level')}
                    >
                      <span className={styles.sortHeaderContent}>
                        {t('packet_monitor.debug_stream.col_status', 'Status / Lvl')}
                        {renderSortIcon('level')}
                      </span>
                    </th>
                    <th
                      style={{ width: '140px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('portnum')}
                    >
                      <span className={styles.sortHeaderContent}>
                        {t('packet_monitor.debug_stream.col_source_port', 'Thread / Port')}
                        {renderSortIcon('portnum')}
                      </span>
                    </th>
                    <th
                      style={{ width: '64px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('rx_snr')}
                    >
                      <span className={styles.sortHeaderContent}>
                        SNR
                        {renderSortIcon('rx_snr')}
                      </span>
                    </th>
                    <th
                      style={{ width: '64px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('rx_rssi')}
                    >
                      <span className={styles.sortHeaderContent}>
                        RSSI
                        {renderSortIcon('rx_rssi')}
                      </span>
                    </th>
                    <th
                      style={{ width: '56px' }}
                      className={styles.sortableTh}
                      onClick={() => handleColumnSort('hops_used')}
                    >
                      <span className={styles.sortHeaderContent}>
                        {t('packet_monitor.column.hops')}
                        {renderSortIcon('hops_used')}
                      </span>
                    </th>
                    <th>{t('packet_monitor.debug_stream.col_summary', 'Readable Summary')}</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((row) => {
                    const explain = explainDebugPacket(row, t);
                    const rowReasons = row.debug_reason ? row.debug_reason.split(',').filter(Boolean) : [];
                    const isSelected = selectedLog?.id === row.id;
                    return (
                      <tr
                        key={row.id}
                        className={`${styles.row} ${isSelected ? styles.selectedRow : ''}`}
                        onClick={() => setSelectedLog(isSelected ? null : row)}
                      >
                        <td>{formatPacketDateColumn(row.timestamp, dateFormat, t('packet_monitor.today', 'Today'))}</td>
                        <td>{formatPacketTimestamp(row.timestamp, timeFormat)}</td>
                        <td>
                          <span
                            className={`${styles.badge} ${styles.clickableBadge} ${getAirBadgeClass(row.air_kind)}`}
                            title={
                              explain.travelsOverAir
                                ? t('packet_monitor.inspector.over_air', 'RF Airwaves')
                                : t('packet_monitor.inspector.local_link', 'Local USB / TCP')
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              if (row.air_kind) {
                                setFilters((f) => ({ ...f, air_kind: row.air_kind as DebugAirKindFilter }));
                              }
                            }}
                          >
                            {getAirKindLabel(row.air_kind, t)}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`${styles.badge} ${styles.clickableBadge}`}
                            title={explain.whatItIs}
                            onClick={(e) => {
                              e.stopPropagation();
                              setFilters((f) => ({ ...f, frame_type: row.frame_type }));
                            }}
                          >
                            {row.frame_type}
                          </span>
                        </td>
                        <td>{renderStatusOrLevel(row)}</td>
                        <td>
                          <span
                            className={row.portnum != null || row.log_source ? styles.clickableBadge : undefined}
                            title={`${explain.title}: ${explain.whatItIs}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (row.portnum != null) {
                                setFilters((f) => ({ ...f, portnum: row.portnum ?? undefined }));
                              } else if (row.log_source) {
                                setFilters((f) => ({ ...f, log_source: row.log_source ?? undefined }));
                              }
                            }}
                          >
                            {row.portnum_name ?? row.log_source ?? '-'}
                          </span>
                        </td>
                        <td>{row.rx_snr != null ? row.rx_snr.toFixed(1) : '-'}</td>
                        <td>{row.rx_rssi != null ? row.rx_rssi : '-'}</td>
                        <td>{row.hops_used != null ? row.hops_used : '-'}</td>
                        <td className={styles.summaryCell} title={`${explain.title} — ${row.summary}`}>
                          {rowReasons.map((r) => (
                            <span
                              key={r}
                              className={styles.reasonTag}
                              title={explainDebugReason(r, t)}
                            >
                              {shortReasonTag(r)}
                            </span>
                          ))}
                          {row.summary}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {logs.length < total && (
                <div className={styles.loadMoreBar}>
                  <button
                    type="button"
                    className={styles.loadMoreBtn}
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                  >
                    {loadingMore
                      ? t('packet_monitor.loading_more', 'Loading more…')
                      : t('packet_monitor.debug_stream.load_more', {
                          shown: logs.length,
                          total,
                          defaultValue: 'Load more ({{shown}} / {{total}})',
                        })}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {selectedLog && (
          <DebugPacketInspector
            log={selectedLog}
            onClose={() => setSelectedLog(null)}
            onFilterNode={(nodeNum) =>
              setFilters((f) => ({ ...f, node: nodeNum, air_kind: undefined }))
            }
            onFilterPortnum={(portnum) =>
              setFilters((f) => ({ ...f, portnum }))
            }
            onTracePacketId={(packetId) =>
              setFilters((f) => ({
                ...f,
                correlate_id: packetId,
                air_kind: undefined,
                sort_by: 'timestamp',
                sort: 'asc',
              }))
            }
          />
        )}
      </div>
    </div>
  );
};
