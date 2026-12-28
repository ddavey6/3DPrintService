import { z } from 'zod';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB
export const MAX_FILES_PER_QUOTE = 5;
export const FILE_RETENTION_DAYS = 30;
export const ALLOWED_MODEL_EXTENSIONS = ['.stl', '.3mf', '.obj', '.step', '.stp'] as const;
export const ZIP_MAX_ENTRIES = 250;
export const ZIP_MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MiB (high-poly Bambu .3mf XML)
const ZIP_BOMB_RATIO_THRESHOLD_BYTES = 50 * 1024 * 1024; // 50 MiB
const ZIP_BOMB_MAX_RATIO = 40;

export type ModelFileExtension = (typeof ALLOWED_MODEL_EXTENSIONS)[number];

export type ModelFileKind =
  | 'stl_binary'
  | 'stl_ascii'
  | '3mf_sliced'
  | '3mf_unsliced'
  | 'obj'
  | 'step';

export interface ZipCentralDirectoryResult {
  valid: boolean;
  entries: Array<{
    name: string;
    compressedSize: number;
    uncompressedSize: number;
  }>;
  entryCount: number;
  totalCompressedBytes: number;
  totalUncompressedBytes: number;
  compressionRatio: number;
  hasContentTypes: boolean;
  hasModelFile: boolean;
  hasSliceInfo: boolean;
  hasGcode: boolean;
  error?: string;
}

export interface FileValidationResult {
  valid: boolean;
  sanitizedFilename: string;
  extension: ModelFileExtension | '';
  fileKind: ModelFileKind | null;
  mimeType: string;
  sizeBytes: number;
  error?: string;
}

export const PRINTER_BUILD_VOLUMES = {
  X2D: {
    code: 'X2D',
    name: 'Bambu Lab X2D',
    single: { xMm: 256, yMm: 256, zMm: 260 },
    dual: { xMm: 235.5, yMm: 256, zMm: 256 },
  },
  A1_MINI: {
    code: 'A1_MINI',
    name: 'Bambu Lab A1 Mini',
    single: { xMm: 180, yMm: 180, zMm: 180 },
  },
} as const;

export const modelDimensionsSchema = z.object({
  xMm: z.number().finite().positive().max(10000),
  yMm: z.number().finite().positive().max(10000),
  zMm: z.number().finite().positive().max(10000),
  triangleCount: z.number().int().min(0).max(50_000_000).optional(),
  volumeCm3: z.number().finite().min(0).max(1_000_000).optional(),
});

export type ModelDimensions = z.infer<typeof modelDimensionsSchema>;

export const slicerImportRecordSchema = z.object({
  sourceType: z.enum(['sliced_3mf', 'unsliced_3mf', 'gcode', 'screenshot_ocr', 'manual']),
  filename: z.string().max(200).optional().default(''),
  confidence: z.number().min(0).max(100).nullable().optional(),
  extractedSummary: z.record(z.string(), z.unknown()).default({}),
  warnings: z.array(z.string().max(400)).max(30).default([]),
});

export type SlicerImportRecordInput = z.infer<typeof slicerImportRecordSchema>;

export interface PrinterFitResult {
  fitsX2DSingle: boolean;
  fitsX2DDual: boolean;
  fitsA1Mini: boolean;
  rotatedToFitX2DSingle: boolean;
  rotatedToFitA1Mini: boolean;
  summary: string;
}

function fitsVolume(
  dims: { xMm: number; yMm: number; zMm: number },
  vol: { xMm: number; yMm: number; zMm: number },
): { fits: boolean; rotated: boolean } {
  if (dims.zMm > vol.zMm + 0.05) {
    return { fits: false, rotated: false };
  }
  const normal = dims.xMm <= vol.xMm + 0.05 && dims.yMm <= vol.yMm + 0.05;
  if (normal) return { fits: true, rotated: false };
  const rotated = dims.yMm <= vol.xMm + 0.05 && dims.xMm <= vol.yMm + 0.05;
  return { fits: rotated, rotated };
}

