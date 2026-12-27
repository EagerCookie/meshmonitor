import { describe, it, expect, vi } from 'vitest';
import { PortNum, RoutingError, StoreForwardRequestResponse } from '../constants/meshtastic.js';

vi.mock('../meshtasticProtobufService.js', () => ({
  default: {
    getPortNumName: (n: number) => `PORT_${n}`,
  },
  formatTakPreview: () => '[ATAK PLI]',
  formatTakV2Preview: () => '[ATAK V2]',
}));

import {
  sanitizePayloadForJson,
  formatRichPayloadPreview,
  formatFromRadioDebugEntry,
  formatMeshPacketDebugEntry,
  formatToRadioDebugEntry,
  getLogRecordLevelName,
  stripAnsiCodes,
} from './packetDebugFormatter.js';

vi.mock('../meshtasticProtobufService.js', () => ({
  default: {
    getPortNumName: (n: number) => `PORT_${n}`,
    normalizePortNum: (n: unknown) => (typeof n === 'number' ? n : 0),
  },
  formatTakPreview: () => '[ATAK PLI]',
  formatTakV2Preview: () => '[ATAK V2]',
}));

describe('packetDebugFormatter', () => {
  it('maps LogRecord level numbers to names', () => {
    expect(getLogRecordLevelName(5)).toBe('TRACE');
    expect(getLogRecordLevelName(10)).toBe('DEBUG');
    expect(getLogRecordLevelName(20)).toBe('INFO');
    expect(getLogRecordLevelName(30)).toBe('WARNING');
    expect(getLogRecordLevelName(40)).toBe('ERROR');
    expect(getLogRecordLevelName(50)).toBe('CRITICAL');
    expect(getLogRecordLevelName(null)).toBeNull();
  });

  it('sanitizes Uint8Array and BigInt values for JSON storage', () => {
    const input = {
      id: 123n,
      raw: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
      nested: { buf: Buffer.from([1, 2]) },
    };
    expect(sanitizePayloadForJson(input)).toEqual({
      id: 123,
      raw: { raw_hex: 'deadbeef', byte_length: 4 },
      nested: { buf: { raw_hex: '0102', byte_length: 2 } },
    });
  });

  it('formats rich previews for ROUTING_APP, ADMIN_APP, NODE_STATUS_APP, TRACEROUTE_APP, NEIGHBORINFO_APP, and S&F', () => {
    expect(formatRichPayloadPreview(PortNum.ROUTING_APP, 'ROUTING_APP', { errorReason: RoutingError.NONE })).toBe('[Routing: ACK]');
    expect(formatRichPayloadPreview(PortNum.ROUTING_APP, 'ROUTING_APP', { errorReason: RoutingError.MAX_RETRANSMIT })).toBe('[Routing: NAK (MAX_RETRANSMIT)]');
    expect(formatRichPayloadPreview(PortNum.ADMIN_APP, 'ADMIN_APP', { getConfigResponse: { lora: { region: 1 } } })).toBe('[Admin: getConfigResponse (lora)]');
    expect(formatRichPayloadPreview(PortNum.NODE_STATUS_APP, 'NODE_STATUS_APP', { status: 'On solar' })).toBe('[NodeStatus: "On solar"]');
    expect(formatRichPayloadPreview(PortNum.TRACEROUTE_APP, 'TRACEROUTE_APP', { route: [1, 2], routeBack: [3] })).toBe('[Traceroute: 2 fwd / 1 back hop(s)]');
    expect(formatRichPayloadPreview(PortNum.NEIGHBORINFO_APP, 'NEIGHBORINFO_APP', { neighbors: [{}, {}] })).toBe('[NeighborInfo: 2 neighbor(s)]');
    expect(formatRichPayloadPreview(PortNum.STORE_FORWARD_APP, 'STORE_FORWARD_APP', { rr: StoreForwardRequestResponse.ROUTER_HEARTBEAT, heartbeat: { period: 60 } })).toBe('[S&F Heartbeat: period=60s]');
    expect(formatRichPayloadPreview(PortNum.ALERT_APP, 'ALERT_APP', 'Emergency!')).toBe('[ALERT] Emergency!');
  });

  it('formats LogRecord entries with continuation metadata fallback', () => {
    const entry = formatFromRadioDebugEntry(
      'logRecord',
      { message: 'continuation line\n' },
      { source: 'Router', level: 10 },
    );
    expect(entry.frame_type).toBe('logRecord');
    expect(entry.level).toBe(10);
    expect(entry.level_name).toBe('DEBUG');
    expect(entry.log_source).toBe('Router');
    expect(entry.summary).toBe('[Router] continuation line');
  });

  it('strips ANSI escape sequences and normalizes newlines in LogRecord', () => {
    expect(stripAnsiCodes('\u001b[32mINFO  | packet received\u001b[0m\r\n')).toBe('INFO  | packet received');
    const entry = formatFromRadioDebugEntry('logRecord', {
      message: '\u001b[33mWARN: low SNR\u001b[0m\n',
      source: 'RadioIf',
      level: 30,
    });
    expect(entry.summary).toBe('[RadioIf] WARN: low SNR');
  });

  it('formats decrypted and decoded MeshPacket entries with node labels and structured details', () => {
    const entry = formatMeshPacketDebugEntry({
      packetId: 0x1234,
      fromNum: 0x11223344,
      toNum: 0xffffffff,
      fromLabel: 'BaseStation',
      channel: 2,
      portnum: PortNum.TEXT_MESSAGE_APP,
      portnumName: 'TEXT_MESSAGE_APP',
      isEncrypted: false,
      decryptedBy: 'server',
      decryptedChannelName: 'OpsChannel',
      decryptedChannelId: 7,
      decodedPayload: 'Hello mesh!',
      payloadPreview: 'Hello mesh!',
      rxSnr: 8.5,
      rxRssi: -72,
      hopLimit: 2,
      hopStart: 3,
      transportMechanism: 1,
    });
    expect(entry.frame_type).toBe('meshPacket');
    expect(entry.decrypt_status).toBe('server');
    expect(entry.air_kind).toBe('air_rx');
    expect(entry.packet_id).toBe(0x1234);
    expect(entry.rx_snr).toBe(8.5);
    expect(entry.rx_rssi).toBe(-72);
    expect(entry.hops_used).toBe(1);
    expect(entry.portnum).toBe(PortNum.TEXT_MESSAGE_APP);
    expect(entry.portnum_name).toBe('TEXT_MESSAGE_APP');
    expect(entry.from_node).toBe(0x11223344);
    expect(entry.summary).toContain('BaseStation (!11223344) -> broadcast');
    expect(entry.summary).toContain('[Decrypted: OpsChannel]');
    expect(entry.summary).toContain('Hello mesh!');
    const parsed = JSON.parse(entry.details_json);
    expect(parsed.decryption.channel_name).toBe('OpsChannel');
    expect(parsed.decoded_payload).toBe('Hello mesh!');
  });

  it('classifies NodeDB replays as replay and local admin/phantom as local', () => {
    const replayEntry = formatMeshPacketDebugEntry({
      packetId: 55,
      fromNum: 0x11223344,
      toNum: 0xffffffff,
      portnum: PortNum.POSITION_APP,
      portnumName: 'POSITION_APP',
      isEncrypted: false,
      decryptedBy: 'node',
      debugReasons: ['nodedb_replay'],
    });
    expect(replayEntry.air_kind).toBe('replay');
    expect(replayEntry.debug_reason).toBe('nodedb_replay');

    const localEntry = formatMeshPacketDebugEntry({
      packetId: 56,
      fromNum: 0x11223344,
      toNum: 0x11223344,
      portnum: PortNum.ADMIN_APP,
      portnumName: 'ADMIN_APP',
      isEncrypted: false,
      decryptedBy: 'node',
      debugReasons: ['local_admin_routing'],
    });
    expect(localEntry.air_kind).toBe('local');
  });

  it('formats ToRadio outgoing packet entries readably', () => {
    const entry = formatToRadioDebugEntry({
      toRadio: { packet: { id: 99, to: 0x55667788, channel: 0, decoded: { portnum: PortNum.TEXT_MESSAGE_APP } } },
      localNodeNum: 0x11223344,
      localNodeLabel: 'MyNode',
      toNodeLabel: 'PeerNode',
      payloadPreview: 'Ping!',
      decodedPayload: 'Ping!',
    });
    expect(entry.frame_type).toBe('toRadio');
    expect(entry.decrypt_status).toBe('tx');
    expect(entry.air_kind).toBe('air_tx');
    expect(entry.packet_id).toBe(99);
    expect(entry.from_node).toBe(0x11223344);
    expect(entry.to_node).toBe(0x55667788);
    expect(entry.summary).toContain('MyNode (!11223344) -> PeerNode (!55667788)');
    expect(entry.summary).toContain('Ping!');
  });

  it('redacts secrets in details_json when formatting FromRadio config frames', () => {
    const entry = formatFromRadioDebugEntry('config', {
      security: {
        privateKey: 'super-secret-private-key',
        adminKey: [new Uint8Array([1, 2, 3])],
        debugLogApiEnabled: true,
      },
      network: {
        wifiPsk: 'my-wifi-password',
      },
    });
    expect(entry.frame_type).toBe('config');
    expect(entry.details_json).not.toContain('super-secret-private-key');
    expect(entry.details_json).not.toContain('my-wifi-password');
    expect(entry.details_json).toContain('[redacted]');
  });
});

