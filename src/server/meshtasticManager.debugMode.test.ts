/**
 * Tests for debug/verbose packet capture in MeshtasticManager:
 * - When packetLogService.isDebugModeEnabled() is true, local ADMIN/ROUTING,
 *   phantom internal packets, NodeDB replays, and duplicates are logged with
 *   `is_debug_only: true` and `debug_reasons`, and FromRadio.logRecord /
 *   queueStatus frames are recorded to radioDebugLogService.
 * - When isDebugModeEnabled() is false, normal filtering continues to drop them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PortNum, TransportMechanism } from './constants/meshtastic.js';

vi.mock('./tcpTransport.js', () => ({
  TcpTransport: class {
    connect = vi.fn().mockResolvedValue(undefined);
    disconnect = vi.fn().mockResolvedValue(undefined);
    send = vi.fn().mockResolvedValue(undefined);
    on = vi.fn();
    off = vi.fn();
    isConnected = () => true;
    setStaleConnectionTimeout = vi.fn();
    setConnectTimeout = vi.fn();
    setReconnectTiming = vi.fn();
  },
}));

vi.mock('../services/database.js', () => {
  const shared = {
    waitForReady: vi.fn().mockResolvedValue(undefined),
    settings: {
      getSetting: vi.fn().mockResolvedValue(null),
      setSetting: vi.fn().mockResolvedValue(undefined),
    },
    getAllTraceroutesForRecalculationAsync: vi.fn().mockResolvedValue([]),
    upsertNodeAsync: vi.fn().mockResolvedValue(undefined),
    sources: {
      getSource: vi.fn().mockResolvedValue(null),
    },
    nodes: {
      getNode: vi.fn().mockResolvedValue(null),
      upsertNode: vi.fn().mockResolvedValue(undefined),
      getActiveNodes: vi.fn().mockResolvedValue([]),
      getAllNodes: vi.fn().mockResolvedValue([]),
      updateNodeMessageHops: vi.fn().mockResolvedValue(undefined),
    },
    telemetry: {
      insertTelemetry: vi.fn().mockResolvedValue(undefined),
    },
    recordTracerouteRequestAsync: vi.fn().mockResolvedValue(undefined),
    meshtasticHeardRepeaters: {
      recordHeardRepeater: vi.fn().mockResolvedValue({}),
    },
  };
  return { default: shared, databaseService: shared };
});

const { logPacketMock, isDebugModeMock, logDebugEntryMock, parseIncomingDataMock, parseToRadioMock } = vi.hoisted(() => ({
  logPacketMock: vi.fn(),
  isDebugModeMock: vi.fn().mockResolvedValue(true),
  logDebugEntryMock: vi.fn().mockResolvedValue(0),
  parseIncomingDataMock: vi.fn(),
  parseToRadioMock: vi.fn(),
}));

vi.mock('./services/packetLogService.js', () => {
  const svc = {
    isEnabled: vi.fn().mockResolvedValue(true),
    isDebugModeEnabled: isDebugModeMock,
    logPacket: logPacketMock,
  };
  return { default: svc, packetLogService: svc };
});

vi.mock('./services/radioDebugLogService.js', () => {
  const svc = {
    isEnabled: isDebugModeMock,
    logEntry: logDebugEntryMock,
  };
  return { default: svc, radioDebugLogService: svc };
});

vi.mock('./services/channelDecryptionService.js', () => ({
  channelDecryptionService: { isEnabled: () => false, tryDecrypt: vi.fn() },
}));

vi.mock('./meshtasticProtobufService.js', () => {
  const svc = {
    getPortNumName: (n: number) => `PORT_${n}`,
    normalizePortNum: (n: any) => (typeof n === 'number' ? n : 0),
    processPayload: vi.fn((_p: number, payload: Uint8Array) => ({ decodedBytes: payload.length })),
    parseIncomingData: parseIncomingDataMock,
    parseToRadio: parseToRadioMock,
  };
  return {
    default: svc,
    meshtasticProtobufService: svc,
    formatTakPreview: () => '[ATAK]',
    formatTakV2Preview: () => '[ATAK V2]',
  };
});

import { MeshtasticManager } from './meshtasticManager.js';

const LOCAL_NODE_NUM = 0x11223344;
const REMOTE_NODE_NUM = 0x55667788;

describe('MeshtasticManager debug packet capture', () => {
  let manager: MeshtasticManager;

  beforeEach(() => {
    logPacketMock.mockClear();
    logDebugEntryMock.mockClear();
    parseIncomingDataMock.mockReset();
    parseToRadioMock.mockReset();
    isDebugModeMock.mockResolvedValue(true);
    manager = new MeshtasticManager('src-debug');
    (manager as any).localNodeInfo = {
      nodeNum: LOCAL_NODE_NUM,
      nodeId: `!${LOCAL_NODE_NUM.toString(16).padStart(8, '0')}`,
      longName: 'Local',
      shortName: 'LOC',
    };
  });

  it('logs local ROUTING_APP packets with is_debug_only=true when debug mode is on', async () => {
    await (manager as any).processMeshPacket({
      id: 1001,
      from: REMOTE_NODE_NUM,
      to: LOCAL_NODE_NUM,
      rxTime: Math.floor(Date.now() / 1000),
      rxSnr: 6.5,
      rxRssi: -80,
      hopLimit: 3,
      hopStart: 3,
      transportMechanism: TransportMechanism.LORA,
      decoded: {
        portnum: PortNum.ROUTING_APP,
        payload: new Uint8Array([1, 2]),
        requestId: 999,
      },
    });

    expect(logPacketMock).toHaveBeenCalledTimes(1);
    const logged = logPacketMock.mock.calls[0][0];
    expect(logged.is_debug_only).toBe(true);
    const meta = JSON.parse(logged.metadata);
    expect(meta.debug_reasons).toContain('local_admin_routing');
    expect(meta.request_id).toBe(999);
  });

  it('drops local ROUTING_APP packets when debug mode is off', async () => {
    isDebugModeMock.mockResolvedValue(false);
    await (manager as any).processMeshPacket({
      id: 1002,
      from: REMOTE_NODE_NUM,
      to: LOCAL_NODE_NUM,
      rxTime: Math.floor(Date.now() / 1000),
      rxSnr: 6.5,
      rxRssi: -80,
      hopLimit: 3,
      hopStart: 3,
      transportMechanism: TransportMechanism.LORA,
      decoded: {
        portnum: PortNum.ROUTING_APP,
        payload: new Uint8Array([1, 2]),
      },
    });

    expect(logPacketMock).not.toHaveBeenCalled();
  });

  it('logs phantom internal packets and duplicates in debug mode', async () => {
    await (manager as any).processMeshPacket({
      id: 2001,
      from: LOCAL_NODE_NUM,
      to: 0xffffffff,
      rxTime: Math.floor(Date.now() / 1000),
      hopLimit: 0,
      hopStart: 0,
      transportMechanism: TransportMechanism.INTERNAL,
      decoded: {
        portnum: PortNum.TELEMETRY_APP,
        payload: new Uint8Array([1]),
      },
    });

    expect(logPacketMock).toHaveBeenCalledTimes(1);
    expect(logPacketMock.mock.calls[0][0].is_debug_only).toBe(true);
    expect(JSON.parse(logPacketMock.mock.calls[0][0].metadata).debug_reasons).toContain('phantom_internal');

    // Send an identical RF reception twice; second should still log as duplicate in debug mode
    const rfPacket = {
      id: 3001,
      from: REMOTE_NODE_NUM,
      to: 0xffffffff,
      rxTime: Math.floor(Date.now() / 1000),
      rxSnr: 5,
      rxRssi: -90,
      hopLimit: 3,
      hopStart: 3,
      transportMechanism: TransportMechanism.LORA,
      decoded: {
        portnum: PortNum.TEXT_MESSAGE_APP,
        payload: new Uint8Array([65]),
      },
    };
    await (manager as any).processMeshPacket(rfPacket);
    await (manager as any).processMeshPacket({ ...rfPacket });

    expect(logPacketMock).toHaveBeenCalledTimes(3);
    expect(logPacketMock.mock.calls[1][0].is_debug_only).toBeUndefined();
    expect(logPacketMock.mock.calls[2][0].is_debug_only).toBe(true);
    expect(JSON.parse(logPacketMock.mock.calls[2][0].metadata).debug_reasons).toContain('duplicate');
    // processMeshPacket should also record decoded meshPacket rows into radioDebugLogService
    expect(logDebugEntryMock).toHaveBeenCalled();
    const lastDebugCall = logDebugEntryMock.mock.calls[logDebugEntryMock.mock.calls.length - 1][0];
    expect(lastDebugCall.frame_type).toBe('meshPacket');
    expect(lastDebugCall.portnum).toBe(PortNum.TEXT_MESSAGE_APP);
    expect(lastDebugCall.decrypt_status).toBe('node');
  });

  it('records FromRadio.logRecord and queueStatus to radioDebugLogService in debug mode', async () => {
    parseIncomingDataMock.mockReturnValueOnce({
      type: 'logRecord',
      fromRadioId: 42,
      data: {
        message: 'handleReceived(REMOTE) id=0x1234',
        source: 'Router',
        level: 20,
      },
    });
    await manager.processIncomingData(new Uint8Array([0x08, 0x2a]));

    parseIncomingDataMock.mockReturnValueOnce({
      type: 'queueStatus',
      fromRadioId: 43,
      data: { res: 0, free: 15, maxlen: 16, meshPacketId: 0x1234 },
    });
    await manager.processIncomingData(new Uint8Array([0x08, 0x2b]));

    expect(logDebugEntryMock).toHaveBeenCalledTimes(2);
    expect(logDebugEntryMock.mock.calls[0][0]).toMatchObject({
      sourceId: 'src-debug',
      direction: 'rx',
      frame_type: 'logRecord',
      level: 20,
      level_name: 'INFO',
      log_source: 'Router',
      from_radio_id: 42,
    });
    expect(logDebugEntryMock.mock.calls[1][0]).toMatchObject({
      sourceId: 'src-debug',
      direction: 'rx',
      frame_type: 'queueStatus',
      from_radio_id: 43,
    });
  });

  it('logs outbound Virtual Node mesh packets without is_debug_only so Packets tab shows them, while local self-TX stays debug-only', async () => {
    (manager as any).isConnected = true;
    (manager as any).transport = { send: vi.fn().mockResolvedValue(undefined) };
    parseToRadioMock.mockResolvedValue({
      packet: {
        id: 7001,
        to: 0xffffffff,
        channel: 0,
        decoded: { portnum: PortNum.TEXT_MESSAGE_APP, payload: new Uint8Array([72, 105]) },
      },
    });
    await manager.sendRawMessage(new Uint8Array([1, 2, 3]));
    expect(logPacketMock).toHaveBeenCalledTimes(1);
    expect(logPacketMock.mock.calls[0][0].direction).toBe('tx');
    expect(logPacketMock.mock.calls[0][0].is_debug_only).toBeUndefined();

    parseToRadioMock.mockResolvedValue({
      packet: {
        id: 7002,
        to: LOCAL_NODE_NUM,
        channel: 0,
        decoded: { portnum: PortNum.ADMIN_APP, payload: new Uint8Array([1]) },
      },
    });
    await manager.sendRawMessage(new Uint8Array([4, 5, 6]));
    expect(logPacketMock).toHaveBeenCalledTimes(2);
    expect(logPacketMock.mock.calls[1][0].direction).toBe('tx');
    expect(logPacketMock.mock.calls[1][0].is_debug_only).toBe(true);
  });
});
