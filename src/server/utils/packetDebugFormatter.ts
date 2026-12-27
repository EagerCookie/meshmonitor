/**
 * Formatting, sanitization, and summary helpers for verbose/debug packet
 * logging (Packet Monitor + Radio Debug Stream).
 */
import {
  PortNum,
  getRoutingErrorName,
  getStoreForwardRequestResponseName,
  StoreForwardRequestResponse,
} from '../constants/meshtastic.js';
import meshtasticProtobufService, { formatTakPreview, formatTakV2Preview } from '../meshtasticProtobufService.js';
import { safeJson } from './redactSecrets.js';

export const LOG_RECORD_LEVEL_NAMES: Record<number, string> = {
  0: 'UNSET',
  5: 'TRACE',
  10: 'DEBUG',
  20: 'INFO',
  30: 'WARNING',
  40: 'ERROR',
  50: 'CRITICAL',
};

export function getLogRecordLevelName(level: number | null | undefined): string | null {
  if (level == null) return null;
  return LOG_RECORD_LEVEL_NAMES[level] ?? `LEVEL_${level}`;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

/**
 * Recursively normalize decoded protobuf values for JSON storage so raw byte
 * buffers become compact hex summaries rather than `{"0": 12, "1": ...}` maps,
 * and bigints serialize safely.
 */
export function sanitizePayloadForJson(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value !== 'object') return value;
  if (depth > 8) return '[max-depth]';

  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    const buf = Buffer.from(value);
    const hex = buf.toString('hex');
    return {
      raw_hex: hex.length > 512 ? `${hex.slice(0, 512)}…` : hex,
      byte_length: buf.length,
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizePayloadForJson(item, depth + 1));
  }

  const obj = value as JsonRecord;
  const out: JsonRecord = {};
  for (const key of Object.keys(obj)) {
    if (typeof obj[key] === 'function') continue;
    out[key] = sanitizePayloadForJson(obj[key], depth + 1);
  }
  return out;
}

function summarizeAdminMessage(admin: JsonRecord): string {
  const variantKeys = [
    'getChannelRequest', 'getChannelResponse',
    'getOwnerRequest', 'getOwnerResponse',
    'getConfigRequest', 'getConfigResponse',
    'getModuleConfigRequest', 'getModuleConfigResponse',
    'getCannedMessageModuleMessagesRequest', 'getCannedMessageModuleMessagesResponse',
    'getRingtoneRequest', 'getRingtoneResponse',
    'getDeviceConnectionStatusRequest', 'getDeviceConnectionStatusResponse',
    'setHamMode', 'getNodeRemoteHardwarePinsRequest', 'getNodeRemoteHardwarePinsResponse',
    'enterDfuModeRequest', 'deleteFileRequest', 'setScale', 'backupPreferences', 'restorePreferences',
    'removeByNodenum', 'setFavoriteNode', 'removeFavoriteNode', 'setIgnoredNode', 'removeIgnoredNode',
    'toggleFavoriteNode', 'setOwner', 'setChannel', 'setConfig', 'setModuleConfig',
    'setCannedMessageModuleMessages', 'setRingtoneMessage',
    'beginEditSettings', 'commitEditSettings',
    'rebootOtaSeconds', 'exitSimulator', 'rebootSeconds', 'shutdownSeconds',
    'factoryResetDevice', 'nodedbReset', 'factoryResetConfig',
    'getDeviceMetadataRequest', 'getDeviceMetadataResponse',
    'setTimeOnly', 'getUiConfigRequest', 'getUiConfigResponse', 'storeUiConfig',
    'addContact', 'keyVerification', 'setFixedPosition', 'removeFixedPosition',
  ];

  for (const key of variantKeys) {
    const val = admin[key];
    if (val !== undefined && val !== null && val !== false && val !== 0) {
      const sub = asRecord(val);
      if (sub) {
        const subKeys = Object.keys(sub).filter((k) => sub[k] !== undefined);
        if (subKeys.length > 0) {
          return `[Admin: ${key} (${subKeys.slice(0, 3).join(', ')})]`;
        }
      }
      return `[Admin: ${key}]`;
    }
  }
  return '[AdminMessage]';
}

