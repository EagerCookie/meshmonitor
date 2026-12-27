import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Copy, GitBranch, Filter, Radio, X } from 'lucide-react';
import type { RadioDebugLog } from '../../types/packet';
import {
  evaluateSignalQuality,
  explainDebugPacket,
  explainDebugReason,
  getAirKindLabel,
} from '../../utils/packetExplainer';
import styles from './DebugPacketInspector.module.css';
import streamStyles from './RadioDebugStreamView.module.css';

interface DebugPacketInspectorProps {
  log: RadioDebugLog;
  onClose: () => void;
  onFilterNode: (nodeNum: number) => void;
  onFilterPortnum: (portnum: number) => void;
  onTracePacketId: (packetId: number) => void;
}

type InspectorViewTab = 'readable' | 'json' | 'hex';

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

function formatNodeEndpoint(
  endpoint: unknown,
  fallbackNum: number | null | undefined,
): { label: string; num: number | null } {
  if (endpoint && typeof endpoint === 'object') {
    const obj = endpoint as Record<string, unknown>;
    const num = typeof obj.num === 'number' ? obj.num : (fallbackNum ?? null);
    const id = typeof obj.id === 'string' ? obj.id : '';
    const name = typeof obj.name === 'string' ? obj.name : '';
    if (name && id && name !== id) return { label: `${name} (${id})`, num };
    if (name || id) return { label: name || id, num };
  }
  if (fallbackNum != null) {
    const unsigned = fallbackNum >>> 0;
    return {
      label: unsigned === 0xffffffff ? 'broadcast' : `!${unsigned.toString(16).padStart(8, '0')}`,
      num: unsigned === 0xffffffff ? null : fallbackNum,
    };
  }
  return { label: '-', num: null };
}

function airBadgeClass(airKind: string | null | undefined): string {
  switch (airKind) {
    case 'air_rx':
      return streamStyles.airRxBadge;
    case 'air_tx':
      return streamStyles.airTxBadge;
    case 'mqtt':
      return streamStyles.airMqttBadge;
    case 'replay':
      return streamStyles.airReplayBadge;
    default:
      return streamStyles.airLocalBadge;
  }
}