export function checkPrinterFit(dims: { xMm: number; yMm: number; zMm: number }): PrinterFitResult {
  const x2dSingle = fitsVolume(dims, PRINTER_BUILD_VOLUMES.X2D.single);
  const x2dDual = fitsVolume(dims, PRINTER_BUILD_VOLUMES.X2D.dual);
  const a1Mini = fitsVolume(dims, PRINTER_BUILD_VOLUMES.A1_MINI.single);

  let summary = 'Exceeds X2D and A1 Mini build volumes — splitting or scaling required.';
  if (a1Mini.fits && x2dSingle.fits) {
    summary = 'Fits both Bambu Lab A1 Mini and X2D.';
  } else if (x2dDual.fits) {
    summary = 'Fits Bambu Lab X2D (single or dual nozzle).';
  } else if (x2dSingle.fits) {
    summary = 'Fits Bambu Lab X2D (single-nozzle zone only).';
  }

  return {
    fitsX2DSingle: x2dSingle.fits,
    fitsX2DDual: x2dDual.fits,
    fitsA1Mini: a1Mini.fits,
    rotatedToFitX2DSingle: x2dSingle.rotated,
    rotatedToFitA1Mini: a1Mini.rotated,
    summary,
  };
}

export function sanitizeFilename(rawName: string): string {
  const base = rawName.replace(/^.*[\\/]/, '');
  // Strip control chars and unsafe filesystem/header chars
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f"<>:|?*\\]+/g, '')
    .replace(/[^\w.\-() ]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();

  if (!cleaned) return 'model.stl';
  if (cleaned.length <= 140) return cleaned;

  const dotIdx = cleaned.lastIndexOf('.');
  if (dotIdx > 0 && cleaned.length - dotIdx <= 12) {
    const ext = cleaned.slice(dotIdx);
    return `${cleaned.slice(0, 140 - ext.length).trim()}${ext}`;
  }
  return cleaned.slice(0, 140);
}

export function getModelExtension(filename: string): ModelFileExtension | '' {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith('.3mf')) return '.3mf';
  if (lower.endsWith('.stl')) return '.stl';
  if (lower.endsWith('.obj')) return '.obj';
  if (lower.endsWith('.step')) return '.step';
  if (lower.endsWith('.stp')) return '.stp';
  return '';
}

function readAsciiPrefix(bytes: Uint8Array, length: number): string {
  const end = Math.min(bytes.length, length);
  let out = '';
  for (let i = 0; i < end; i++) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function isDangerousSignature(bytes: Uint8Array): boolean {
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return true; // MZ / Windows PE
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true; // ELF
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return true; // %PDF
  if (bytes.length >= 4 && bytes[0] === 0xca && bytes[1] === 0xfe && bytes[2] === 0xba && bytes[3] === 0xbe) return true; // Mach-O fat
  if (bytes.length >= 4 && bytes[0] === 0xfe && bytes[1] === 0xed && bytes[2] === 0xfa && (bytes[3] === 0xce || bytes[3] === 0xcf)) return true; // Mach-O
  const head = readAsciiPrefix(bytes, 512).trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<script') || head.startsWith('<svg')) {
    return true;
  }
  return false;
}

