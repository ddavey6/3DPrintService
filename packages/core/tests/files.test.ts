import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  MAX_UPLOAD_BYTES,
  checkPrinterFit,
  inspectZipCentralDirectory,
  sanitizeFilename,
  validateUploadedModelFile,
} from '../src/files.ts';

function makeBinaryStl(triangleCount: number): Uint8Array {
  const bytes = new Uint8Array(84 + triangleCount * 50);
  const view = new DataView(bytes.buffer);
  bytes.set(strToU8('CV3DP Test Binary STL'), 0);
  view.setUint32(80, triangleCount, true);
  return bytes;
}

function makeMinimal3mf(extraEntries: Record<string, Uint8Array> = {}): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    ),
    '3D/3dmodel.model': strToU8('<model unit="millimeter"><resources/><build/></model>'),
    ...extraEntries,
  });
}

describe('files validation & security guards', () => {
  it('sanitizes paths and unsafe characters from filenames', () => {
    expect(sanitizeFilename('../../etc/passwd/cool<part>?.stl')).toBe('coolpart.stl');
    expect(sanitizeFilename('..\\evil\\model.3mf')).toBe('model.3mf');
    expect(sanitizeFilename('a'.repeat(200) + '.gcode.3mf').length).toBeLessThanOrEqual(140);
  });

  it('accepts valid binary and ASCII STL files', () => {
    const bin = validateUploadedModelFile('gear.stl', makeBinaryStl(12));
    expect(bin.valid).toBe(true);
    expect(bin.fileKind).toBe('stl_binary');

    const ascii = strToU8(`solid cube
facet normal 0 0 1
  outer loop
    vertex 0 0 0
    vertex 10 0 0
    vertex 0 10 0
  endloop
endfacet
endsolid cube`);
    const ascRes = validateUploadedModelFile('cube.STL', ascii);
    expect(ascRes.valid).toBe(true);
    expect(ascRes.fileKind).toBe('stl_ascii');
  });

  it('accepts valid OBJ, STEP, unsliced 3MF, and sliced 3MF', () => {
    const obj = strToU8('# test obj\nv 0 0 0\nv 10 0 0\nv 0 10 0\nf 1 2 3\n');
    expect(validateUploadedModelFile('bracket.obj', obj).fileKind).toBe('obj');

    const step = strToU8('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n');
    expect(validateUploadedModelFile('housing.step', step).fileKind).toBe('step');
    expect(validateUploadedModelFile('housing.stp', step).fileKind).toBe('step');

    const unsliced = makeMinimal3mf();
    expect(validateUploadedModelFile('project.3mf', unsliced).fileKind).toBe('3mf_unsliced');

    const sliced = makeMinimal3mf({
      'Metadata/plate_1.gcode': strToU8('; total estimated time: 1h 20m\nG28\n'),
    });
    expect(validateUploadedModelFile('plate.gcode.3mf', sliced).fileKind).toBe('3mf_sliced');
  });

  it('rejects disguised executables, HTML, truncated STLs, and oversized files', () => {
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    expect(validateUploadedModelFile('evil.stl', exe).valid).toBe(false);

    const html = strToU8('<!DOCTYPE html><html><script>alert(1)</script></html>');
    expect(validateUploadedModelFile('xss.obj', html).valid).toBe(false);

    const pdf = strToU8('%PDF-1.7 fake');
    expect(validateUploadedModelFile('doc.step', pdf).valid).toBe(false);

    const truncatedStl = makeBinaryStl(12).subarray(0, 120);
    expect(validateUploadedModelFile('broken.stl', truncatedStl).valid).toBe(false);

    const oversized = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    oversized.set(exe);
    expect(validateUploadedModelFile('huge.stl', oversized).valid).toBe(false);
  });

  it('rejects ZIP path traversal and excessive entry counts without inflating', () => {
    const traversal = makeMinimal3mf({
      '../outside.txt': strToU8('boom'),
    });
    const travRes = inspectZipCentralDirectory(traversal);
    expect(travRes.valid).toBe(false);
    expect(travRes.error).toMatch(/unsafe internal file path/i);

    const manyEntries: Record<string, Uint8Array> = {
      '[Content_Types].xml': strToU8('<Types/>'),
    };
    for (let i = 0; i < 255; i++) {
      manyEntries[`a/f${i}.txt`] = strToU8('x');
    }
    const zipMany = zipSync(manyEntries);
    expect(inspectZipCentralDirectory(zipMany).valid).toBe(false);
  });

  it('rejects ZIP bomb high compression ratio claims in central directory', () => {
    // 60 MiB of zeros compresses >1000x via deflate
    const zeros = zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      '3D/bomb.model': new Uint8Array(60 * 1024 * 1024),
    }, { level: 9 });
    expect(zeros.byteLength).toBeLessThan(1024 * 1024);
    const res = inspectZipCentralDirectory(zeros);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/ZIP-bomb/i);
  });

  it('checks printer fit with 90 degree XY rotation', () => {
    expect(checkPrinterFit({ xMm: 100, yMm: 100, zMm: 100 }).fitsA1Mini).toBe(true);
    expect(checkPrinterFit({ xMm: 250, yMm: 150, zMm: 120 }).fitsA1Mini).toBe(false);
    expect(checkPrinterFit({ xMm: 250, yMm: 150, zMm: 120 }).fitsX2DSingle).toBe(true);
    expect(checkPrinterFit({ xMm: 250, yMm: 150, zMm: 120 }).fitsX2DDual).toBe(true);
    expect(checkPrinterFit({ xMm: 250, yMm: 150, zMm: 120 }).rotatedToFitX2DSingle).toBe(false);
    expect(checkPrinterFit({ xMm: 300, yMm: 100, zMm: 100 }).fitsX2DSingle).toBe(false);
  });
});
