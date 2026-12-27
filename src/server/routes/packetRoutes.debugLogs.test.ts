import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import packetRoutes from './packetRoutes.js';
import { createRouteTestApp, type RouteTestHarness } from '../test-helpers/routeTestApp.js';
import { PortNum, TransportMechanism } from '../constants/meshtastic.js';

describe('packetRoutes — debug logs & include_debug filter', () => {
  let harness: RouteTestHarness;

  beforeEach(async () => {
    harness = await createRouteTestApp({
      mount: (app) => app.use('/api/packets', packetRoutes),
    });

    harness.db.setSetting('packet_log_enabled', '1');
    harness.db.setSetting('packet_log_debug_mode', '1');

    await harness.grant(harness.limited.id, 'packetmonitor', 'read', harness.sourceA);

    await harness.db.insertPacketLogAsync({
      packet_id: 1,
      timestamp: Date.now(),
      from_node: 100,
      to_node: 4294967295,
      portnum: PortNum.TEXT_MESSAGE_APP,
      portnum_name: 'TEXT_MESSAGE_APP',
      encrypted: false,
      direction: 'rx',
      transport_mechanism: TransportMechanism.LORA,
      sourceId: harness.sourceA,
    });

    await harness.db.insertPacketLogAsync({
      packet_id: 2,
      timestamp: Date.now() + 1,
      from_node: 100,
      to_node: 200,
      portnum: PortNum.ROUTING_APP,
      portnum_name: 'ROUTING_APP',
      encrypted: false,
      direction: 'rx',
      transport_mechanism: TransportMechanism.LORA,
      sourceId: harness.sourceA,
      is_debug_only: true,
    });

    await harness.db.insertRadioDebugLogAsync({
      sourceId: harness.sourceA,
      timestamp: 1_700_000_001_000,
      direction: 'rx',
      frame_type: 'logRecord',
      level: 20,
      level_name: 'INFO',
      log_source: 'Router',
      summary: '[Router] Packet RX',
      details_json: '{"message":"Packet RX"}',
    });

    await harness.db.insertRadioDebugLogAsync({
      sourceId: harness.sourceA,
      timestamp: 1_700_000_002_000,
      direction: 'rx',
      frame_type: 'meshPacket',
      level: 20,
      level_name: 'INFO',
      log_source: 'ServerDecrypt',
      portnum: PortNum.TEXT_MESSAGE_APP,
      portnum_name: 'TEXT_MESSAGE_APP',
      from_node: 100,
      to_node: 4294967295,
      decrypt_status: 'server',
      summary: '[TEXT_MESSAGE_APP] Alpha -> broadcast: Hello',
      details_json: '{"preview":"Hello"}',
    });
  });

  afterEach(async () => {
    await harness.db.packetLog.clearPacketLogs(harness.sourceA);
    await harness.db.radioDebugLog.clearLogs(harness.sourceA);
    await harness.cleanup();
  });

  it('filters out is_debug_only rows when include_debug=false and supports date sort', async () => {
    const agent = await harness.loginAs(harness.admin);

    const allRes = await agent.get(`/api/packets?sourceId=${harness.sourceA}&sort=asc`);
    expect(allRes.status).toBe(200);
    expect(allRes.body.packets).toHaveLength(2);
    expect(allRes.body.packets[0].packet_id).toBe(1);
    expect(allRes.body.packets[1].packet_id).toBe(2);

    const normalRes = await agent.get(`/api/packets?sourceId=${harness.sourceA}&include_debug=false&sort=desc`);
    expect(normalRes.status).toBe(200);
    expect(normalRes.body.packets).toHaveLength(1);
    expect(normalRes.body.packets[0].packet_id).toBe(1);
  });

  it('requires configuration:read or admin for GET /api/packets/debug-logs', async () => {
    const limitedAgent = await harness.loginAs(harness.limited);
    const denied = await limitedAgent.get(`/api/packets/debug-logs?sourceId=${harness.sourceA}`);
    expect(denied.status).toBe(403);

    await harness.grant(harness.limited.id, 'configuration', 'read', harness.sourceA);
    const allowed = await limitedAgent.get(`/api/packets/debug-logs?sourceId=${harness.sourceA}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.logs).toHaveLength(2);
    expect(allowed.body.logs[0].frame_type).toBe('meshPacket');
  });

  it('supports date sorting and enhanced debug filters (portnum, node, decrypt_status, frame_category)', async () => {
    const agent = await harness.loginAs(harness.admin);

    const ascRes = await agent.get(`/api/packets/debug-logs?sourceId=${harness.sourceA}&sort=asc`);
    expect(ascRes.status).toBe(200);
    expect(ascRes.body.logs.map((l: { frame_type: string }) => l.frame_type)).toEqual(['logRecord', 'meshPacket']);

    const serverDecRes = await agent.get(
      `/api/packets/debug-logs?sourceId=${harness.sourceA}&decrypt_status=server&portnum=${PortNum.TEXT_MESSAGE_APP}&node=100`
    );
    expect(serverDecRes.status).toBe(200);
    expect(serverDecRes.body.logs).toHaveLength(1);
    expect(serverDecRes.body.logs[0].portnum_name).toBe('TEXT_MESSAGE_APP');

    const fwRes = await agent.get(`/api/packets/debug-logs?sourceId=${harness.sourceA}&frame_category=firmware`);
    expect(fwRes.status).toBe(200);
    expect(fwRes.body.logs).toHaveLength(1);
    expect(fwRes.body.logs[0].frame_type).toBe('logRecord');
  });

  it('allows admin to clear debug logs', async () => {
    const agent = await harness.loginAs(harness.admin);
    const delRes = await agent.delete(`/api/packets/debug-logs?sourceId=${harness.sourceA}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deletedCount).toBe(2);

    const after = await agent.get(`/api/packets/debug-logs?sourceId=${harness.sourceA}`);
    expect(after.status).toBe(200);
    expect(after.body.logs).toHaveLength(0);
  });
});