export function formatRichPayloadPreview(
  portnum: number,
  portnumName: string,
  processedPayload: unknown,
  rawPayloadBytes?: Uint8Array | null,
): string {
  try {
    if (
      (portnum === PortNum.TEXT_MESSAGE_APP ||
        portnum === PortNum.DETECTION_SENSOR_APP ||
        portnum === PortNum.ALERT_APP ||
        portnum === PortNum.REPLY_APP ||
        portnum === PortNum.RANGE_TEST_APP) &&
      typeof processedPayload === 'string'
    ) {
      const prefix = portnum === PortNum.TEXT_MESSAGE_APP ? '' : `[${portnumName.replace(/_APP$/, '')}] `;
      return `${prefix}${processedPayload}`.substring(0, 120);
    }

    const obj = asRecord(processedPayload);

    if (portnum === PortNum.POSITION_APP) {
      if (obj && (obj.latitudeI !== undefined || obj.longitudeI !== undefined || obj.latitude_i !== undefined || obj.longitude_i !== undefined)) {
        const lat = Number(obj.latitudeI || obj.latitude_i || 0);
        const lon = Number(obj.longitudeI || obj.longitude_i || 0);
        return `[Position: ${(lat / 1e7).toFixed(5)}°, ${(lon / 1e7).toFixed(5)}°]`;
      }
      return '[Position update]';
    }

    if (portnum === PortNum.NODEINFO_APP) {
      const longName = obj?.longName || obj?.long_name;
      const shortName = obj?.shortName || obj?.short_name;
      if (longName || shortName) {
        return `[NodeInfo: ${String(longName || shortName)}]`;
      }
      return '[NodeInfo update]';
    }

    if (portnum === PortNum.ROUTING_APP) {
      const errReason = obj?.errorReason ?? obj?.error_reason;
      if (errReason !== undefined && errReason !== null) {
        return errReason === 0
          ? '[Routing: ACK]'
          : `[Routing: NAK (${getRoutingErrorName(Number(errReason))})]`;
      }
      const req = asRecord(obj?.routeRequest ?? obj?.route_request);
      if (req) {
        const hops = Array.isArray(req.route) ? req.route.length : 0;
        return `[Routing: RouteRequest (${hops} hops)]`;
      }
      const rep = asRecord(obj?.routeReply ?? obj?.route_reply);
      if (rep) {
        const hops = Array.isArray(rep.route) ? rep.route.length : 0;
        return `[Routing: RouteReply (${hops} hops)]`;
      }
      return '[Routing]';
    }

    if (portnum === PortNum.ADMIN_APP && obj && !(processedPayload instanceof Uint8Array)) {
      return summarizeAdminMessage(obj);
    }

    if (portnum === PortNum.TELEMETRY_APP) {
      let telemetryType = 'Unknown';
      if (obj?.deviceMetrics || obj?.device_metrics) telemetryType = 'Device';
      else if (obj?.environmentMetrics || obj?.environment_metrics) telemetryType = 'Environment';
      else if (obj?.airQualityMetrics || obj?.air_quality_metrics) telemetryType = 'Air Quality';
      else if (obj?.powerMetrics || obj?.power_metrics) telemetryType = 'Power';
      else if (obj?.localStats || obj?.local_stats) telemetryType = 'Local Stats';
      else if (obj?.healthMetrics || obj?.health_metrics) telemetryType = 'Health';
      else if (obj?.hostMetrics || obj?.host_metrics) telemetryType = 'Host';
      else if (obj?.trafficManagementStats || obj?.traffic_management_stats) telemetryType = 'TrafficManagement';
      return `[Telemetry: ${telemetryType}]`;
    }

    if (portnum === PortNum.PAXCOUNTER_APP) {
      return `[Paxcounter: WiFi=${Number(obj?.wifi || 0)}, BLE=${Number(obj?.ble || 0)}]`;
    }

    if (portnum === PortNum.TRACEROUTE_APP) {
      const routeCount = Array.isArray(obj?.route) ? obj.route.length : 0;
      const routeBack = obj?.routeBack ?? obj?.route_back;
      const backCount = Array.isArray(routeBack) ? routeBack.length : 0;
      if (routeCount > 0 || backCount > 0) {
        return `[Traceroute: ${routeCount} fwd / ${backCount} back hop(s)]`;
      }
      return '[Traceroute]';
    }

    if (portnum === PortNum.WAYPOINT_APP) {
      const wpExpire = Number(obj?.expire ?? 0);
      const nowSec = Math.floor(Date.now() / 1000);
      if (wpExpire > 0 && wpExpire <= nowSec) {
        return `[Waypoint delete: id=${String(obj?.id)}]`;
      }
      return `[Waypoint: id=${String(obj?.id ?? '?')} ${String(obj?.name ?? '')}]`.trim();
    }

    if (portnum === PortNum.NEIGHBORINFO_APP) {
      const count = Array.isArray(obj?.neighbors) ? obj.neighbors.length : 0;
      return `[NeighborInfo: ${count} neighbor(s)]`;
    }

    if (portnum === PortNum.NODE_STATUS_APP) {
      const text = typeof obj?.status === 'string' ? obj.status.substring(0, 80) : '';
      return text ? `[NodeStatus: "${text}"]` : '[NodeStatus]';
    }

    if (portnum === PortNum.MESH_BEACON_APP) {
      const text = typeof obj?.message === 'string' ? obj.message.substring(0, 60) : '';
      const offers: string[] = [];
      const offerCh = asRecord(obj?.offerChannel ?? obj?.offer_channel);
      const offerChannelName = offerCh?.name;
      if (typeof offerChannelName === 'string' && offerChannelName) offers.push(`channel "${offerChannelName}"`);
      const offerPreset = obj?.offerPreset ?? obj?.offer_preset;
      if (offerPreset !== undefined && offerPreset !== null) offers.push(`preset ${String(offerPreset)}`);
      const offerSuffix = offers.length > 0 ? ` (offers ${offers.join(', ')})` : '';
      return `[MeshBeacon: "${text}"${offerSuffix}]`;
    }

    if (portnum === PortNum.STORE_FORWARD_APP) {
      const rrVal = Number(obj?.rr ?? obj?.requestResponse ?? 0);
      const rrName = getStoreForwardRequestResponseName(rrVal);
      if (rrVal === StoreForwardRequestResponse.ROUTER_TEXT_DIRECT || rrVal === StoreForwardRequestResponse.ROUTER_TEXT_BROADCAST) {
        const textBytes = obj?.text;
        const preview = textBytes ? new TextDecoder('utf-8').decode(textBytes instanceof Uint8Array ? textBytes : new Uint8Array(textBytes as ArrayLike<number>)).substring(0, 60) : '';
        return `[S&F ${rrName}: "${preview}"]`;
      }
      if (rrVal === StoreForwardRequestResponse.ROUTER_HEARTBEAT) {
        const hb = asRecord(obj?.heartbeat);
        return `[S&F Heartbeat: period=${Number(hb?.period ?? 0)}s]`;
      }
      if (rrVal === StoreForwardRequestResponse.ROUTER_STATS) {
        const st = asRecord(obj?.stats);
        return `[S&F Stats: saved=${Number(st?.messagesSaved ?? 0)}/${Number(st?.messagesMax ?? 0)}]`;
      }
      if (rrVal === StoreForwardRequestResponse.ROUTER_HISTORY) {
        const hist = asRecord(obj?.history);
        return `[S&F History: ${Number(hist?.historyMessages ?? 0)} msgs]`;
      }
      return `[S&F ${rrName}]`;
    }

    if (portnum === PortNum.ATAK_PLUGIN) {
      return formatTakPreview(processedPayload, rawPayloadBytes?.length ?? 0);
    }

    if (portnum === PortNum.ATAK_PLUGIN_V2 && rawPayloadBytes) {
      return formatTakV2Preview(processedPayload, rawPayloadBytes);
    }

    if (portnum === PortNum.ATAK_FORWARDER) {
      return `[ATAK Forwarder (not decoded), ${rawPayloadBytes?.length ?? 0} bytes]`;
    }

    if (portnum === PortNum.REMOTE_HARDWARE_APP) {
      return `[RemoteHardware: type=${String(obj?.type ?? '?')} mask=${String(obj?.gpioMask ?? obj?.gpio_mask ?? 0)}]`;
    }

    if (portnum === PortNum.MAP_REPORT_APP) {
      const name = obj?.longName || obj?.shortName || '';
      return name ? `[MapReport: ${String(name)}]` : '[MapReport]';
    }

    if (portnum === PortNum.POWERSTRESS_APP) {
      return `[PowerStress: cmd=${String(obj?.cmd ?? '?')}]`;
    }

    if (portnum === PortNum.KEY_VERIFICATION_APP) {
      return `[KeyVerification: nonce=${String(obj?.nonce ?? '?')} stage=${obj?.hash1 ? 'hash1' : obj?.hash2 ? 'hash2' : 'init'}]`;
    }

    if (portnum === PortNum.TEXT_MESSAGE_COMPRESSED_APP) {
      return `[CompressedText, ${rawPayloadBytes?.length ?? 0} bytes]`;
    }

    if (portnum === PortNum.SERIAL_APP) {
      if (typeof obj?.text === 'string' && obj.text.length > 0) {
        return `[Serial] ${obj.text.substring(0, 80)}`;
      }
      return `[Serial, ${rawPayloadBytes?.length ?? Number(obj?.byteLength ?? 0)} bytes]`;
    }

    return `[${portnumName}]`;
  } catch {
    return `[${portnumName}]`;
  }
}