export const DebugPacketInspector: React.FC<DebugPacketInspectorProps> = ({
  log,
  onClose,
  onFilterNode,
  onFilterPortnum,
  onTracePacketId,
}) => {
  const { t } = useTranslation();
  const [viewTab, setViewTab] = useState<InspectorViewTab>('readable');
  const [copied, setCopied] = useState(false);

  const parsed = useMemo(() => parseJsonSafe(log.details_json), [log.details_json]);
  const explanation = useMemo(() => explainDebugPacket(log, t), [log, t]);
  const signal = useMemo(() => evaluateSignalQuality(log.rx_snr, log.rx_rssi, t), [log.rx_snr, log.rx_rssi, t]);

  const fromEndpoint = useMemo(
    () => formatNodeEndpoint(parsed?.from, log.from_node),
    [parsed?.from, log.from_node]
  );
  const toEndpoint = useMemo(
    () => formatNodeEndpoint(parsed?.to, log.to_node),
    [parsed?.to, log.to_node]
  );

  const radioMeta = (parsed?.radio as Record<string, unknown> | undefined) ?? undefined;
  const decryptionMeta = (parsed?.decryption as Record<string, unknown> | undefined) ?? undefined;
  const reasons = useMemo(
    () => (log.debug_reason ? log.debug_reason.split(',').filter(Boolean) : []),
    [log.debug_reason]
  );

  const traceId = log.packet_id ?? log.request_id ?? null;

  const handleCopy = async () => {
    const content =
      viewTab === 'hex'
        ? (log.raw_hex ?? '')
        : viewTab === 'json'
          ? (parsed ? JSON.stringify(parsed, null, 2) : (log.details_json ?? ''))
          : `${log.summary}\n\n${parsed?.decoded_payload ? JSON.stringify(parsed.decoded_payload, null, 2) : ''}`;
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <aside className={styles.inspector} aria-label={t('packet_monitor.inspector.title', 'Packet Inspector')}>
      <div className={styles.header}>
        <div className={styles.headerTitleWrap}>
          <h4 className={styles.headerTitle}>{explanation.title}</h4>
          <div className={styles.badgesRow}>
            <span className={`${streamStyles.badge} ${airBadgeClass(log.air_kind)}`}>
              {getAirKindLabel(log.air_kind, t)}
            </span>
            <span className={streamStyles.badge}>{log.frame_type}</span>
            {log.portnum_name && <span className={streamStyles.badge}>{log.portnum_name}</span>}
            {log.decrypt_status === 'server' && (
              <span className={`${streamStyles.badge} ${streamStyles.badgeServer}`}>
                {t('packet_monitor.debug_stream.badge_server', 'DECRYPTED')}
              </span>
            )}
            {log.decrypt_status === 'encrypted' && (
              <span className={`${streamStyles.badge} ${streamStyles.badgeEncrypted}`}>
                {t('packet_monitor.debug_stream.badge_encrypted', 'ENCRYPTED')}
              </span>
            )}
          </div>
        </div>
        <button type="button" className="close-btn" onClick={onClose} aria-label={t('common.close')}>
          <X size={16} />
        </button>
      </div>

      <div className={styles.body}>
        <div className={styles.flowCard}>
          <div className={styles.flowDiagram}>
            <button
              type="button"
              className={styles.nodeChip}
              disabled={fromEndpoint.num == null}
              onClick={() => fromEndpoint.num != null && onFilterNode(fromEndpoint.num)}
              title={fromEndpoint.num != null ? t('packet_monitor.inspector.click_filter_node', 'Click to filter by this node') : undefined}
            >
              {fromEndpoint.label}
            </button>
            <span className={styles.flowArrow}>
              <Radio size={12} />
              <span>{typeof radioMeta?.transport === 'string' ? radioMeta.transport : log.direction.toUpperCase()}</span>
              <ArrowRight size={12} />
            </span>
            <button
              type="button"
              className={styles.nodeChip}
              disabled={toEndpoint.num == null}
              onClick={() => toEndpoint.num != null && onFilterNode(toEndpoint.num)}
              title={toEndpoint.num != null ? t('packet_monitor.inspector.click_filter_node', 'Click to filter by this node') : undefined}
            >
              {toEndpoint.label}
            </button>
          </div>

          <div className={styles.metricsRow}>
            {log.rx_snr != null && (
              <span className={styles.metricPill}>SNR: {log.rx_snr.toFixed(1)} dB</span>
            )}
            {log.rx_rssi != null && (
              <span className={styles.metricPill}>RSSI: {log.rx_rssi} dBm</span>
            )}
            {log.hops_used != null && (
              <span className={styles.metricPill}>
                {t('packet_monitor.inspector.hops_count', { count: log.hops_used, defaultValue: 'Hops: {{count}}' })}
              </span>
            )}
            {parsed?.channel != null && (
              <span className={styles.metricPill}>Ch: {String(parsed.channel)}</span>
            )}
            {signal && (
              <span
                className={`${styles.metricPill} ${
                  signal.tone === 'good'
                    ? styles.signalGood
                    : signal.tone === 'fair'
                      ? styles.signalFair
                      : styles.signalPoor
                }`}
              >
                {signal.label}
              </span>
            )}
            {typeof decryptionMeta?.channel_name === 'string' && (
              <span className={`${styles.metricPill} ${styles.signalGood}`}>
                {t('packet_monitor.inspector.key_channel', {
                  channel: decryptionMeta.channel_name,
                  defaultValue: 'Key: {{channel}}',
                })}
              </span>
            )}
          </div>
        </div>

        <div className={styles.explainCard}>
          <div className={styles.explainHeading}>
            <span>{t('packet_monitor.inspector.how_it_works', 'What this packet is & how it works')}</span>
            <span className={`${styles.airTag} ${explanation.travelsOverAir ? styles.airTagActive : ''}`}>
              {explanation.travelsOverAir
                ? t('packet_monitor.inspector.over_air', 'RF Airwaves')
                : t('packet_monitor.inspector.local_link', 'Local USB / TCP')}
            </span>
          </div>
          <div>{explanation.whatItIs}</div>
          <div style={{ color: 'var(--color-text-subtle)' }}>{explanation.howItWorks}</div>
        </div>

        {reasons.map((reason) => (
          <div key={reason} className={styles.reasonBanner}>
            {explainDebugReason(reason, t)}
          </div>
        ))}

        <div className={styles.actionsBar}>
          {traceId != null && traceId > 0 && (
            <button
              type="button"
              className={styles.actionPill}
              onClick={() => onTracePacketId(traceId)}
            >
              <GitBranch size={12} />
              <span>
                {t('packet_monitor.inspector.trace_packet', {
                  id: `0x${(traceId >>> 0).toString(16)}`,
                  defaultValue: 'Trace chain {{id}}',
                })}
              </span>
            </button>
          )}
          {log.portnum != null && (
            <button
              type="button"
              className={styles.actionPill}
              onClick={() => log.portnum != null && onFilterPortnum(log.portnum)}
            >
              <Filter size={12} />
              <span>
                {t('packet_monitor.inspector.only_port', {
                  port: log.portnum_name || String(log.portnum),
                  defaultValue: 'Only {{port}}',
                })}
              </span>
            </button>
          )}
        </div>

        <div className={styles.viewTabs}>
          <div className={styles.tabBtns}>
            <button
              type="button"
              className={`${styles.tabBtn} ${viewTab === 'readable' ? styles.tabBtnActive : ''}`}
              onClick={() => setViewTab('readable')}
            >
              {t('packet_monitor.inspector.tab_readable', 'Readable')}
            </button>
            <button
              type="button"
              className={`${styles.tabBtn} ${viewTab === 'json' ? styles.tabBtnActive : ''}`}
              onClick={() => setViewTab('json')}
            >
              JSON
            </button>
            {log.raw_hex && (
              <button
                type="button"
                className={`${styles.tabBtn} ${viewTab === 'hex' ? styles.tabBtnActive : ''}`}
                onClick={() => setViewTab('hex')}
              >
                Raw Hex ({Math.floor(log.raw_hex.length / 2)} B)
              </button>
            )}
          </div>
          <button type="button" className={streamStyles.copyBtn} onClick={handleCopy}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? t('common.copied') : t('common.copy')}</span>
          </button>
        </div>

        {viewTab === 'readable' && (
          <>
            <pre className={styles.preBlock}>{log.summary}</pre>
            {parsed?.decoded_payload !== undefined && parsed?.decoded_payload !== null && (
              <pre className={styles.preBlock}>
                {typeof parsed.decoded_payload === 'string'
                  ? parsed.decoded_payload
                  : JSON.stringify(parsed.decoded_payload, null, 2)}
              </pre>
            )}
            <div className={styles.kvList}>
              <div className={styles.kvRow}>
                <span className={styles.kvKey}>{t('packet_monitor.debug_stream.field_timestamp', 'Timestamp')}</span>
                <span className={styles.kvVal}>{new Date(log.timestamp).toLocaleString()}</span>
              </div>
              {log.packet_id != null && (
                <div className={styles.kvRow}>
                  <span className={styles.kvKey}>Packet ID</span>
                  <span className={styles.kvVal}>
                    {log.packet_id} (0x{(log.packet_id >>> 0).toString(16)})
                  </span>
                </div>
              )}
              {log.request_id != null && (
                <div className={styles.kvRow}>
                  <span className={styles.kvKey}>Request / Reply ID</span>
                  <span className={styles.kvVal}>
                    {log.request_id} (0x{(log.request_id >>> 0).toString(16)})
                  </span>
                </div>
              )}
              {log.log_source && (
                <div className={styles.kvRow}>
                  <span className={styles.kvKey}>{t('packet_monitor.debug_stream.col_source', 'Thread')}</span>
                  <span className={styles.kvVal}>{log.log_source}</span>
                </div>
              )}
              {log.from_radio_id != null && (
                <div className={styles.kvRow}>
                  <span className={styles.kvKey}>FromRadio ID</span>
                  <span className={styles.kvVal}>{log.from_radio_id}</span>
                </div>
              )}
            </div>
          </>
        )}

        {viewTab === 'json' && (
          <pre className={styles.preBlock}>
            {parsed ? JSON.stringify(parsed, null, 2) : (log.details_json ?? '-')}
          </pre>
        )}

        {viewTab === 'hex' && (
          <pre className={styles.preBlock}>{log.raw_hex ?? '-'}</pre>
        )}
      </div>
    </aside>
  );
};