function hasNullByte(bytes: Uint8Array, maxScan = 65536): boolean {
  const end = Math.min(bytes.length, maxScan);
  for (let i = 0; i < end; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

function emptyZipResult(error: string): ZipCentralDirectoryResult {
  return {
    valid: false,
    entries: [],
    entryCount: 0,
    totalCompressedBytes: 0,
    totalUncompressedBytes: 0,
    compressionRatio: 0,
    hasContentTypes: false,
    hasModelFile: false,
    hasSliceInfo: false,
    hasGcode: false,
    error,
  };
}

/**
 * Pure O(entries) ZIP End-of-Central-Directory and Central Directory inspector.
 * Performs zero decompression so Cloudflare Worker CPU stays < 1 ms and ZIP bombs are caught safely.
 */
export function inspectZipCentralDirectory(bytes: Uint8Array): ZipCentralDirectoryResult {
  if (bytes.length < 22) {
    return emptyZipResult('Archive is too small to be a valid 3MF/ZIP file.');
  }
  // Standard ZIP local file header magic bytes (PK\x03\x04)
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    return emptyZipResult('File is not a valid 3MF archive (missing ZIP header).');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const maxCommentLen = 65535;
  const searchStart = Math.max(0, bytes.length - 22 - maxCommentLen);

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= searchStart; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return emptyZipResult('Corrupt 3MF archive (missing End of Central Directory record).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return emptyZipResult('ZIP64 archives are not supported for direct upload.');
  }
  if (totalEntries === 0) {
    return emptyZipResult('3MF archive is empty.');
  }
  if (totalEntries > ZIP_MAX_ENTRIES) {
    return emptyZipResult(`3MF archive contains too many entries (${totalEntries} > ${ZIP_MAX_ENTRIES}).`);
  }
  if (cdOffset + cdSize > eocdOffset || cdOffset < 0) {
    return emptyZipResult('Corrupt 3MF archive (invalid central directory bounds).');
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const entries: ZipCentralDirectoryResult['entries'] = [];
  let totalCompressedBytes = 0;
  let totalUncompressedBytes = 0;
  let hasContentTypes = false;
  let hasModelFile = false;
  let hasSliceInfo = false;
  let hasGcode = false;

  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
      return emptyZipResult('Corrupt 3MF archive (invalid central directory entry).');
    }
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);

    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.length) {
      return emptyZipResult('Corrupt 3MF archive (truncated entry name).');
    }

    const name = decoder.decode(bytes.subarray(nameStart, nameEnd));
    if (
      !name ||
      name.includes('\u0000') ||
      name.startsWith('/') ||
      name.includes('\\') ||
      name.split('/').some((seg) => seg === '..')
    ) {
      return emptyZipResult('3MF archive rejected due to unsafe internal file path.');
    }

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      return emptyZipResult('ZIP64 entries are not supported.');
    }

    totalCompressedBytes += compressedSize;
    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > ZIP_MAX_UNCOMPRESSED_BYTES) {
      return emptyZipResult(
        `3MF archive exceeds maximum uncompressed size limit (${Math.round(ZIP_MAX_UNCOMPRESSED_BYTES / (1024 * 1024))} MB).`,
      );
    }

    const lower = name.toLowerCase();
    if (lower === '[content_types].xml') hasContentTypes = true;
    if (lower.endsWith('.model')) hasModelFile = true;
    if (lower === 'metadata/slice_info.config') hasSliceInfo = true;
    if (lower.endsWith('.gcode')) hasGcode = true;

    entries.push({ name, compressedSize, uncompressedSize });
    offset = nameEnd + extraLen + commentLen;
  }

  const compressionRatio =
    totalCompressedBytes > 0 ? totalUncompressedBytes / totalCompressedBytes : totalUncompressedBytes;
  if (
    totalUncompressedBytes > ZIP_BOMB_RATIO_THRESHOLD_BYTES &&
    compressionRatio > ZIP_BOMB_MAX_RATIO
  ) {
    return emptyZipResult('3MF archive rejected by ZIP-bomb compression ratio safeguard.');
  }

  return {
    valid: true,
    entries,
    entryCount: totalEntries,
    totalCompressedBytes,
    totalUncompressedBytes,
    compressionRatio: Math.round(compressionRatio * 100) / 100,
    hasContentTypes,
    hasModelFile,
    hasSliceInfo,
    hasGcode,
  };
}