export type DebugAirKind = 'air_rx' | 'air_tx' | 'mqtt' | 'replay' | 'local';

export interface FormattedDebugEntry {
  frame_type: string;
  level: number | null;
  level_name: string | null;
  log_source: string | null;
  portnum?: number | null;
  portnum_name?: string | null;
  from_node?: number | null;
  to_node?: number | null;
  decrypt_status?: string | null;
  air_kind?: DebugAirKind | null;
  packet_id?: number | null;
  request_id?: number | null;
  rx_snr?: number | null;
  rx_rssi?: number | null;
  hops_used?: number | null;
  debug_reason?: string | null;
  summary: string;
  details_json: string;
}

const ANSI_ESCAPE_RE = new RegExp('\\u001b\\[[0-9;]*[A-Za-z]', 'g');

export function stripAnsiCodes(value: string): string {
  return value.replace(ANSI_ESCAPE_RE, '').replace(/\r?\n$/, '').trimEnd();
}

function fmtNodeHex(n: unknown): string {
  if (typeof n !== 'number' && typeof n !== 'bigint') return '?';
  const num = Number(n) >>> 0;
  return num === 0xffffffff ? 'broadcast' : `!${num.toString(16).padStart(8, '0')}`;
}

function formatNodeDisplay(nodeNum: number | null | undefined, label?: string | null): string {
  if (nodeNum == null || nodeNum === 0) return '?';
  const num = nodeNum >>> 0;
  if (num === 0xffffffff) return 'broadcast';
  const hex = `!${num.toString(16).padStart(8, '0')}`;
  return label && label !== hex ? `${label} (${hex})` : hex;
}

