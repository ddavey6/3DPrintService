import { describe, expect, it } from 'vitest';
import { parseBambuScreenshotOcrText } from '../src/ocr-parser.ts';

describe('ocr-parser', () => {
  it('parses single-colour Bambu Studio slicing summary with breakdown and no double counting', () => {
    const text = `
      Plate 1
      Model: 84.2 g
      Support: 11.8 g
      Brim: 4.0 g
      Total filament: 100.0 g
      Total time: 4h 15m
    `;
    const res = parseBambuScreenshotOcrText(text, 92);
    expect(res.totalGrams).toBe(100);
    expect(res.totalPrintMinutes).toBe(255);
    expect(res.breakdown.modelGrams).toBe(84.2);
    expect(res.breakdown.supportGrams).toBe(11.8);
    expect(res.breakdown.brimGrams).toBe(4);
    expect(res.plates[0]!.name).toBe('Plate 1');
    expect(res.plates[0]!.filaments[0]!.totalGrams).toBe(100);
    expect(res.warnings).toEqual([]);
  });

  it('parses multi-colour rows and kg/day formats', () => {
    const text = `
      1 PLA Basic 820.5g
      2 PETG-CF 0.25kg
      Total filament: 1.07 kg
      Estimated time: 1d 2h 30m
    `;
    const res = parseBambuScreenshotOcrText(text, 88);
    expect(res.totalGrams).toBe(1070);
    expect(res.totalPrintMinutes).toBe(1590);
    expect(res.detectedMaterials).toHaveLength(2);
    expect(res.detectedMaterials[0]!.materialCode).toBe('PLA_BASIC');
    expect(res.detectedMaterials[0]!.grams).toBe(820.5);
    expect(res.detectedMaterials[1]!.materialCode).toBe('PETG_CF');
    expect(res.detectedMaterials[1]!.grams).toBe(250);
  });

  it('flags mismatch between breakdown components and Total', () => {
    const text = `
      Model: 50 g
      Flushed: 10 g
      Prime tower: 5 g
      Total filament: 90 g
      Total time: 2h 10m
    `;
    const res = parseBambuScreenshotOcrText(text, 86);
    expect(res.totalGrams).toBe(90);
    expect(res.warnings.some((w) => w.includes('COMPONENT_SUM_MISMATCH'))).toBe(true);
  });

  it('warns on low confidence and missing values', () => {
    const res = parseBambuScreenshotOcrText('blurry image text', 54);
    expect(res.totalGrams).toBeNull();
    expect(res.totalPrintMinutes).toBeNull();
    expect(res.warnings.some((w) => w.includes('Low OCR confidence'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('filament grams'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('print time'))).toBe(true);
  });
});

it('keeps three plate rows and avoids counting the project total twice', () => {
  const result = parseBambuScreenshotOcrText('Plate 1 96.46g 2h49m\nPlate 2 120g 3h30m\nPlate 3 117.70g 3h27m\nTotal 334.16g 9h46m');
  expect(result.plates.map(p => p.printTimeMinutes)).toEqual([169,210,207]);
  expect(result.totalGrams).toBe(334.16);
  expect(result.totalPrintMinutes).toBe(586);
});
it('uses combined totals only once when rows are unavailable', () => {
  const result = parseBambuScreenshotOcrText('3 plates\nTotal 108.2 m / 334.16 g\nTotal time 9h46m');
  expect(result.plates).toHaveLength(1);
  expect(result.plates[0]).toMatchObject({name:'3 plates combined',printTimeMinutes:586,filaments:[{totalGrams:334.16}]});
  expect(parseBambuScreenshotOcrText('3 plates\nPlate 1 96.46 g 2h49m').plates).toEqual([]);
});
