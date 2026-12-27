import type { TFunction } from 'i18next';
import type { RadioDebugLog } from '../types/packet.js';

export interface PacketExplanation {
  title: string;
  whatItIs: string;
  howItWorks: string;
  travelsOverAir: boolean;
}

export interface SignalQuality {
  label: string;
  tone: 'good' | 'fair' | 'poor';
}

const PORT_EXPLANATIONS: Record<string, { title: string; what: string; how: string; air: boolean }> = {
  TEXT_MESSAGE_APP: {
    title: 'Text Message',
    what: 'UTF-8 chat message sent to a channel or as a direct message (DM).',
    how: 'Broadcast to the whole mesh on the selected channel, or unicast to one node. Relayed by router/client nodes up to hop_limit.',
    air: true,
  },
  POSITION_APP: {
    title: 'GPS / Fixed Position',
    what: 'Latitude, longitude, altitude, and precision metadata of a node.',
    how: 'Sent periodically by nodes with GPS or fixed coordinates. Higher precision uses more airtime; repeated by neighbors up to hop_limit.',
    air: true,
  },
  NODEINFO_APP: {
    title: 'Node Identity (User Info)',
    what: 'Announces a node short/long name, hardware model, role, and public key.',
    how: 'Broadcast periodically so neighbors know how to display the node name and obtain its X25519 key for PKI direct messages.',
    air: true,
  },
  TELEMETRY_APP: {
    title: 'Telemetry Metrics',
    what: 'Battery voltage/level, channel/air utilization, temperature, humidity, or local stats.',
    how: 'Nodes broadcast device metrics on a timer (typically every 15-30 min) or answer a remote telemetry request over the mesh.',
    air: true,
  },
  ROUTING_APP: {
    title: 'Routing & Delivery ACK/NAK',
    what: 'Network control frame carrying delivery acknowledgements (ACK), failure reasons (NAK), or route discovery.',
    how: 'When a sender requests want_ack=true, the destination (or an intermediate relay) transmits a ROUTING_APP reply referencing request_id.',
    air: true,
  },
  ADMIN_APP: {
    title: 'Admin / Configuration Command',
    what: 'Reads or modifies node settings, channels, owner, favorites, or triggers reboot.',
    how: 'Local commands travel only over USB/TCP/BLE (0 hops). Remote admin commands travel over LoRa encrypted with a shared admin/PKI session key.',
    air: false,
  },
  TRACEROUTE_APP: {
    title: 'Traceroute Path Probe',
    what: 'Measures the exact multi-hop forward and return path plus per-hop SNR.',
    how: 'Each repeater appends its node ID and measured SNR to route[] on the way out and route_back[] on the return trip.',
    air: true,
  },
  NEIGHBORINFO_APP: {
    title: 'Neighbor Table Broadcast',
    what: 'List of direct zero-hop radio neighbors heard by a node and their link SNR.',
    how: 'Used to build mesh topology maps; transmitted periodically if NeighborInfo module is enabled.',
    air: true,
  },
  WAYPOINT_APP: {
    title: 'Map Waypoint / Pin',
    what: 'Shared map marker with coordinates, title, description, and expiration.',
    how: 'Sent to a channel or node so connected apps display the shared pin on the map.',
    air: true,
  },
  PAXCOUNTER_APP: {
    title: 'Paxcounter (WiFi/BLE Count)',
    what: 'Anonymous count of nearby WiFi and Bluetooth devices detected by the node.',
    how: 'Broadcast at configured intervals when the Paxcounter module is active.',
    air: true,
  },
  STORE_FORWARD_APP: {
    title: 'Store & Forward',
    what: 'Heartbeat, stats, or buffered message replay from a Store & Forward router node.',
    how: 'Helps offline nodes recover missed channel or direct messages after reconnecting to the mesh.',
    air: true,
  },
  MAP_REPORT_APP: {
    title: 'Map Report',
    what: 'Aggregated node status, firmware, region, modem preset, and quantized position.',
    how: 'Usually published toward MQTT map servers for public mesh visualization.',
    air: true,
  },
  NODE_STATUS_APP: {
    title: 'Node Status Text',
    what: 'Short self-published status banner (up to 80 chars, firmware 2.7.20+/2.8).',
    how: 'Broadcast on change and roughly every 12 hours so peers see operator status.',
    air: true,
  },
  MESH_BEACON_APP: {
    title: 'Mesh Beacon',
    what: 'Beacon-mode broadcast with text and optional channel/preset offer (firmware 2.8+).',
    how: 'Allows nearby nodes to discover an open channel or preset configuration.',
    air: true,
  },
  REMOTE_HARDWARE_APP: {
    title: 'Remote Hardware GPIO',
    what: 'Reads or toggles GPIO pins on a remote node over the mesh.',
    how: 'Requires Remote Hardware module enabled and matching GPIO mask permissions.',
    air: true,
  },
  KEY_VERIFICATION_APP: {
    title: 'PKI Key Verification',
    what: 'Cryptographic handshake verifying public keys between two peers.',
    how: 'Exchanges nonce and hashes so users can verify direct message encryption keys.',
    air: true,
  },
  RANGE_TEST_APP: {
    title: 'Range Test Probe',
    what: 'Numbered test payload (`seq X`) used during field RF coverage tests.',
    how: 'Logged with coordinates and SNR/RSSI to map maximum radio reach.',
    air: true,
  },
  ALERT_APP: {
    title: 'High-Priority Alert',
    what: 'Urgent short alert broadcast designed to trigger audible/visual alarms.',
    how: 'Sent at high TX priority across the mesh channel.',
    air: true,
  },
  DETECTION_SENSOR_APP: {
    title: 'Detection Sensor Event',
    what: 'Triggered alert or state message from an external binary/motion sensor.',
    how: 'Sent automatically on GPIO state change by the Detection Sensor module.',
    air: true,
  },
  SERIAL_APP: {
    title: 'Serial Bridge Tunnel',
    what: 'Transparent UART/serial data tunneled across LoRa between two nodes.',
    how: 'Carries raw text or binary bytes when Serial module is in text/proto mode.',
    air: true,
  },
  PRIVATE_APP: {
    title: 'Private / Custom App Payload',
    what: 'Application-specific payload (ports 256+) outside standard Meshtastic schemas.',
    how: 'Transmitted normally through the mesh; decoded only by custom client software.',
    air: true,
  },
  ATAK_PLUGIN: {
    title: 'ATAK / TAK CoT Packet',
    what: 'Situational awareness (PLI / GeoChat) packet for ATAK/CivTAK integration.',
    how: 'Carries tactical position and team metadata over Meshtastic LoRa.',
    air: true,
  },
  ATAK_PLUGIN_V2: {
    title: 'ATAK V2 Compressed Packet',
    what: 'Zstd-compressed TAKPacketV2 frame using shared dictionary.',
    how: 'Reduces LoRa airtime for tactical PLI/CoT updates.',
    air: true,
  },
  ENCRYPTED: {
    title: 'Encrypted Packet (No Matching Key)',
    what: 'Radio received an encrypted packet whose channel PSK or PKI private key is unavailable.',
    how: 'Add the channel name + PSK to Channel Database (or ensure PKI keys match) so the server can decrypt it automatically.',
    air: true,
  },
};