function formatTransportLabel(transport: number | undefined | null): string | null {
  switch (transport) {
    case 0: return 'Internal';
    case 1: return 'LoRa';
    case 2: return 'LoRa_Alt';
    case 3: return 'SHA1';
    case 4: return 'Multicast_UDP';
    case 5: return 'MQTT';
    case 6: return 'UDP';
    case 7: return 'API';
    default: return null;
  }
}

export interface MeshPacketDebugInput {
  packetId?: number | null;
  fromNum: number;
  toNum?: number | null;
  fromLabel?: string | null;
  toLabel?: string | null;
  channel?: number | null;
  portnum: number;
  portnumName: string;
  isEncrypted: boolean;
  decryptedBy: 'node' | 'server' | null;
  decryptedChannelName?: string | null;
  decryptedChannelId?: number | null;
  decodedPayload?: unknown;
  payloadPreview?: string | null;
  rxSnr?: number | null;
  rxRssi?: number | null;
  hopLimit?: number | null;
  hopStart?: number | null;
  relayNode?: number | null;
  transportMechanism?: number | null;
  viaMqtt?: boolean;
  pkiEncrypted?: boolean;
  encryptedBytesLength?: number | null;
  rawPayloadBytes?: Uint8Array | null;
  requestId?: number | null;
  replyId?: number | null;
  debugReasons?: string[];
  direction?: 'rx' | 'tx';
}

