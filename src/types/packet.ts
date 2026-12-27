/**
 * Packet Log Types
 */

export interface PacketLog {
  id: number;
  packet_id?: number;
  timestamp: number;
  from_node: number;
  from_node_id?: string;
  from_node_longName?: string;
  to_node?: number;
  to_node_id?: string;
  to_node_longName?: string;
  channel?: number;
  portnum: number;
  portnum_name?: string;
  encrypted: boolean;
  snr?: number;
  rssi?: number;
  hop_limit?: number;
  hop_start?: number;
  relay_node?: number;
  payload_size?: number;
  want_ack?: boolean;
  priority?: number;
  payload_preview?: string;
  metadata?: string;
  direction?: 'rx' | 'tx';
  created_at?: number;
  decrypted_by?: 'node' | 'server' | null;
  decrypted_channel_id?: number | null;
  transport_mechanism?: number;
  /** Firmware 2.8 XEdDSA signature verified (#3923). Absent/null = unknown (pre-2.8). */
  xeddsa_signed?: boolean | null;
  /** Impersonation flag (#2584): claims from == our local node but arrived over RF. */
  spoof_suspected?: boolean;
  /** True when logged only because debug/verbose packet capture is enabled. */
  is_debug_only?: boolean;
  /** Present on cross-source (unified) packet rows — the source that received it. */
  sourceId?: string;
  sourceName?: string;
  /**
   * Cross-source tags (#5559, unified stream only): another of our sources
   * sent this packet (proven) or most likely relayed it (inferred from a
   * short relay hash). Null when neither, or when the viewer cannot read
   * that other source.
   */
  originSourceId?: string | null;
  originSourceName?: string | null;
  likelyRelaySourceId?: string | null;
  likelyRelaySourceName?: string | null;
  /** How many of our sources match the relay hash (> 1 = ambiguous). */
  likelyRelayCandidateCount?: number;
  /** How the receiving source got this copy. */
  crossSourceTransport?: CrossSourceTransportClass | null;
}

/** How a receiving source got a copy: own radio, an MQTT gateway's radio, a broker, or UDP. */
export type CrossSourceTransportClass = 'rf' | 'mqtt_gateway' | 'mqtt' | 'udp';

/** Unified Packet Monitor cross-source filter (#5559). */
export type CrossSourcePacketFilter = 'any' | 'origin' | 'relay';

export interface PacketLogResponse {
  packets: PacketLog[];
  total: number;
  offset: number;
  limit: number;
  maxCount: number;
  maxAgeHours: number;
}

export interface PacketStats {
  total: number;
  encrypted: number;
  decoded: number;
  maxCount: number;
  maxAgeHours: number;
  enabled: boolean;
  debugMode?: boolean;
  debugLogCount?: number;
  debugLogMaxCount?: number;
  debugLogMaxAgeHours?: number;
}

export interface PacketFilters {
  portnum?: number;
  from_node?: number;
  to_node?: number;
  channel?: number;
  encrypted?: boolean;
  since?: number;
  relay_node?: number | 'unknown';
  transport_mechanism?: number;
  sourceId?: string;
  /** Free-text substring match across decoded content (payload + metadata JSON). */
  search?: string;
  /** When false, exclude debug-only packets (replays, duplicates, local ADMIN/ROUTING, phantom internal). */
  include_debug?: boolean;
  /** Sort direction by timestamp ('desc' newest first by default, or 'asc' oldest first). */
  sort?: 'asc' | 'desc';
}

export type DebugAirKind = 'air_rx' | 'air_tx' | 'mqtt' | 'replay' | 'local';
export type DebugAirKindFilter = DebugAirKind | 'airwaves' | 'issues';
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

export interface RadioDebugLog {
  id: number;
  sourceId?: string | null;
  timestamp: number;
  direction: 'rx' | 'tx';
  frame_type: string;
  level?: number | null;
  level_name?: string | null;
  log_source?: string | null;
  from_radio_id?: number | null;
  portnum?: number | null;
  portnum_name?: string | null;
  from_node?: number | null;
  to_node?: number | null;
  decrypt_status?: string | null;
  air_kind?: DebugAirKind | string | null;
  packet_id?: number | null;
  request_id?: number | null;
  rx_snr?: number | null;
  rx_rssi?: number | null;
  hops_used?: number | null;
  debug_reason?: string | null;
  summary: string;
  details_json?: string | null;
  raw_hex?: string | null;
  created_at?: number | null;
}

