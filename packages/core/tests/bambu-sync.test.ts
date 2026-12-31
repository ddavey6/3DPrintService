import { describe, expect, it } from 'vitest';
import {
  classifyPrinterSyncHealth,
  mapBambuTrayMaterialToCode,
  normalizeBambuHex,
  normalizeBambuRfidUid,
  parseRawBambuMqttReport,
} from '../src/bambu-sync.ts';
import {
  decodeMqttPackets,
  encodeConnect,
  encodePingReq,
  encodePublish,
  encodeSubscribe,
} from '../../../tools/bambu-bridge/mqtt-readonly.mjs';

describe('bambu-sync core normalizer & safety guards', () => {
  it('normalizes 8-char RGBA and 6-char hex codes and RFID UIDs while ignoring zero placeholders', () => {
    expect(normalizeBambuHex('0D8A82FF')).toBe('#0D8A82');
    expect(normalizeBambuHex('#161616')).toBe('#161616');
    expect(normalizeBambuHex('invalid')).toBe('');

    expect(normalizeBambuRfidUid({ tray_uuid: 'A1B2C3D4E5F6' })).toBe('A1B2C3D4E5F6');
    expect(normalizeBambuRfidUid({ tray_uuid: '00000000', tag_uid: '99AABBCC' })).toBe('99AABBCC');
    expect(normalizeBambuRfidUid({ tray_uuid: '0000000000000000', tag_uid: '' })).toBeNull();
  });

  it('maps Bambu tray types and sub-brands onto CV3DP pricing material codes', () => {
    expect(mapBambuTrayMaterialToCode('PLA', 'PLA Basic')).toBe('PLA_BASIC');
    expect(mapBambuTrayMaterialToCode('PLA', 'PLA Matte')).toBe('PLA_MATTE');
    expect(mapBambuTrayMaterialToCode('PLA', 'PLA Silk+')).toBe('PLA_SILK');
    expect(mapBambuTrayMaterialToCode('PLA-CF', 'PLA-CF')).toBe('PLA_CF');
    expect(mapBambuTrayMaterialToCode('PETG', 'PETG Translucent')).toBe('PETG_TRANSLUCENT');
    expect(mapBambuTrayMaterialToCode('PETG', 'PETG-CF')).toBe('PETG_CF');
    expect(mapBambuTrayMaterialToCode('PETG', 'PETG HF')).toBe('PETG_BASIC_HF');
    expect(mapBambuTrayMaterialToCode('PA', 'PAHT-CF')).toBe('PA_CF');
    expect(mapBambuTrayMaterialToCode('TPU', 'TPU 95A HF')).toBe('TPU');
  });

  it('handles three-state remain values, tray_weight=0, external vt_tray, and strips sensitive fields', () => {
    const raw = {
      print: {
        gcode_state: 'RUNNING',
        home_flag: 0x80, // remain estimate enabled
        ota_ver: '01.02.00.00',
        mc_percent: 42,
        mc_remaining_time: 85,
        nozzle_temper: 220,
        bed_temper: 60,
        chamber_temper: 34,
        task_id: 'TASK-77',
        subtask_name: 'Cable_Clip_x2.gcode.3mf',
        ams_mapping: [0, 2],
        ip: '192.168.1.99',
        serial: 'SECRET_SERIAL',
        access_code: '12345678',
        wifi: { ssid: 'HomeWifi' },
        ams: {
          ams: [
            {
              id: '0',
              humidity_raw: '22',
              temp: '29.5',
              dry_time: 120,
              tray: [
                {
                  id: '0',
                  tray_type: 'PLA',
                  tray_sub_brands: 'PLA Basic',
                  tray_color: '0D8A82FF',
                  tray_uuid: 'RFID-TEAL-01',
                  tray_weight: '1000',
                  remain: 75,
                },
                {
                  id: '1',
                  tray_type: 'PETG',
                  tray_sub_brands: '',
                  tray_color: 'FF6600FF',
                  tray_weight: '0',
                  remain: -1,
                },
                {
                  id: '2',
                  // empty slot: absent remain & absent tray_type
                },
                {
                  id: '3',
                  tray_type: 'PLA',
                  tray_sub_brands: 'PLA Matte',
                  tray_color: '222222FF',
                  tray_weight: '0',
                  remain: 40,
                },
              ],
            },
          ],
        },
        vt_tray: {
          id: '254',
          tray_type: 'TPU',
          tray_sub_brands: 'TPU 95A',
          tray_color: '161616FF',
          remain: -1,
        },
      },
    };

    const parsed = parseRawBambuMqttReport('X2D', raw, {
      reportedAt: '2026-12-28T04:00:00.000Z',
      amsModel: 'AMS 2 Pro',
    });
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('192.168.1.99');
    expect(serialized).not.toContain('SECRET_SERIAL');
    expect(serialized).not.toContain('12345678');
    expect(serialized).not.toContain('HomeWifi');

    expect(parsed.availabilityStatus).toBe('printing');
    expect(parsed.remainEstimateEnabled).toBe(true);
    expect(parsed.firmwareVersion).toBe('01.02.00.00');
    expect(parsed.amsHumidityLevel).toBe(22);
    expect(parsed.amsDryTimeMinutes).toBe(120);
    expect(parsed.activeJob?.externalJobKey).toBe('X2D:task-77');
    expect(parsed.trays).toHaveLength(5);

    // Slot 1: genuine RFID spool with valid nominal weight
    expect(parsed.trays[0]).toMatchObject({
      slotIndex: 1,
      location: 'x2d_ams',
      isEmpty: false,
      rfidUid: 'RFID-TEAL-01',
      materialCode: 'PLA_BASIC',
      colourHex: '#0D8A82',
      remainPercent: 75,
      estimatedGrams: 750,
    });
    // Slot 2: untagged (-1)
    expect(parsed.trays[1]).toMatchObject({
      slotIndex: 2,
      isEmpty: false,
      rfidUid: null,
      remainPercent: null,
      estimatedGrams: null,
    });
    // Slot 3: empty (NOT 0%)
    expect(parsed.trays[2]).toMatchObject({
      slotIndex: 3,
      isEmpty: true,
      remainPercent: null,
      estimatedGrams: null,
    });
    // Slot 4: tray_weight=0 -> never multiply by 0
    expect(parsed.trays[3]).toMatchObject({
      slotIndex: 4,
      isEmpty: false,
      nominalWeightG: null,
      remainPercent: 40,
      estimatedGrams: null,
    });
    // External holder
    expect(parsed.trays[4]).toMatchObject({
      slotIndex: null,
      location: 'external_spool_holder',
      materialCode: 'TPU',
      remainPercent: null,
    });
  });

  it('ignores remain percentages when home_flag 0x80 is disabled or AMS Lite is attached', () => {
    const raw = {
      print: {
        gcode_state: 'IDLE',
        home_flag: 0,
        ams: {
          ams: [
            {
              id: '0',
              tray: [
                {
                  id: '0',
                  tray_type: 'PLA',
                  tray_weight: '1000',
                  tray_uuid: 'TAG-1',
                  remain: 100,
                },
              ],
            },
          ],
        },
      },
    };
    const disabled = parseRawBambuMqttReport('X2D', raw, { amsModel: 'AMS 2 Pro' });
    expect(disabled.remainEstimateEnabled).toBe(false);
    expect(disabled.trays[0]?.remainPercent).toBeNull();
    expect(disabled.trays[0]?.estimatedGrams).toBeNull();

    const lite = parseRawBambuMqttReport(
      'A1_MINI',
      { print: { ...raw.print, home_flag: 0x80 } },
      { amsModel: 'AMS Lite' },
    );
    expect(lite.isAmsLite).toBe(true);
    expect(lite.trays[0]?.location).toBe('a1_mini_ams');
    expect(lite.trays[0]?.remainPercent).toBeNull();
    expect(lite.trays[0]?.estimatedGrams).toBeNull();
  });

  it('classifies printer sync health thresholds accurately', () => {
    const now = Date.parse('2026-12-28T05:00:00.000Z');
    expect(classifyPrinterSyncHealth(null, 'never', now).health).toBe('unconfigured');
    expect(classifyPrinterSyncHealth('2026-12-28T04:58:00.000Z', 'ok', now).health).toBe('live');
    expect(classifyPrinterSyncHealth('2026-12-28T04:48:00.000Z', 'ok', now).health).toBe('stale');
    expect(classifyPrinterSyncHealth('2026-12-28T04:10:00.000Z', 'ok', now).health).toBe('offline');
    expect(classifyPrinterSyncHealth('2026-12-28T04:59:00.000Z', 'error', now).health).toBe('error');
  });

  it('frames MQTT 3.1.1 packets and physically blocks non-pushall commands in mqtt-readonly', () => {
    const connectBuf = encodeConnect({ clientId: 'c1', username: 'bblp', password: 'pw' });
    expect(connectBuf[0]).toBe(0x10);
    const subBuf = encodeSubscribe({ packetId: 1, topicFilter: 'device/S1/report' });
    expect(subBuf[0]).toBe(0x82);
    expect(encodePingReq()).toEqual(Buffer.from([0xc0, 0x00]));

    const pushAll = JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall' } });
    const pubBuf = encodePublish({ topic: 'device/S1/request', payload: pushAll });
    const decoded = decodeMqttPackets(Buffer.concat([Buffer.from([0x20, 0x02, 0x00, 0x00]), pubBuf, Buffer.from([0xd0, 0x00])]));
    expect(decoded.packets).toHaveLength(3);
    expect(decoded.packets[0]).toMatchObject({ type: 'CONNACK', returnCode: 0 });
    expect(decoded.packets[1]).toMatchObject({ type: 'PUBLISH', topic: 'device/S1/request', payload: pushAll });
    expect(decoded.packets[2]).toMatchObject({ type: 'PINGRESP' });

    expect(() =>
      encodePublish({
        topic: 'device/S1/request',
        payload: JSON.stringify({ print: { command: 'stop' } }),
      }),
    ).toThrow(/Read-only safety guard/);
  });

  it('maps PLA Metal and PLA Galaxy sub-brands to PLA_SILK specialty tier', () => {
    expect(mapBambuTrayMaterialToCode('PLA', 'PLA Metal')).toBe('PLA_SILK');
    expect(mapBambuTrayMaterialToCode('PLA', 'PLA Galaxy')).toBe('PLA_SILK');
    expect(mapBambuTrayMaterialToCode('PLA', 'PLA Silk+')).toBe('PLA_SILK');
    expect(mapBambuTrayMaterialToCode('PLA', 'PLA Basic')).toBe('PLA_BASIC');
  });
});