export function formatMeshPacketDebugEntry(input: MeshPacketDebugInput): FormattedDebugEntry {
  const fromDisplay = formatNodeDisplay(input.fromNum, input.fromLabel);
  const toDisplay = formatNodeDisplay(input.toNum, input.toLabel);
  const transportLabel = formatTransportLabel(input.transportMechanism);
  const hopsUsed = input.hopStart != null && input.hopLimit != null
    ? `${input.hopStart - input.hopLimit}/${input.hopStart}h`
    : null;

  const rfMeta: string[] = [];
  if (transportLabel) rfMeta.push(transportLabel);
  if (input.channel != null) rfMeta.push(`ch=${input.channel}`);
  if (input.rxSnr != null) rfMeta.push(`SNR=${Number(input.rxSnr).toFixed(1)}`);
  if (input.rxRssi != null) rfMeta.push(`RSSI=${input.rxRssi}`);
  if (hopsUsed) rfMeta.push(hopsUsed);

  const decryptStatus = input.direction === 'tx'
    ? 'tx'
    : input.isEncrypted
      ? 'encrypted'
      : input.decryptedBy === 'server'
        ? 'server'
        : 'node';

  const decryptTag = input.isEncrypted
    ? (input.pkiEncrypted ? '[PKI Encrypted]' : '[Encrypted]')
    : input.decryptedBy === 'server'
      ? `[Decrypted: ${input.decryptedChannelName || 'Server'}]`
      : null;

  const debugTag = input.debugReasons && input.debugReasons.length > 0
    ? `[${input.debugReasons.join(',')}]`
    : null;

  const previewText = input.isEncrypted
    ? `${input.encryptedBytesLength ?? 0} encrypted bytes`
    : (input.payloadPreview || `[${input.portnumName}]`);

  const portLabel = input.isEncrypted ? 'ENCRYPTED' : input.portnumName;
  const headerTags = [decryptTag, debugTag].filter(Boolean).join(' ');
  const rfStr = rfMeta.length > 0 ? ` (${rfMeta.join(', ')})` : '';
  const summary = `[${portLabel}] ${fromDisplay} -> ${toDisplay}${rfStr}${headerTags ? ` ${headerTags}` : ''}: ${previewText}`.substring(0, 480);

  const structured: JsonRecord = {
    packet_id: input.packetId ?? null,
    id_hex: input.packetId != null ? `0x${(Number(input.packetId) >>> 0).toString(16)}` : null,
    from: { num: input.fromNum, id: fmtNodeHex(input.fromNum), name: input.fromLabel ?? null },
    to: input.toNum != null ? { num: input.toNum, id: fmtNodeHex(input.toNum), name: input.toLabel ?? null } : null,
    channel: input.channel ?? null,
    portnum: input.portnum,
    portnum_name: input.portnumName,
    decryption: {
      status: decryptStatus,
      channel_id: input.decryptedChannelId ?? null,
      channel_name: input.decryptedChannelName ?? null,
      pki_encrypted: input.pkiEncrypted ?? false,
    },
    preview: previewText,
    ...(input.decodedPayload !== undefined && input.decodedPayload !== null
      ? { decoded_payload: sanitizePayloadForJson(input.decodedPayload) }
      : {}),
    radio: {
      transport: transportLabel,
      rx_snr: input.rxSnr ?? null,
      rx_rssi: input.rxRssi ?? null,
      hop_limit: input.hopLimit ?? null,
      hop_start: input.hopStart ?? null,
      relay_node: input.relayNode ?? null,
      via_mqtt: input.viaMqtt ?? false,
    },
    ...(input.requestId ? { request_id: input.requestId } : {}),
    ...(input.replyId ? { reply_id: input.replyId } : {}),
    ...(input.debugReasons && input.debugReasons.length > 0 ? { debug_reasons: input.debugReasons } : {}),
  };

  const hopsUsedNum = input.hopStart != null && input.hopLimit != null && input.hopStart >= input.hopLimit
    ? input.hopStart - input.hopLimit
    : null;
  const reasons = input.debugReasons ?? [];
  let airKind: DebugAirKind = 'air_rx';
  if (reasons.includes('nodedb_replay')) {
    airKind = 'replay';
  } else if (reasons.includes('local_admin_routing') || reasons.includes('phantom_internal')) {
    airKind = 'local';
  } else if (input.direction === 'tx') {
    airKind = 'air_tx';
  } else if (input.viaMqtt === true || input.transportMechanism === 5) {
    airKind = 'mqtt';
  }

  return {
    frame_type: 'meshPacket',
    level: input.isEncrypted ? 30 : 20,
    level_name: input.isEncrypted ? 'WARNING' : 'INFO',
    log_source: input.decryptedBy === 'server' ? 'ServerDecrypt' : 'PhoneAPI',
    portnum: input.isEncrypted ? null : input.portnum,
    portnum_name: input.isEncrypted ? 'ENCRYPTED' : input.portnumName,
    from_node: input.fromNum,
    to_node: input.toNum ?? null,
    decrypt_status: decryptStatus,
    air_kind: airKind,
    packet_id: input.packetId != null ? Number(input.packetId) >>> 0 : null,
    request_id: (input.requestId ?? input.replyId) != null ? Number(input.requestId ?? input.replyId) >>> 0 : null,
    rx_snr: input.rxSnr != null && Number.isFinite(Number(input.rxSnr)) ? Number(input.rxSnr) : null,
    rx_rssi: input.rxRssi != null && Number.isFinite(Number(input.rxRssi)) ? Math.round(Number(input.rxRssi)) : null,
    hops_used: hopsUsedNum,
    debug_reason: reasons.length > 0 ? reasons.join(',').slice(0, 128) : null,
    summary,
    details_json: safeJson(structured),
  };
}