export type DebugDecryptStatusFilter = 'node' | 'server' | 'encrypted' | 'decoded' | 'tx';
export type DebugFrameCategory = 'packets' | 'firmware' | 'control' | 'tx';

export interface RadioDebugLogFilters {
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

export interface RadioDebugLogResponse {
  logs: RadioDebugLog[];
  total: number;
  offset: number;
  limit: number;
  maxCount: number;
  maxAgeHours: number;
  enabled: boolean;
  frameTypes: string[];
  counts?: RadioDebugSummaryCounts;
  nodeDebugLogApiEnabled: boolean | null;
}

/** Filters accepted by the unified packet stream (no offset — keyset cursor). */
export interface UnifiedPacketFilters {
  portnum?: number;
  encrypted?: boolean;
  transport_mechanism?: number;
  from_node?: number;
  /** Restrict the stream to a single source within the unified view. */
  sourceId?: string;
  /** Only rows another readable source sent / likely relayed (#5559). */
  crossSource?: CrossSourcePacketFilter;
  /** MeshCore payload type (excludes Meshtastic rows). Mutually exclusive with portnum. */
  payload_type?: number;
  /** MeshCore route type (excludes Meshtastic rows). Mutually exclusive with portnum. */
  route_type?: number;
}

export interface UnifiedSourceRef {
  id: string;
  name: string;
  /** Source type (e.g. 'meshtastic_tcp', 'meshcore'); drives MeshCore-only filters. */
  type?: string;
}

export interface UnifiedPacketsResponse {
  packets: PacketLog[];
  hasMore: boolean;
  nextCursor: string | null;
  /** Every source the user can read (drives the source filter dropdown). */
  sources: UnifiedSourceRef[];
}

export interface UnifiedPacketBySource {
  sourceId: string;
  sourceName: string;
  count: number;
}

export interface UnifiedPacketDistribution {
  byDevice: PacketCountByDevice[];
  byType: PacketCountByType[];
  bySource: UnifiedPacketBySource[];
  total: number;
  enabled: boolean;
}

export interface PacketMonitorSettings {
  enabled: boolean;
  maxCount: number;
  maxAgeHours: number;
  panelPosition: 'right' | 'bottom';
  showPanel: boolean;
  autoScroll: boolean;
}

export interface PacketCountByDevice {
  from_node: number;
  from_node_id: string | null;
  from_node_longName: string | null;
  count: number;
  /** Set by the unified distribution; absent means Meshtastic. */
  protocol?: 'meshtastic' | 'meshcore';
  /** MeshCore sender public key (protocol === 'meshcore'). */
  publicKey?: string | null;
}

export interface PacketCountByType {
  portnum: number;
  portnum_name: string;
  count: number;
  /** Set by the unified distribution; absent means Meshtastic. For meshcore, `portnum` is the payload type. */
  protocol?: 'meshtastic' | 'meshcore';
}

/** MeshCore per-source packet distribution (`/meshcore/packets/stats/distribution`). */
export interface MeshCorePacketDistribution {
  byPayloadType: { payloadType: number; payloadTypeName: string | null; count: number }[];
  byRouteType: { routeType: number | null; routeTypeName: string | null; count: number }[];
  topSenders: { senderPubKey: string; advertName: string | null; count: number }[];
  total: number;
  enabled: boolean;
}

export interface RelayNodeOption {
  relay_node: number;
  matching_nodes: Array<{ longName: string | null; shortName: string | null }>;
}

export interface RelayNodesResponse {
  relayNodes: RelayNodeOption[];
}

export interface PacketDistributionStats {
  byDevice: PacketCountByDevice[];
  byType: PacketCountByType[];
  total: number;
  enabled: boolean;
}