const FRAME_EXPLANATIONS: Record<string, { title: string; what: string; how: string; air: boolean }> = {
  logRecord: {
    title: 'Firmware Console LogRecord',
    what: 'Internal diagnostic message printed directly by the radio firmware (Router, RadioIf, SX126x, NodeDB).',
    how: 'Streamed over USB/TCP only when Security -> Debug Logs is enabled on the node. Never transmitted over LoRa.',
    air: false,
  },
  queueStatus: {
    title: 'Radio TX Queue Status',
    what: 'Reports free slots in the LoRa transmit queue (free/maxlen) and status code for a queued packet.',
    how: 'Sent by the radio to PhoneAPI clients after receiving a ToRadio packet so the client knows if TX was accepted.',
    air: false,
  },
  clientNotification: {
    title: 'Radio Client Notification',
    what: 'Important warning/error from the connected node (duty-cycle limit, config error, key mismatch, list full).',
    how: 'Local notification generated by firmware for the connected app; does not travel over LoRa.',
    air: false,
  },
  toRadio: {
    title: 'Outgoing ToRadio Command / Packet',
    what: 'Frame sent from MeshMonitor or Virtual Node to the local radio over TCP.',
    how: 'If it wraps a MeshPacket for another node or broadcast, the radio queues and transmits it over LoRa. Otherwise (wantConfigId/heartbeat/local admin) it stays local.',
    air: false,
  },
  nodeInfo: {
    title: 'NodeDB Sync Entry',
    what: 'One stored neighbor entry pushed by the radio from its flash NodeDB during connection/sync.',
    how: 'Local sync over TCP — NOT a live radio reception right now.',
    air: false,
  },
  config: {
    title: 'Device Config Sync',
    what: 'Radio/Device/Security/Position/Network setting section synced from the node.',
    how: 'Local sync over TCP during startup or config refresh.',
    air: false,
  },
  moduleConfig: {
    title: 'Module Config Sync',
    what: 'Module configuration (MQTT, Telemetry, NeighborInfo, Store&Forward, etc.) synced from the node.',
    how: 'Local sync over TCP during startup or config refresh.',
    air: false,
  },
  channel: {
    title: 'Channel Slot Sync',
    what: 'Channel index, role (PRIMARY/SECONDARY/DISABLED), name, and PSK slot synced from the node.',
    how: 'Local sync over TCP (keys are redacted in logs).',
    air: false,
  },
  myInfo: {
    title: 'Local Node Summary (MyNodeInfo)',
    what: 'Local node number, reboot count, and hardware capabilities.',
    how: 'First frame sent by the radio when a PhoneAPI TCP session starts.',
    air: false,
  },
  metadata: {
    title: 'Device Firmware Metadata',
    what: 'Firmware version, hardware model, WiFi/BLE/Ethernet flags, and supported features.',
    how: 'Local sync over TCP during startup.',
    air: false,
  },
  configComplete: {
    title: 'Config Sync Complete',
    what: 'Marker telling the client that initial NodeDB and Config sync finished for this nonce.',
    how: 'Local PhoneAPI marker; after this point incoming meshPackets are live traffic (except periodic NodeDB replays).',
    air: false,
  },
  rebooted: {
    title: 'Radio Rebooted Event',
    what: 'The connected node restarted and re-initialized its PhoneAPI session.',
    how: 'Local event over TCP; MeshMonitor re-syncs config automatically.',
    air: false,
  },
  mqttClientProxyMessage: {
    title: 'MQTT Client Proxy Envelope',
    what: 'Encrypted/ServiceEnvelope packet forwarded between the node and an MQTT broker via PhoneAPI proxy.',
    how: 'Bridged over IP/MQTT rather than local LoRa reception.',
    air: false,
  },
  fileInfo: {
    title: 'Device File Info',
    what: 'Filesystem entry metadata reported by the node during config/asset inspection.',
    how: 'Local PhoneAPI transfer.',
    air: false,
  },
};