export interface ToRadioDebugInput {
  toRadio: unknown;
  localNodeNum?: number | null;
  localNodeLabel?: string | null;
  toNodeLabel?: string | null;
  label?: string;
  byteLength?: number;
  decodedPayload?: unknown;
  payloadPreview?: string | null;
}

export function formatToRadioDebugEntry(input: ToRadioDebugInput): FormattedDebugEntry {
  const obj = asRecord(input.toRadio);
  const pkt = asRecord(obj?.packet);

  if (pkt) {
    const decoded = asRecord(pkt.decoded);
    const fromNum = pkt.from != null ? Number(pkt.from) >>> 0 : (input.localNodeNum ?? 0);
    const toNum = pkt.to != null ? Number(pkt.to) >>> 0 : 0xffffffff;
    const portnum = decoded?.portnum != null
      ? meshtasticProtobufService.normalizePortNum(decoded.portnum as number | string)
      : 0;
    const portnumName = meshtasticProtobufService.getPortNumName(portnum);
    const preview = input.payloadPreview || `[${portnumName}]`;
    const fromDisplay = formatNodeDisplay(fromNum, input.localNodeLabel);
    const toDisplay = formatNodeDisplay(toNum, input.toNodeLabel);
    const ch = pkt.channel ?? 0;

    const isSelfOnly = input.label === 'LocalAdminPacket' || (fromNum !== 0 && fromNum === toNum);
    const reqId = decoded?.requestId ?? decoded?.replyId ?? null;

    return {
      frame_type: 'toRadio',
      level: 20,
      level_name: 'INFO',
      log_source: input.label || 'ToRadio',
      portnum,
      portnum_name: portnumName,
      from_node: fromNum || null,
      to_node: toNum,
      decrypt_status: 'tx',
      air_kind: isSelfOnly ? 'local' : 'air_tx',
      packet_id: pkt.id != null ? Number(pkt.id) >>> 0 : null,
      request_id: reqId != null ? Number(reqId) >>> 0 : null,
      summary: `TX [${portnumName}] ${fromDisplay} -> ${toDisplay} (ch=${String(ch)}): ${preview}`.substring(0, 480),
      details_json: safeJson({
        label: input.label ?? null,
        packet_id: pkt.id ?? null,
        from: fromNum ? { num: fromNum, id: fmtNodeHex(fromNum), name: input.localNodeLabel ?? null } : null,
        to: { num: toNum, id: fmtNodeHex(toNum), name: input.toNodeLabel ?? null },
        channel: ch,
        portnum,
        portnum_name: portnumName,
        preview,
        ...(input.decodedPayload !== undefined && input.decodedPayload !== null
          ? { decoded_payload: sanitizePayloadForJson(input.decodedPayload) }
          : {}),
        want_ack: pkt.wantAck ?? false,
        hop_limit: pkt.hopLimit ?? null,
      }),
    };
  }

  const sanitized = sanitizePayloadForJson(input.toRadio);
  if (obj?.wantConfigId !== undefined) {
    return {
      frame_type: 'toRadio',
      level: 10,
      level_name: 'DEBUG',
      log_source: 'ToRadio',
      decrypt_status: 'tx',
      air_kind: 'local',
      summary: `TX WantConfigId nonce=${String(obj.wantConfigId)}`,
      details_json: safeJson(sanitized),
    };
  }

  if (obj?.heartbeat) {
    return {
      frame_type: 'toRadio',
      level: 5,
      level_name: 'TRACE',
      log_source: 'ToRadio',
      decrypt_status: 'tx',
      air_kind: 'local',
      summary: 'TX Heartbeat',
      details_json: safeJson(sanitized),
    };
  }

  const keys = obj ? Object.keys(obj).filter((k) => k !== 'payloadVariant' && obj[k] !== undefined) : [];
  return {
    frame_type: 'toRadio',
    level: 10,
    level_name: 'DEBUG',
    log_source: 'ToRadio',
    decrypt_status: 'tx',
    air_kind: 'local',
    summary: input.label
      ? `TX ${input.label}`
      : `TX ToRadio (${keys.join(', ') || `${input.byteLength ?? 0} bytes`})`,
    details_json: safeJson(sanitized),
  };
}

