import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import {
  explainDebugPacket,
  evaluateSignalQuality,
  explainDebugReason,
  getAirKindLabel,
} from './packetExplainer';
import type { RadioDebugLog } from '../types/packet';

const mockT = ((_key: string, defaultValue?: string) => defaultValue ?? _key) as unknown as TFunction;

describe('packetExplainer', () => {
  it('explains over-air MeshPacket PortNums and local ADMIN_APP properly', () => {
    const textRow: RadioDebugLog = {
      id: 1,
      timestamp: Date.now(),
      direction: 'rx',
      frame_type: 'meshPacket',
      portnum: 1,
      portnum_name: 'TEXT_MESSAGE_APP',
      air_kind: 'air_rx',
      summary: 'Hi',
    };
    const textExpl = explainDebugPacket(textRow, mockT);
    expect(textExpl.title).toBe('Text Message');
    expect(textExpl.travelsOverAir).toBe(true);

    const localAdmin: RadioDebugLog = {
      id: 2,
      timestamp: Date.now(),
      direction: 'rx',
      frame_type: 'meshPacket',
      portnum: 6,
      portnum_name: 'ADMIN_APP',
      from_node: 123,
      to_node: 123,
      air_kind: 'local',
      summary: 'Admin',
    };
    expect(explainDebugPacket(localAdmin, mockT).travelsOverAir).toBe(false);
  });

  it('evaluates RF SNR/RSSI signal quality and debug reasons', () => {
    expect(evaluateSignalQuality(8.5, -70, mockT)?.tone).toBe('good');
    expect(evaluateSignalQuality(0, -95, mockT)?.tone).toBe('fair');
    expect(evaluateSignalQuality(-12, -115, mockT)?.tone).toBe('poor');
    expect(evaluateSignalQuality(null, null, mockT)).toBeNull();

    expect(explainDebugReason('nodedb_replay', mockT)).toContain('NodeDB Replay');
    expect(getAirKindLabel('air_tx', mockT)).toBe('AIR TX');
    expect(getAirKindLabel('air_rx', mockT)).toBe('AIR RX');
  });
});