export function explainDebugPacket(row: RadioDebugLog, t: TFunction): PacketExplanation {
  const portKey = row.portnum_name || '';
  if ((row.frame_type === 'meshPacket' || row.frame_type === 'toRadio') && portKey && PORT_EXPLANATIONS[portKey]) {
    const p = PORT_EXPLANATIONS[portKey];
    const isLocalAdmin = portKey === 'ADMIN_APP' && (row.air_kind === 'local' || (row.from_node != null && row.from_node === row.to_node));
    const travelsOverAir = portKey === 'ADMIN_APP' ? !isLocalAdmin : p.air;
    return {
      title: t(`packet_monitor.explainer.port.${portKey}.title`, p.title),
      whatItIs: t(`packet_monitor.explainer.port.${portKey}.what`, p.what),
      howItWorks: t(`packet_monitor.explainer.port.${portKey}.how`, p.how),
      travelsOverAir,
    };
  }

  const f = FRAME_EXPLANATIONS[row.frame_type];
  if (f) {
    return {
      title: t(`packet_monitor.explainer.frame.${row.frame_type}.title`, f.title),
      whatItIs: t(`packet_monitor.explainer.frame.${row.frame_type}.what`, f.what),
      howItWorks: t(`packet_monitor.explainer.frame.${row.frame_type}.how`, f.how),
      travelsOverAir: row.air_kind === 'air_tx' || row.air_kind === 'air_rx',
    };
  }

  return {
    title: row.portnum_name || row.frame_type,
    whatItIs: t('packet_monitor.explainer.generic_what', 'Meshtastic protocol frame captured on the PhoneAPI link.'),
    howItWorks: t('packet_monitor.explainer.generic_how', 'Inspect the decoded fields or JSON tab below to view raw protobuf attributes.'),
    travelsOverAir: row.air_kind === 'air_tx' || row.air_kind === 'air_rx',
  };
}