export function formatFromRadioDebugEntry(
  parsedType: string,
  data: unknown,
  lastLogMeta?: { source?: string; level?: number },
): FormattedDebugEntry {
  const sanitized = sanitizePayloadForJson(data);
  const details_json = safeJson(sanitized);
  const obj = asRecord(data);

  if (parsedType === 'logRecord') {
    const level = typeof obj?.level === 'number' ? obj.level : (lastLogMeta?.level ?? 20);
    const level_name = getLogRecordLevelName(level);
    const log_source = typeof obj?.source === 'string' && obj.source.length > 0
      ? obj.source
      : (lastLogMeta?.source ?? null);
    const rawMsg = typeof obj?.message === 'string' ? obj.message : '';
    const msg = stripAnsiCodes(rawMsg);
    const prefix = log_source ? `[${log_source}] ` : '';
    const cleanRecord = asRecord(sanitized);
    const cleanDetails = cleanRecord
      ? safeJson({ ...cleanRecord, message: msg, ...(log_source ? { source: log_source } : {}), level, level_name })
      : details_json;
    return {
      frame_type: 'logRecord',
      level,
      level_name,
      log_source,
      summary: `${prefix}${msg}`.substring(0, 480) || '[LogRecord]',
      details_json: cleanDetails,
    };
  }

  if (parsedType === 'meshPacket') {
    const fromNum = typeof obj?.from === 'number' ? obj.from >>> 0 : 0;
    const toNum = typeof obj?.to === 'number' ? obj.to >>> 0 : null;
    const fromStr = fmtNodeHex(obj?.from);
    const toStr = fmtNodeHex(obj?.to);
    const decoded = asRecord(obj?.decoded);
    const isEnc = !decoded && !!obj?.encrypted;
    const port = isEnc
      ? 'ENCRYPTED'
      : meshtasticProtobufService.getPortNumName(typeof decoded?.portnum === 'number' || typeof decoded?.portnum === 'string' ? decoded.portnum : 0);
    const portNum = isEnc ? null : meshtasticProtobufService.normalizePortNum(
      typeof decoded?.portnum === 'number' || typeof decoded?.portnum === 'string' ? decoded.portnum : 0
    );
    const idHex = obj?.id != null ? `id=0x${(Number(obj.id) >>> 0).toString(16)}` : '';
    const snrStr = obj?.rxSnr != null ? `SNR=${Number(obj.rxSnr).toFixed(1)}` : '';
    const rssiStr = obj?.rxRssi != null ? `RSSI=${String(obj.rxRssi)}` : '';
    const parts = [`${fromStr} -> ${toStr}`, idHex, snrStr, rssiStr].filter(Boolean);
    return {
      frame_type: 'meshPacket',
      level: 20,
      level_name: 'INFO',
      log_source: 'PhoneAPI',
      portnum: portNum,
      portnum_name: port,
      from_node: fromNum || null,
      to_node: toNum,
      decrypt_status: isEnc ? 'encrypted' : 'node',
      summary: `[${port}] ${parts.join(', ')}`,
      details_json,
    };
  }

  if (parsedType === 'queueStatus') {
    return {
      frame_type: 'queueStatus',
      level: 10,
      level_name: 'DEBUG',
      log_source: 'QueueStatus',
      air_kind: 'local',
      packet_id: obj?.meshPacketId != null ? Number(obj.meshPacketId) >>> 0 : null,
      summary: `Queue free=${String(obj?.free ?? '?')}/${String(obj?.maxlen ?? '?')} res=${String(obj?.res ?? 0)} pkt=0x${((Number(obj?.meshPacketId ?? 0)) >>> 0).toString(16)}`,
      details_json,
    };
  }

  if (parsedType === 'clientNotification') {
    const level = typeof obj?.level === 'number' ? obj.level : 30;
    return {
      frame_type: 'clientNotification',
      level,
      level_name: getLogRecordLevelName(level),
      log_source: 'ClientNotification',
      air_kind: 'local',
      request_id: obj?.replyId != null ? Number(obj.replyId) >>> 0 : null,
      summary: stripAnsiCodes(String(obj?.message || '[ClientNotification]')).substring(0, 480),
      details_json,
    };
  }

  if (parsedType === 'mqttClientProxyMessage') {
    const len = obj?.data instanceof Uint8Array ? obj.data.length : 0;
    return {
      frame_type: 'mqttClientProxyMessage',
      level: 10,
      level_name: 'DEBUG',
      log_source: 'MqttProxy',
      air_kind: 'mqtt',
      summary: `MQTT Proxy topic="${String(obj?.topic ?? '')}" (${len} B${obj?.retained ? ', retained' : ''})`,
      details_json,
    };
  }

  if (parsedType === 'rebooted') {
    return {
      frame_type: 'rebooted',
      level: 30,
      level_name: 'WARNING',
      log_source: 'Device',
      summary: 'Device reported rebooted=true',
      details_json,
    };
  }

  if (parsedType === 'myInfo') {
    const num = typeof obj?.myNodeNum === 'number' ? obj.myNodeNum >>> 0 : null;
    return {
      frame_type: 'myInfo',
      level: 20,
      level_name: 'INFO',
      log_source: 'ConfigSync',
      from_node: num,
      summary: `MyNodeInfo ${fmtNodeHex(obj?.myNodeNum)} (reboots=${String(obj?.rebootCount ?? '?')})`,
      details_json,
    };
  }

  if (parsedType === 'nodeInfo') {
    const num = typeof obj?.num === 'number' ? obj.num >>> 0 : null;
    const user = asRecord(obj?.user);
    const name = user?.longName || user?.shortName || '';
    return {
      frame_type: 'nodeInfo',
      level: 10,
      level_name: 'DEBUG',
      log_source: 'NodeDB',
      from_node: num,
      summary: `NodeDB sync: ${formatNodeDisplay(num, typeof name === 'string' ? name : null)}`,
      details_json,
    };
  }

  if (parsedType === 'config' || parsedType === 'moduleConfig') {
    const keys = obj ? Object.keys(obj).filter((k) => obj[k] != null) : [];
    return {
      frame_type: parsedType,
      level: 10,
      level_name: 'DEBUG',
      log_source: 'ConfigSync',
      summary: `${parsedType === 'config' ? 'Config' : 'ModuleConfig'}: ${keys.join(', ') || 'empty'}`,
      details_json,
    };
  }

  if (parsedType === 'channel') {
    const settings = asRecord(obj?.settings);
    return {
      frame_type: 'channel',
      level: 10,
      level_name: 'DEBUG',
      log_source: 'ConfigSync',
      summary: `Channel #${String(obj?.index ?? '?')} role=${String(obj?.role ?? 0)}${settings?.name ? ` "${String(settings.name)}"` : ''}`,
      details_json,
    };
  }

  if (parsedType === 'metadata') {
    return {
      frame_type: 'metadata',
      level: 20,
      level_name: 'INFO',
      log_source: 'ConfigSync',
      summary: `DeviceMetadata fw=${String(obj?.firmwareVersion ?? '?')} hw=${String(obj?.hwModel ?? '?')}`,
      details_json,
    };
  }

  if (parsedType === 'configComplete') {
    return {
      frame_type: 'configComplete',
      level: 20,
      level_name: 'INFO',
      log_source: 'ConfigSync',
      summary: `ConfigSync complete (nonce=${String(obj?.configCompleteId ?? '?')})`,
      details_json,
    };
  }

  return {
    frame_type: parsedType,
    level: 10,
    level_name: 'DEBUG',
    log_source: 'FromRadio',
    summary: `FromRadio.${parsedType}`,
    details_json,
  };
}