export function validateUploadedModelFile(
  rawFilename: string,
  bytes: Uint8Array,
): FileValidationResult {
  const sanitizedFilename = sanitizeFilename(rawFilename);
  const extension = getModelExtension(sanitizedFilename);
  const sizeBytes = bytes.byteLength;

  if (!extension) {
    return {
      valid: false,
      sanitizedFilename,
      extension: '',
      fileKind: null,
      mimeType: 'application/octet-stream',
      sizeBytes,
      error: 'Unsupported file type. Upload STL, 3MF, OBJ, or STEP (.step/.stp) files.',
    };
  }
  if (sizeBytes === 0) {
    return {
      valid: false,
      sanitizedFilename,
      extension,
      fileKind: null,
      mimeType: 'application/octet-stream',
      sizeBytes,
      error: 'Uploaded file is empty.',
    };
  }
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    return {
      valid: false,
      sanitizedFilename,
      extension,
      fileKind: null,
      mimeType: 'application/octet-stream',
      sizeBytes,
      error: `File exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.`,
    };
  }
  if (isDangerousSignature(bytes)) {
    return {
      valid: false,
      sanitizedFilename,
      extension,
      fileKind: null,
      mimeType: 'application/octet-stream',
      sizeBytes,
      error: 'File content rejected by security scan (unexpected executable or HTML signature).',
    };
  }

  if (extension === '.3mf') {
    const zip = inspectZipCentralDirectory(bytes);
    if (!zip.valid) {
      return {
        valid: false,
        sanitizedFilename,
        extension,
        fileKind: null,
        mimeType: 'model/3mf',
        sizeBytes,
        error: zip.error ?? 'Invalid 3MF file.',
      };
    }
    if (!zip.hasContentTypes && !zip.hasModelFile) {
      return {
        valid: false,
        sanitizedFilename,
        extension,
        fileKind: null,
        mimeType: 'model/3mf',
        sizeBytes,
        error: 'ZIP archive does not appear to be a valid 3MF model file.',
      };
    }
    return {
      valid: true,
      sanitizedFilename,
      extension,
      fileKind: zip.hasGcode ? '3mf_sliced' : '3mf_unsliced',
      mimeType: 'model/3mf',
      sizeBytes,
    };
  }

  if (extension === '.stl') {
    // Check ASCII STL first
    const head = readAsciiPrefix(bytes, 4096).trimStart().toLowerCase();
    if (head.startsWith('solid') && !hasNullByte(bytes, 8192)) {
      const scanText = readAsciiPrefix(bytes, Math.min(bytes.length, 65536)).toLowerCase();
      if (scanText.includes('facet') && scanText.includes('vertex')) {
        return {
          valid: true,
          sanitizedFilename,
          extension,
          fileKind: 'stl_ascii',
          mimeType: 'model/stl',
          sizeBytes,
        };
      }
    }
    // Check Binary STL (80-byte header + uint32 triangle count + 50 bytes/triangle)
    if (sizeBytes >= 84) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const triCount = view.getUint32(80, true);
      if (triCount >= 1 && triCount <= 5_000_000 && 84 + triCount * 50 === sizeBytes) {
        return {
          valid: true,
          sanitizedFilename,
          extension,
          fileKind: 'stl_binary',
          mimeType: 'model/stl',
          sizeBytes,
        };
      }
    }
    return {
      valid: false,
      sanitizedFilename,
      extension,
      fileKind: null,
      mimeType: 'model/stl',
      sizeBytes,
      error: 'Invalid or truncated STL file (does not match binary or ASCII STL structure).',
    };
  }

  if (extension === '.obj') {
    if (hasNullByte(bytes)) {
      return {
        valid: false,
        sanitizedFilename,
        extension,
        fileKind: null,
        mimeType: 'model/obj',
        sizeBytes,
        error: 'OBJ file must be valid plain text geometry.',
      };
    }
    const sample = readAsciiPrefix(bytes, Math.min(bytes.length, 131072));
    const hasGeomLine = /(^|\r?\n)\s*(v|vn|vt|f|o|g)\s+\S/.test(sample);
    if (!hasGeomLine) {
      return {
        valid: false,
        sanitizedFilename,
        extension,
        fileKind: null,
        mimeType: 'model/obj',
        sizeBytes,
        error: 'File does not contain valid Wavefront OBJ geometry lines.',
      };
    }
    return {
      valid: true,
      sanitizedFilename,
      extension,
      fileKind: 'obj',
      mimeType: 'model/obj',
      sizeBytes,
    };
  }

  // .step / .stp
  if (hasNullByte(bytes)) {
    return {
      valid: false,
      sanitizedFilename,
      extension,
      fileKind: null,
      mimeType: 'model/step',
      sizeBytes,
      error: 'STEP file must be valid ISO-10303-21 ASCII text.',
    };
  }
  const sample = readAsciiPrefix(bytes, Math.min(bytes.length, 16384));
  const trimmed = sample.trimStart().toUpperCase();
  if (!trimmed.startsWith('ISO-10303-21;') || (!trimmed.includes('HEADER;') && !trimmed.includes('DATA;'))) {
    return {
      valid: false,
      sanitizedFilename,
      extension,
      fileKind: null,
      mimeType: 'model/step',
      sizeBytes,
      error: 'Invalid STEP file (missing ISO-10303-21 header).',
    };
  }

  return {
    valid: true,
    sanitizedFilename,
    extension,
    fileKind: 'step',
    mimeType: 'model/step',
    sizeBytes,
  };
}