export function evaluateSignalQuality(
  snr: number | null | undefined,
  rssi: number | null | undefined,
  t: TFunction,
): SignalQuality | null {
  if (snr == null && rssi == null) return null;
  if (snr != null) {
    if (snr >= 5) return { label: t('packet_monitor.explainer.signal_excellent', 'Excellent RF link'), tone: 'good' };
    if (snr >= -5) return { label: t('packet_monitor.explainer.signal_fair', 'Usable RF link'), tone: 'fair' };
    return { label: t('packet_monitor.explainer.signal_weak', 'Weak / noisy RF link'), tone: 'poor' };
  }
  if (rssi != null) {
    if (rssi >= -85) return { label: t('packet_monitor.explainer.signal_excellent', 'Strong RSSI'), tone: 'good' };
    if (rssi >= -108) return { label: t('packet_monitor.explainer.signal_fair', 'Moderate RSSI'), tone: 'fair' };
    return { label: t('packet_monitor.explainer.signal_weak', 'Weak RSSI'), tone: 'poor' };
  }
  return null;
}

export function explainDebugReason(reason: string, t: TFunction): string {
  switch (reason) {
    case 'nodedb_replay':
      return t(
        'packet_monitor.explainer.reason.nodedb_replay',
        'Firmware 2.8+ NodeDB Replay: the radio re-sent cached history from its flash DB, not a live airwaves reception right now.'
      );
    case 'phantom_internal':
      return t(
        'packet_monitor.explainer.reason.phantom_internal',
        'Internal State Frame: emitted internally by your own radio (0 hops, INTERNAL transport) rather than received over LoRa.'
      );
    case 'local_admin_routing':
      return t(
        'packet_monitor.explainer.reason.local_admin_routing',
        'Local Admin/Routing: control or ACK/NAK frame addressed directly to/from your local node.'
      );
    case 'duplicate':
      return t(
        'packet_monitor.explainer.reason.duplicate',
        'Duplicate Delivery: exact repeat of the same packet_id, relay, transport, and rx_time already seen recently.'
      );
    case 'virtual_node_local_tx':
      return t(
        'packet_monitor.explainer.reason.virtual_node_local_tx',
        'Virtual Node Local Command: sent by a connected mobile/desktop app directly to your own node config (not on LoRa).'
      );
    default:
      return reason;
  }
}

export function getAirKindLabel(airKind: string | null | undefined, t: TFunction): string {
  switch (airKind) {
    case 'air_rx':
      return t('packet_monitor.debug_stream.air_rx_short', 'AIR RX');
    case 'air_tx':
      return t('packet_monitor.debug_stream.air_tx_short', 'AIR TX');
    case 'mqtt':
      return t('packet_monitor.debug_stream.air_mqtt_short', 'MQTT');
    case 'replay':
      return t('packet_monitor.debug_stream.air_replay_short', 'REPLAY');
    case 'local':
      return t('packet_monitor.debug_stream.air_local_short', 'LOCAL');
    default:
      return 'SYS';
  }
}
