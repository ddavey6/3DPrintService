import { existsSync, readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  mapBambuMaterialToCode,
  mapParsedFilamentsToCustomerRequest,
  parseBambuGcodeText,
  parseSlicerFile,
} from '../src/slicer-parser.ts';

function buildSliced3mfFixture(sliceInfoXml: string, projectSettings: Record<string, unknown>, modelSettingsXml?: string): Uint8Array {
  const entries: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<Types/>'),
    '3D/3dmodel.model': strToU8('<model unit="millimeter"/>'),
    'Metadata/slice_info.config': strToU8(sliceInfoXml),
    'Metadata/project_settings.config': strToU8(JSON.stringify(projectSettings)),
  };
  if (modelSettingsXml) {
    entries['Metadata/model_settings.config'] = strToU8(modelSettingsXml);
  }
  return zipSync(entries);
}

describe('slicer-parser', () => {
  it('maps Bambu Lab filament strings cleanly to pricing codes', () => {
    expect(mapBambuMaterialToCode('PLA', 'Bambu PLA Basic @BBL X2D 0.4 nozzle')).toBe('PLA_BASIC');
    expect(mapBambuMaterialToCode('PLA', 'Bambu PLA Matte @BBL A1M')).toBe('PLA_MATTE');
    expect(mapBambuMaterialToCode('PLA', 'Bambu PLA Silk+')).toBe('PLA_SILK');
    expect(mapBambuMaterialToCode('PETG', 'Bambu PETG HF')).toBe('PETG_BASIC_HF');
    expect(mapBambuMaterialToCode('PETG', 'Bambu PETG Translucent')).toBe('PETG_TRANSLUCENT');
    expect(mapBambuMaterialToCode('PLA-CF', 'Bambu PLA-CF')).toBe('PLA_CF');
    expect(mapBambuMaterialToCode('PETG-CF')).toBe('PETG_CF');
    expect(mapBambuMaterialToCode('PAHT-CF')).toBe('PA_CF');
    expect(mapBambuMaterialToCode('TPU', 'TPU 95A HF')).toBe('TPU');
    expect(mapBambuMaterialToCode('PC')).toBe('PC');
    expect(mapBambuMaterialToCode('ABS')).toBe('ABS');
    expect(mapBambuMaterialToCode('ASA')).toBe('ASA');
  });

  it('extracts multi-plate and multi-material stats from sliced .gcode.3mf without double counting', () => {
    const sliceInfo = `<?xml version="1.0" encoding="UTF-8"?>
<config>
  <header>
    <header_item key="X-BBL-Client-Type" value="slicer"/>
    <header_item key="X-BBL-Client-Version" value="02.09.02.60"/>
  </header>
  <plate>
    <metadata key="index" value="1"/>
    <metadata key="prediction" value="14400"/>
    <metadata key="weight" value="100.5"/>
    <filament id="1" tray_info_idx="GFA00" type="PLA" color="#161616" used_m="27.2" used_g="80.5"/>
    <filament id="2" tray_info_idx="GFA01" type="PLA" color="#F4F4F4" used_m="6.7" used_g="20.0"/>
  </plate>
  <plate>
    <metadata key="index" value="2"/>
    <metadata key="prediction" value="3600"/>
    <metadata key="weight" value="25.0"/>
    <filament id="3" tray_info_idx="GFG02" type="PETG" color="#0E6B5B" used_m="8.1" used_g="25.0"/>
  </plate>
</config>`;
    const project = {
      printer_model: 'Bambu Lab X2D',
      print_settings_id: '0.20mm Standard @BBL X2D',
      filament_type: ['PLA', 'PLA', 'PETG'],
      filament_settings_id: ['Bambu PLA Basic', 'Bambu PLA Matte', 'Bambu PETG HF'],
      filament_colour: ['#161616FF', '#F4F4F4FF', '#0E6B5BFF'],
      layer_height: '0.2',
      sparse_infill_density: '15%',
      wall_loops: '3',
      enable_support: '1',
    };
    const modelSettings = `<config><plate><metadata key="plater_id" value="1"/><metadata key="plater_name" value="Main Body"/></plate></config>`;

    const result = parseSlicerFile('job.gcode.3mf', buildSliced3mfFixture(sliceInfo, project, modelSettings));
    expect(result.fileFormat).toBe('bambu_sliced_3mf');
    expect(result.hasSlicingStats).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.plates).toHaveLength(2);
    expect(result.plates[0]!.name).toBe('Main Body');
    expect(result.plates[0]!.quantitiesAlreadyMultiplied).toBe(true);
    expect(result.plates[0]!.printTimeMinutes).toBe(240);
    expect(result.plates[0]!.filaments[0]!.materialCode).toBe('PLA_BASIC');
    expect(result.plates[0]!.filaments[0]!.totalGrams).toBe(80.5);
    expect(result.plates[0]!.filaments[1]!.materialCode).toBe('PLA_MATTE');
    expect(result.plates[0]!.filaments[1]!.totalGrams).toBe(20);
    expect(result.plates[1]!.printTimeMinutes).toBe(60);
    expect(result.plates[1]!.filaments[0]!.materialCode).toBe('PETG_BASIC_HF');
    expect(result.metadata.supportEnabled).toBe(true);
  });

  it('flags plate weight vs per-filament sum mismatch without double counting', () => {
    const sliceInfo = `<config><plate>
      <metadata key="index" value="1"/>
      <metadata key="prediction" value="7200"/>
      <metadata key="weight" value="150"/>
      <filament id="1" type="PLA" used_g="120"/>
    </plate></config>`;
    const result = parseSlicerFile('mismatch.gcode.3mf', buildSliced3mfFixture(sliceInfo, {}));
    expect(result.hasSlicingStats).toBe(true);
    expect(result.warnings.some((w) => w.includes('differs from reported plate weight'))).toBe(true);
    expect(result.plates[0]!.filaments[0]!.totalGrams).toBe(120);
  });

  it('detects unsliced Bambu .3mf project files cleanly', () => {
    const sliceInfo = `<config><header>
      <header_item key="X-BBL-Client-Type" value="slicer"/>
      <header_item key="X-BBL-Client-Version" value="02.09.02.60"/>
    </header></config>`;
    const res = parseSlicerFile(
      'unsliced.3mf',
      buildSliced3mfFixture(sliceInfo, {
        printer_model: 'Bambu Lab X2D',
        filament_type: ['PLA', 'PLA'],
        filament_colour: ['#79101AFF', '#EBDABAFF'],
      }),
    );
    expect(res.fileFormat).toBe('bambu_unsliced_3mf');
    expect(res.hasSlicingStats).toBe(false);
    expect(res.metadata.printerModel).toBe('Bambu Lab X2D');
    expect(res.metadata.configuredFilaments[0]?.colourHex).toBe('#79101A');
  });

  it('parses standalone Bambu/Orca G-code comment statistics', () => {
    const gcode = `
; printer_model = Bambu Lab X2D
; total estimated time: 2h 35m
; total filament weight [g] : 64.5
; filament used [g] = 44.5, 20.0
; filament_type = PLA;PETG
; filament_colour = #000000;#FFFFFF
G28
`;
    const res = parseBambuGcodeText(gcode);
    expect(res.hasSlicingStats).toBe(true);
    expect(res.plates[0]!.printTimeMinutes).toBe(155);
    expect(res.plates[0]!.filaments).toHaveLength(2);
    expect(res.plates[0]!.filaments[0]!.totalGrams).toBe(44.5);
    expect(res.plates[0]!.filaments[1]!.materialCode).toBe('PETG_BASIC_HF');
  });

  const realBaublePath = '/home/antigravity/upload/499edc12-8c10-4d0e-beb0-20f6b10e4206/Knitted_Bauble_Daniel.3mf';
  it.skipIf(!existsSync(realBaublePath))('parses uploaded real Knitted_Bauble_Daniel.3mf safely without decompressing mesh XML', () => {
    const bytes = new Uint8Array(readFileSync(realBaublePath));
    const start = performance.now();
    const res = parseSlicerFile('Knitted_Bauble_Daniel.3mf', bytes);
    const elapsedMs = performance.now() - start;

    expect(res.fileFormat).toBe('bambu_unsliced_3mf');
    expect(res.hasSlicingStats).toBe(false);
    expect(res.metadata.printerModel).toBe('Bambu Lab X2D');
    expect(res.metadata.faceCount).toBe(334510);
    expect(res.metadata.configuredFilaments).toHaveLength(3);
    expect(res.metadata.configuredFilaments[0]?.colourHex).toBe('#79101A');
    expect(res.thumbnailBytes && res.thumbnailBytes.byteLength > 1000).toBe(true);
    expect(elapsedMs).toBeLessThan(1500);
  });

  it('does not turn a generic PETG label into a requested colour', () => {
    const parsed = [{ materialCode: 'PETG_BASIC_HF', colourName: 'PETG' }];
    expect(mapParsedFilamentsToCustomerRequest(parsed, [], [])[0]?.colourName).toBe('');
    expect(mapParsedFilamentsToCustomerRequest(parsed, [{ materialCode: 'PETG_BASIC_HF' }], [])[0]?.colourName).toBe('');
  });

  it('P1-4: maps two PLA colours 1-to-1 by hex without reusing a customer index', () => {
    const customer = [
      { materialCode: 'PLA_BASIC', colourName: 'Bambu Lab Black', productId: 10 },
      { materialCode: 'PLA_BASIC', colourName: 'Bambu Lab Jade White', productId: 20 },
    ];
    const swatches = [
      { id: 10, manufacturer: 'Bambu Lab', materialCode: 'PLA_BASIC', colourName: 'Black', swatchHex: '#000000' },
      { id: 20, manufacturer: 'Bambu Lab', materialCode: 'PLA_BASIC', colourName: 'Jade White', swatchHex: '#FFFFFF' },
    ];
    // Reversed plate order with alpha suffixes
    const mapped = mapParsedFilamentsToCustomerRequest(
      [
        { materialCode: 'PLA_BASIC', colourHex: '#FFFFFFFF', colourName: 'PLA #FFFFFF' },
        { materialCode: 'PLA_BASIC', colourHex: '#000000FF', colourName: 'PLA #000000' },
        { materialCode: 'PLA_BASIC', colourHex: '#FF0000', colourName: 'PLA #FF0000' },
      ],
      customer,
      swatches,
    );
    expect(mapped[0]).toMatchObject({ customerIndex: 1, productId: 20, colourName: 'Bambu Lab Jade White', matchReason: 'hex_match' });
    expect(mapped[1]).toMatchObject({ customerIndex: 0, productId: 10, colourName: 'Bambu Lab Black', matchReason: 'hex_match' });
    expect(mapped[2]).toMatchObject({ customerIndex: null, productId: null, matchReason: 'unmatched' });
  });

  it('P1-4: maps mixed PLA + TPU materials by material code without overwriting product IDs', () => {
    const customer = [
      { materialCode: 'PLA_BASIC', colourName: 'Bambu Lab Black', productId: 11 },
      { materialCode: 'TPU', colourName: 'Bambu Lab Teal', productId: 22 },
    ];
    const mapped = mapParsedFilamentsToCustomerRequest(
      [
        { materialCode: 'TPU', colourName: 'TPU' },
        { materialCode: 'PLA_BASIC', colourName: 'PLA' },
      ],
      customer,
    );
    expect(mapped[0]).toMatchObject({ customerIndex: 1, materialCode: 'TPU', productId: 22, colourName: 'Bambu Lab Teal', matchReason: 'material_match' });
    expect(mapped[1]).toMatchObject({ customerIndex: 0, materialCode: 'PLA_BASIC', productId: 11, colourName: 'Bambu Lab Black', matchReason: 'material_match' });
  });

  it('P1-4: keeps customer material/product on generic OCR fallback without duplicating indices', () => {
    const customer = [
      { materialCode: 'PETG_BASIC', colourName: 'Bambu Lab Translucent Blue', productId: 33 },
    ];
    const mapped = mapParsedFilamentsToCustomerRequest(
      [
        { materialCode: 'PLA_BASIC', colourName: '' },
        { materialCode: 'PLA_BASIC', colourName: '' },
      ],
      customer,
      [],
      { isGenericFallback: true },
    );
    expect(mapped[0]).toMatchObject({ customerIndex: 0, materialCode: 'PETG_BASIC', productId: 33, colourName: 'Bambu Lab Translucent Blue', matchReason: 'fallback_position' });
    expect(mapped[1]).toMatchObject({ customerIndex: null, materialCode: 'PLA_BASIC', productId: null, matchReason: 'unmatched' });
  });
});

it('reads Bambu combined time comments and maps PETG to the catalogue', () => {
  const result = parseBambuGcodeText('; model printing time: 2h 40m; total estimated time: 2h49m\n; total filament weight [g] : 96.46\n; filament_type = PETG');
  expect(result.plates[0]).toMatchObject({printTimeMinutes:169,filaments:[{totalGrams:96.46,materialCode:'PETG_BASIC_HF'}]});
  expect(parseBambuGcodeText('; total filament weight [g] : 96.46').warnings.join()).toContain('No total time');
});

it('uses all embedded G-code files when slicing XML is absent', () => {
  const bytes = zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    '3D/3dmodel.model': strToU8('<model/>'),
    ...Object.fromEntries([1,2,3].map(n => [`Metadata/plate_${n}.gcode`,
      strToU8(`; total estimated time: 1h\n; total filament weight [g] : ${n * 10}`)])),
  });
  const result = parseSlicerFile('multi.gcode.3mf', bytes);
  expect(result.plates.map(p => p.filaments[0]?.totalGrams)).toEqual([10,20,30]);
});
