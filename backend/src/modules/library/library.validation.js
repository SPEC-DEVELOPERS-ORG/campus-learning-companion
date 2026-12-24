import path from 'node:path';
import { z } from 'zod';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { RESOURCE_TYPES } from './resource.model.js';

export const REPORT_CATEGORIES = Object.freeze([
  'inappropriate',
  'copyright',
  'wrong_course',
  'corrupted',
  'duplicate',
  'other',
]);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const MIN_EXAM_YEAR = 1990;
const MAX_EXAM_YEAR = 2100;
export const MAX_RESOURCE_PAGE = 10000;
const TEXT_MIME_TYPES = new Set(['text/plain', 'text/markdown', 'text/x-markdown']);
const FORBIDDEN_TEXT_PREFIX_STREAM = /^(#!|<\?php|<script[\s>/]|<!doctype\s+html|<html[\s>/])/i;
const FORBIDDEN_TEXT_PREFIX_EOF =
  /^(#!|<\?php|<script(?:[\s>/]|$)|<!doctype\s+html|<html(?:[\s>/]|$))/i;

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04 (OOXML Local File Header)
const ZIP_CD_MAGIC = [0x50, 0x4b, 0x01, 0x02]; // PK\x01\x02 (ZIP Central Directory Header)
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // DOC/PPT/XLS
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46]; // RIFF
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50]; // WEBP at offset 8

function hasMagicAt(buffer, bytes, offset = 0) {
  if (!Buffer.isBuffer(buffer) || buffer.length < offset + bytes.length) {
    return false;
  }
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[offset + i] !== bytes[i]) {
      return false;
    }
  }
  return true;
}

function hasForbiddenLeadingMagic(buffer) {
  return (
    hasMagicAt(buffer, [0x4d, 0x5a]) || // MZ (PE/EXE)
    hasMagicAt(buffer, [0x7f, 0x45, 0x4c, 0x46]) || // ELF
    hasMagicAt(buffer, PDF_MAGIC) ||
    hasMagicAt(buffer, ZIP_MAGIC)
  );
}

const MAX_OOXML_HEADER_BYTES = 256 * 1024;
const MAX_OOXML_BUFFER_BYTES = 32 * 1024;
const MAX_OOXML_ENTRIES = 512;
const MAX_OOXML_TOTAL_ENTRIES = 8192;
const MAX_OOXML_TOTAL_HEADER_BYTES = 2 * 1024 * 1024;
const OLE2_HEADER_SIZE = 512;
const MAX_OLE2_FAT_CACHE_BYTES = 256 * 1024;
const MAX_OLE2_DIR_SECTORS = 64;
const MAX_OLE2_DIFAT_SECTORS = 32;
const MAX_OLE2_EARLY_VERDICTS = 2048;
const MAX_OLE2_REGULAR_SECTOR = 0xfffffffa;
const MAX_OLE2_SKIP_BYTES = 32 * 1024 * 1024;

const OOXML_PACKAGE_RULES = Object.freeze({
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    expectedDir: 'word/',
    forbiddenDirs: ['ppt/', 'xl/'],
  },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
    expectedDir: 'ppt/',
    forbiddenDirs: ['word/', 'xl/'],
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    expectedDir: 'xl/',
    forbiddenDirs: ['word/', 'ppt/'],
  },
});

const OLE2_PACKAGE_RULES = Object.freeze({
  'application/msword': {
    expectedStreams: ['WordDocument'],
    forbiddenStreams: ['PowerPoint Document', 'Workbook', 'Book'],
  },
  'application/vnd.ms-powerpoint': {
    expectedStreams: ['PowerPoint Document'],
    forbiddenStreams: ['WordDocument', 'Workbook', 'Book'],
  },
  'application/vnd.ms-excel': {
    expectedStreams: ['Workbook', 'Book'],
    forbiddenStreams: ['WordDocument', 'PowerPoint Document'],
  },
});

function invalidFileContentError() {
  return new AppError(
    'Uploaded file content does not match its declared file type',
    HTTP_STATUS.BAD_REQUEST,
    'INVALID_FILE_CONTENT'
  );
}

/**
 * Bounded streaming OOXML package inspector (`.docx`, `.pptx`, `.xlsx`).
 * Processes arbitrarily sized incoming chunks incrementally, bounds only unfinished
 * header buffering (`MAX_OOXML_BUFFER_BYTES`) and total parsed header metadata
 * (`MAX_OOXML_HEADER_BYTES`), scans trailing deterministic headers for forbidden
 * cross-format or encrypted-OOXML entries, and requires positive `[Content_Types].xml`
 * plus the expected format-specific directory without decompression.
 */
function isForbiddenOoxmlEntry(entryName, forbiddenDirs) {
  return (
    entryName === 'EncryptionInfo' ||
    entryName === 'EncryptedPackage' ||
    forbiddenDirs.some((dir) => entryName.startsWith(dir))
  );
}

function isPlausibleOoxmlEntryNameBytes(nameBuf) {
  for (let i = 0; i < nameBuf.length; i += 1) {
    if (nameBuf[i] < 0x20) {
      return false;
    }
  }
  return true;
}

function isSupportedZipCompressionMethod(method) {
  return method <= 20 || method === 98 || method === 99;
}

export function createOoxmlStreamValidator({ expectedDir, forbiddenDirs }) {
  const zipSig = Buffer.from(ZIP_MAGIC);
  const cdSig = Buffer.from(ZIP_CD_MAGIC);
  let buffer = Buffer.alloc(0);
  let skipRemaining = 0;
  let sawDataDescriptor = false;
  let centralDirectoryMode = false;
  let metadataBytes = 0;
  let entryCount = 0;
  let cdMetadataBytes = 0;
  let cdEntryCount = 0;
  let hasContentTypes = false;
  let hasExpectedDir = false;
  let scanCompleted = false;

  function recordEntryName(entryName) {
    if (isForbiddenOoxmlEntry(entryName, forbiddenDirs)) {
      throw invalidFileContentError();
    }
    if (entryName === '[Content_Types].xml') {
      hasContentTypes = true;
    }
    if (entryName.startsWith(expectedDir)) {
      hasExpectedDir = true;
    }
  }

  return {
    onChunk(chunk) {
      if (scanCompleted) {
        return;
      }

      let buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buf.length === 0) {
        return;
      }

      if (skipRemaining > 0) {
        if (buf.length <= skipRemaining) {
          skipRemaining -= buf.length;
          return;
        }
        buf = buf.subarray(skipRemaining);
        skipRemaining = 0;
      }

      buffer = buffer.length > 0 ? Buffer.concat([buffer, buf]) : buf;

      while (!scanCompleted) {
        if (sawDataDescriptor) {
          if (buffer.length < 4) {
            break;
          }
          const lfhIdx = buffer.indexOf(zipSig);
          const cdIdx = buffer.indexOf(cdSig);
          if (lfhIdx === -1 && cdIdx === -1) {
            if (buffer.length > 3) {
              buffer = buffer.subarray(buffer.length - 3);
            }
            break;
          }

          const useCd = cdIdx !== -1 && (lfhIdx === -1 || cdIdx < lfhIdx);
          const nextIdx = useCd ? cdIdx : lfhIdx;
          if (nextIdx > 0) {
            buffer = buffer.subarray(nextIdx);
          }

          if (useCd) {
            if (buffer.length < 46) {
              break;
            }
            const method = buffer.readUInt16LE(10);
            const fileNameLen = buffer.readUInt16LE(28);
            if (
              fileNameLen === 0 ||
              fileNameLen > 512 ||
              !isSupportedZipCompressionMethod(method)
            ) {
              buffer = buffer.subarray(4);
              continue;
            }
            const recordNeeded = 46 + fileNameLen;
            if (buffer.length < recordNeeded) {
              break;
            }
            const nameBuf = buffer.subarray(46, 46 + fileNameLen);
            if (!isPlausibleOoxmlEntryNameBytes(nameBuf)) {
              buffer = buffer.subarray(4);
              continue;
            }
            cdEntryCount += 1;
            cdMetadataBytes += recordNeeded;
            if (
              cdEntryCount > MAX_OOXML_TOTAL_ENTRIES ||
              cdMetadataBytes > MAX_OOXML_TOTAL_HEADER_BYTES
            ) {
              throw invalidFileContentError();
            }
            recordEntryName(nameBuf.toString('utf8'));
            buffer = buffer.subarray(recordNeeded);
            continue;
          }

          if (buffer.length < 30) {
            break;
          }
          const versionNeeded = buffer.readUInt16LE(4);
          const method = buffer.readUInt16LE(8);
          const fileNameLen = buffer.readUInt16LE(26);
          const extraLen = buffer.readUInt16LE(28);
          if (
            (versionNeeded & 0xff) > 63 ||
            !isSupportedZipCompressionMethod(method) ||
            fileNameLen === 0 ||
            fileNameLen > 512
          ) {
            buffer = buffer.subarray(4);
            continue;
          }
          const nameEnd = 30 + fileNameLen;
          if (buffer.length < nameEnd) {
            break;
          }
          const nameBuf = buffer.subarray(30, nameEnd);
          if (!isPlausibleOoxmlEntryNameBytes(nameBuf)) {
            buffer = buffer.subarray(4);
            continue;
          }
          entryCount += 1;
          metadataBytes += nameEnd + extraLen;
          if (
            (!hasExpectedDir || !hasContentTypes) &&
            (entryCount > MAX_OOXML_ENTRIES || metadataBytes > MAX_OOXML_HEADER_BYTES)
          ) {
            throw invalidFileContentError();
          }
          if (
            entryCount > MAX_OOXML_TOTAL_ENTRIES ||
            metadataBytes > MAX_OOXML_TOTAL_HEADER_BYTES
          ) {
            throw invalidFileContentError();
          }
          recordEntryName(nameBuf.toString('utf8'));
          // In bit-3 mode local compressed sizes may be zero or unframed, so scan from after filename
          // instead of skipping payload chunks blindly.
          buffer = buffer.subarray(nameEnd);
          continue;
        }

        if (centralDirectoryMode) {
          if (buffer.length < 4) {
            break;
          }
          if (hasMagicAt(buffer, ZIP_CD_MAGIC, 0)) {
            if (buffer.length < 46) {
              break;
            }
            const fileNameLen = buffer.readUInt16LE(28);
            const extraLen = buffer.readUInt16LE(30);
            const commentLen = buffer.readUInt16LE(32);
            if (fileNameLen > 512) {
              throw invalidFileContentError();
            }
            const recordTotalSize = 46 + fileNameLen + extraLen + commentLen;
            if (recordTotalSize > MAX_OOXML_BUFFER_BYTES) {
              throw invalidFileContentError();
            }
            if (buffer.length < recordTotalSize) {
              break;
            }
            cdEntryCount += 1;
            cdMetadataBytes += recordTotalSize;
            if (
              cdEntryCount > MAX_OOXML_TOTAL_ENTRIES ||
              cdMetadataBytes > MAX_OOXML_TOTAL_HEADER_BYTES
            ) {
              throw invalidFileContentError();
            }
            if (fileNameLen > 0) {
              recordEntryName(buffer.subarray(46, 46 + fileNameLen).toString('utf8'));
            }
            buffer = buffer.subarray(recordTotalSize);
            continue;
          }
          if (hasMagicAt(buffer, ZIP_MAGIC, 0)) {
            centralDirectoryMode = false;
            continue;
          }
          scanCompleted = true;
          buffer = Buffer.alloc(0);
          break;
        }

        if (buffer.length < 4) {
          break;
        }

        if (!hasMagicAt(buffer, ZIP_MAGIC, 0)) {
          if (entryCount === 0) {
            throw invalidFileContentError();
          }
          if (hasMagicAt(buffer, ZIP_CD_MAGIC, 0)) {
            centralDirectoryMode = true;
            continue;
          }
          scanCompleted = true;
          buffer = Buffer.alloc(0);
          break;
        }

        if (buffer.length < 30) {
          break;
        }

        const flags = buffer.readUInt16LE(6);
        const compressedSize = buffer.readUInt32LE(18);
        const fileNameLen = buffer.readUInt16LE(26);
        const extraLen = buffer.readUInt16LE(28);

        if (fileNameLen === 0 || fileNameLen > 512) {
          throw invalidFileContentError();
        }

        const headerTotalSize = 30 + fileNameLen + extraLen;
        if (headerTotalSize > MAX_OOXML_BUFFER_BYTES) {
          throw invalidFileContentError();
        }
        if (buffer.length < headerTotalSize) {
          break;
        }

        const nextEntryCount = entryCount + 1;
        const nextMetadataBytes = metadataBytes + headerTotalSize;
        if (
          (!hasExpectedDir || !hasContentTypes) &&
          (nextEntryCount > MAX_OOXML_ENTRIES || nextMetadataBytes > MAX_OOXML_HEADER_BYTES)
        ) {
          throw invalidFileContentError();
        }
        if (
          nextEntryCount > MAX_OOXML_TOTAL_ENTRIES ||
          nextMetadataBytes > MAX_OOXML_TOTAL_HEADER_BYTES
        ) {
          throw invalidFileContentError();
        }

        entryCount = nextEntryCount;
        metadataBytes = nextMetadataBytes;
        recordEntryName(buffer.subarray(30, 30 + fileNameLen).toString('utf8'));

        const remaining = buffer.subarray(headerTotalSize);
        if (flags & 0x0008) {
          sawDataDescriptor = true;
          buffer = remaining;
        } else if (remaining.length >= compressedSize) {
          buffer = remaining.subarray(compressedSize);
        } else {
          skipRemaining = compressedSize - remaining.length;
          buffer = Buffer.alloc(0);
          break;
        }
      }

      if (!scanCompleted && !sawDataDescriptor && buffer.length > MAX_OOXML_BUFFER_BYTES) {
        throw invalidFileContentError();
      }
    },

    onEnd() {
      if (entryCount === 0 || !hasExpectedDir || !hasContentTypes) {
        throw invalidFileContentError();
      }
    },
  };
}

/**
 * Bounded streaming OLE2 Compound File Binary inspector (`.doc`, `.ppt`, `.xls`).
 * Parses the MS-CFB header and bounded DIFAT (header + continuation DIFAT sectors)
 * and FAT sectors, then follows the directory FAT chain across fragmented sectors
 * without buffering arbitrary intermediate payloads.
 */
export function createOle2StreamValidator({ expectedStreams, forbiddenStreams }) {
  let headerBuf = Buffer.alloc(0);
  let headerParsed = false;
  let streamOffset = 0;
  let sectorSize = 512;
  let entriesPerFatSector = 128;

  const wantedDifatSectors = new Map(); // physicalSector -> difatOrdinal
  const visitedDifatSectors = new Set();
  const wantedFatSectors = new Map(); // physicalSector -> fatOrdinal
  const fatSectors = new Map(); // fatOrdinal -> Buffer
  const wantedDirSectors = new Set();
  const visitedDirSectors = new Set();
  const dirChain = [];
  const resolvedDirVerdicts = new Map(); // wanted physicalSector -> 'clean' | 'expected' | 'forbidden'
  const earlyDirVerdicts = new Map(); // unseen physicalSector -> 'expected' | 'forbidden'
  let dirInspectCursor = 0;
  let lastCompletedSectorIdx = -1;
  let remainingDifatLimit = 0;
  let dirChainTail = null;
  let maxWantedDirSector = -1;
  let maxCachedFatSectors = 0;

  let activeSectorIdx = -1;
  let activeSectorBuf = Buffer.alloc(0);
  let validated = false;

  function recomputeMaxDirSector() {
    let max = -1;
    for (const sec of wantedDirSectors) {
      if (sec > max) {
        max = sec;
      }
    }
    maxWantedDirSector = max;
  }

  function classifyDirectoryBuffer(dirBuffer) {
    for (let offset = 0; offset + 128 <= dirBuffer.length; offset += 128) {
      const entry = dirBuffer.subarray(offset, offset + 128);
      const nameByteLen = entry.readUInt16LE(64);
      const objectType = entry[66];

      if (nameByteLen >= 2 && nameByteLen <= 64 && nameByteLen % 2 === 0) {
        const name = entry.subarray(0, nameByteLen - 2).toString('utf16le');
        if (forbiddenStreams.includes(name)) {
          return 'forbidden';
        }
        if (objectType === 2 && expectedStreams.includes(name)) {
          return 'expected';
        }
      }
    }
    return 'clean';
  }

  function evaluateDirChainPrefix() {
    while (dirInspectCursor < dirChain.length && !validated) {
      const targetSec = dirChain[dirInspectCursor];
      if (targetSec > lastCompletedSectorIdx) {
        break;
      }
      const verdict = resolvedDirVerdicts.get(targetSec) ?? earlyDirVerdicts.get(targetSec);
      resolvedDirVerdicts.delete(targetSec);
      earlyDirVerdicts.delete(targetSec);

      if (verdict === 'forbidden') {
        throw invalidFileContentError();
      }
      if (verdict === 'expected') {
        validated = true;
        earlyDirVerdicts.clear();
        resolvedDirVerdicts.clear();
        return;
      }
      dirInspectCursor += 1;
    }
  }

  function advanceDirChain() {
    while (dirChainTail !== null && wantedDirSectors.size < MAX_OLE2_DIR_SECTORS) {
      const fatOrdinal = Math.floor(dirChainTail / entriesPerFatSector);
      const fatBuf = fatSectors.get(fatOrdinal);
      if (!fatBuf) {
        break;
      }

      const slot = dirChainTail % entriesPerFatSector;
      const nextSector = fatBuf.readUInt32LE(slot * 4);
      if (nextSector >= MAX_OLE2_REGULAR_SECTOR) {
        dirChainTail = null;
        break;
      }

      if (visitedDirSectors.has(nextSector)) {
        dirChainTail = null;
        break;
      }

      if ((nextSector + 1) * sectorSize > MAX_OLE2_SKIP_BYTES) {
        throw invalidFileContentError();
      }

      visitedDirSectors.add(nextSector);
      wantedDirSectors.add(nextSector);
      dirChain.push(nextSector);
      if (nextSector > maxWantedDirSector) {
        maxWantedDirSector = nextSector;
      }
      dirChainTail = nextSector;
    }
    if (dirChainTail === null || dirChain.length > dirInspectCursor) {
      evaluateDirChainPrefix();
    }
  }

  function processDifatSector(sectorIdx, sectorBuf) {
    const difatOrdinal = wantedDifatSectors.get(sectorIdx);
    wantedDifatSectors.delete(sectorIdx);

    const entriesInDifat = entriesPerFatSector - 1;
    const baseOrdinal = 109 + difatOrdinal * entriesInDifat;

    for (let i = 0; i < entriesInDifat; i += 1) {
      const fatOrdinal = baseOrdinal + i;
      if (fatOrdinal >= maxCachedFatSectors) {
        break;
      }
      const fatSec = sectorBuf.readUInt32LE(i * 4);
      if (fatSec < MAX_OLE2_REGULAR_SECTOR && (fatSec + 1) * sectorSize <= MAX_OLE2_SKIP_BYTES) {
        wantedFatSectors.set(fatSec, fatOrdinal);
      }
    }

    const nextDifat = sectorBuf.readUInt32LE(entriesInDifat * 4);
    if (
      difatOrdinal + 1 < remainingDifatLimit &&
      nextDifat < MAX_OLE2_REGULAR_SECTOR &&
      !visitedDifatSectors.has(nextDifat) &&
      (nextDifat + 1) * sectorSize <= MAX_OLE2_SKIP_BYTES
    ) {
      visitedDifatSectors.add(nextDifat);
      wantedDifatSectors.set(nextDifat, difatOrdinal + 1);
    }
  }

  function processCompletedSector(sectorIdx, sectorBuf) {
    if (wantedDifatSectors.has(sectorIdx)) {
      processDifatSector(sectorIdx, sectorBuf);
    }

    if (wantedFatSectors.has(sectorIdx)) {
      const fatOrdinal = wantedFatSectors.get(sectorIdx);
      if (fatSectors.size < maxCachedFatSectors) {
        fatSectors.set(fatOrdinal, sectorBuf);
        advanceDirChain();
      }
    }

    if (wantedDirSectors.has(sectorIdx)) {
      resolvedDirVerdicts.set(sectorIdx, classifyDirectoryBuffer(sectorBuf));
      advanceDirChain();
    } else if (dirChainTail !== null) {
      // Cache compact expected/forbidden stream verdicts only for sectors containing
      // directory-shaped entries so late-discovered directory chains stay O(1)-bounded.
      const verdict = classifyDirectoryBuffer(sectorBuf);
      if (verdict !== 'clean') {
        if (earlyDirVerdicts.size >= MAX_OLE2_EARLY_VERDICTS) {
          throw invalidFileContentError();
        }
        earlyDirVerdicts.set(sectorIdx, verdict);
      }
    }

    lastCompletedSectorIdx = sectorIdx;
    evaluateDirChainPrefix();
  }

  return {
    onChunk(chunk) {
      if (validated) {
        return;
      }

      let buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buf.length === 0) {
        return;
      }

      if (!headerParsed) {
        const needed = OLE2_HEADER_SIZE - headerBuf.length;
        const take = Math.min(needed, buf.length);
        headerBuf =
          headerBuf.length > 0
            ? Buffer.concat([headerBuf, buf.subarray(0, take)])
            : buf.subarray(0, take);
        streamOffset += take;
        buf = buf.subarray(take);

        if (headerBuf.length < OLE2_HEADER_SIZE) {
          return;
        }

        if (!hasMagicAt(headerBuf, OLE2_MAGIC, 0) || headerBuf.readUInt16LE(28) !== 0xfffe) {
          throw invalidFileContentError();
        }

        const sectorShift = headerBuf.readUInt16LE(30);
        if (sectorShift !== 9 && sectorShift !== 12) {
          throw invalidFileContentError();
        }

        sectorSize = 1 << sectorShift;
        entriesPerFatSector = sectorSize / 4;
        maxCachedFatSectors = Math.max(1, Math.floor(MAX_OLE2_FAT_CACHE_BYTES / sectorSize));

        const numFatSectors = headerBuf.readUInt32LE(44);
        const firstDirSector = headerBuf.readUInt32LE(48);
        const firstDifatSector = headerBuf.readUInt32LE(68);
        const numDifatSectors = headerBuf.readUInt32LE(72);
        if (
          numFatSectors === 0 ||
          firstDirSector >= MAX_OLE2_REGULAR_SECTOR ||
          (firstDirSector + 1) * sectorSize > MAX_OLE2_SKIP_BYTES
        ) {
          throw invalidFileContentError();
        }

        const difatCount = Math.min(numFatSectors, 109);
        for (let i = 0; i < difatCount; i += 1) {
          const fatSec = headerBuf.readUInt32LE(76 + i * 4);
          if (
            fatSec < MAX_OLE2_REGULAR_SECTOR &&
            (fatSec + 1) * sectorSize <= MAX_OLE2_SKIP_BYTES &&
            i < maxCachedFatSectors
          ) {
            wantedFatSectors.set(fatSec, i);
          }
        }

        remainingDifatLimit = Math.min(numDifatSectors, MAX_OLE2_DIFAT_SECTORS);
        if (
          remainingDifatLimit > 0 &&
          firstDifatSector < MAX_OLE2_REGULAR_SECTOR &&
          (firstDifatSector + 1) * sectorSize <= MAX_OLE2_SKIP_BYTES
        ) {
          wantedDifatSectors.set(firstDifatSector, 0);
          visitedDifatSectors.add(firstDifatSector);
        }

        wantedDirSectors.add(firstDirSector);
        visitedDirSectors.add(firstDirSector);
        dirChain.push(firstDirSector);
        dirChainTail = firstDirSector;
        recomputeMaxDirSector();

        headerParsed = true;
        headerBuf = null;
      }

      while (buf.length > 0 && !validated) {
        const sectorIdx = Math.floor(streamOffset / sectorSize) - 1;
        const inSectorOffset = streamOffset % sectorSize;
        const take = Math.min(buf.length, sectorSize - inSectorOffset);

        const isInteresting =
          sectorIdx >= 0 &&
          (wantedDifatSectors.has(sectorIdx) ||
            wantedFatSectors.has(sectorIdx) ||
            wantedDirSectors.has(sectorIdx));
        const shouldInspectEarly =
          !isInteresting &&
          sectorIdx >= 0 &&
          dirChainTail !== null &&
          (sectorIdx + 1) * sectorSize <= MAX_OLE2_SKIP_BYTES;

        if (!isInteresting && !shouldInspectEarly) {
          streamOffset += take;
          buf = buf.subarray(take);
          if (dirChainTail === null && sectorIdx > maxWantedDirSector) {
            throw invalidFileContentError();
          }
          continue;
        }

        if (activeSectorIdx !== sectorIdx) {
          activeSectorIdx = sectorIdx;
          activeSectorBuf = Buffer.alloc(0);
        }

        const slice = buf.subarray(0, take);
        activeSectorBuf =
          activeSectorBuf.length > 0 ? Buffer.concat([activeSectorBuf, slice]) : slice;
        streamOffset += take;
        buf = buf.subarray(take);

        if (activeSectorBuf.length === sectorSize) {
          const completed = activeSectorBuf;
          activeSectorBuf = Buffer.alloc(0);
          activeSectorIdx = -1;
          processCompletedSector(sectorIdx, completed);
        }
      }
    },

    onEnd() {
      if (validated) {
        return;
      }
      if (
        activeSectorIdx >= 0 &&
        wantedDirSectors.has(activeSectorIdx) &&
        activeSectorBuf.length >= 128
      ) {
        resolvedDirVerdicts.set(activeSectorIdx, classifyDirectoryBuffer(activeSectorBuf));
        lastCompletedSectorIdx = Math.max(lastCompletedSectorIdx, activeSectorIdx);
        evaluateDirChainPrefix();
      }
      if (!validated) {
        throw invalidFileContentError();
      }
    },
  };
}

/**
 * Stateful chunk-boundary-safe validator for text and Office package uploads.
 * - Text (`text/plain`, `text/markdown`): validates UTF-8 across chunks, late NUL bytes,
 *   and forbidden executable/script prefixes across whitespace padding.
 * - OOXML (`.docx`, `.pptx`, `.xlsx`): bounded ZIP local header inspection.
 * - OLE2 (`.doc`, `.ppt`, `.xls`): bounded OLE2 directory stream inspection.
 */
export function createUploadStreamValidator(mimeType) {
  const normalizedMime = String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (OOXML_PACKAGE_RULES[normalizedMime]) {
    return createOoxmlStreamValidator(OOXML_PACKAGE_RULES[normalizedMime]);
  }

  if (OLE2_PACKAGE_RULES[normalizedMime]) {
    return createOle2StreamValidator(OLE2_PACKAGE_RULES[normalizedMime]);
  }

  if (!TEXT_MIME_TYPES.has(normalizedMime)) {
    return null;
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let leadingMagicBytes = Buffer.alloc(0);
  let leadingTextSample = '';
  let foundNonWhitespace = false;

  return {
    onChunk(chunk) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buf.length === 0) {
        return;
      }

      if (buf.includes(0x00)) {
        throw invalidFileContentError();
      }

      if (leadingMagicBytes.length < 8) {
        const needed = 8 - leadingMagicBytes.length;
        leadingMagicBytes = Buffer.concat([leadingMagicBytes, buf.subarray(0, needed)]);
        if (hasForbiddenLeadingMagic(leadingMagicBytes)) {
          throw invalidFileContentError();
        }
      }

      let decoded;
      try {
        decoded = decoder.decode(buf, { stream: true });
      } catch {
        throw invalidFileContentError();
      }

      if (leadingTextSample.length < 32 && decoded.length > 0) {
        const slice = foundNonWhitespace ? decoded : decoded.trimStart();
        if (slice.length > 0) {
          foundNonWhitespace = true;
          leadingTextSample += slice.slice(0, 32 - leadingTextSample.length);
          if (FORBIDDEN_TEXT_PREFIX_STREAM.test(leadingTextSample)) {
            throw invalidFileContentError();
          }
        }
      }
    },

    onEnd() {
      try {
        decoder.decode(new Uint8Array(0), { stream: false });
      } catch {
        throw invalidFileContentError();
      }

      if (FORBIDDEN_TEXT_PREFIX_EOF.test(leadingTextSample)) {
        throw invalidFileContentError();
      }
    },
  };
}

function isSafeUtf8Text(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return false;
  }
  const validator = createUploadStreamValidator('text/plain');
  try {
    // Use streaming decode and streaming prefix checks during 64-byte header inspection
    // so multi-byte UTF-8 chars and prefixes split across boundaries defer EOF checks to `onEnd()`.
    validator.onChunk(buffer);
    return true;
  } catch {
    return false;
  }
}

export const ALLOWED_FILE_RULES = Object.freeze({
  'application/pdf': {
    extensions: ['.pdf'],
    verifyHeader: (buf) => hasMagicAt(buf, PDF_MAGIC),
  },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    extensions: ['.docx'],
    verifyHeader: (buf) => hasMagicAt(buf, ZIP_MAGIC),
  },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
    extensions: ['.pptx'],
    verifyHeader: (buf) => hasMagicAt(buf, ZIP_MAGIC),
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    extensions: ['.xlsx'],
    verifyHeader: (buf) => hasMagicAt(buf, ZIP_MAGIC),
  },
  'application/msword': {
    extensions: ['.doc'],
    verifyHeader: (buf) => hasMagicAt(buf, OLE2_MAGIC),
  },
  'application/vnd.ms-powerpoint': {
    extensions: ['.ppt'],
    verifyHeader: (buf) => hasMagicAt(buf, OLE2_MAGIC),
  },
  'application/vnd.ms-excel': {
    extensions: ['.xls'],
    verifyHeader: (buf) => hasMagicAt(buf, OLE2_MAGIC),
  },
  'text/plain': {
    extensions: ['.txt', '.md'],
    verifyHeader: isSafeUtf8Text,
  },
  'text/markdown': {
    extensions: ['.md'],
    verifyHeader: isSafeUtf8Text,
  },
  'text/x-markdown': {
    extensions: ['.md'],
    verifyHeader: isSafeUtf8Text,
  },
  'image/png': {
    extensions: ['.png'],
    verifyHeader: (buf) => hasMagicAt(buf, PNG_MAGIC),
  },
  'image/jpeg': {
    extensions: ['.jpg', '.jpeg'],
    verifyHeader: (buf) => hasMagicAt(buf, JPEG_MAGIC),
  },
  'image/webp': {
    extensions: ['.webp'],
    verifyHeader: (buf) => hasMagicAt(buf, RIFF_MAGIC, 0) && hasMagicAt(buf, WEBP_MAGIC, 8),
  },
});

/**
 * Validate declared upload MIME type and matching file extension before streaming.
 * Rejects video files (LIB-04), HTML/SVG, executables, and mismatched extensions.
 */
export function validateDeclaredUploadFile({ mimetype, originalname } = {}) {
  const normalizedMime = String(mimetype || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (normalizedMime.startsWith('video/')) {
    throw new AppError(
      'Video resources must be external URLs rather than uploaded video files',
      HTTP_STATUS.BAD_REQUEST,
      'VIDEO_FILE_NOT_ALLOWED'
    );
  }

  const rule = ALLOWED_FILE_RULES[normalizedMime];
  if (!rule) {
    throw new AppError(
      'Unsupported file type. Only approved documents and images are allowed.',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_FILE_TYPE'
    );
  }

  const ext = path.extname(String(originalname || '')).toLowerCase();
  if (ext && !rule.extensions.includes(ext)) {
    throw new AppError(
      'File extension does not match the declared file MIME type',
      HTTP_STATUS.BAD_REQUEST,
      'FILE_EXTENSION_MISMATCH'
    );
  }

  return normalizedMime;
}

/**
 * Verify the leading file bytes match the expected signature for the declared MIME type.
 * Ensures disguised executables or spoofed MIME headers are rejected before storage.
 */
export function inspectUploadedFileHeader(mimeType, headerBuffer) {
  const normalizedMime = String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const rule = ALLOWED_FILE_RULES[normalizedMime];
  if (!rule || !rule.verifyHeader(headerBuffer)) {
    throw new AppError(
      'Uploaded file content does not match its declared file type',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_FILE_CONTENT'
    );
  }
}

export function isValidExternalVideoUrl(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const objectIdSchema = z.string().trim().regex(OBJECT_ID_REGEX, 'Invalid ObjectId format');

const optionalObjectIdSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return value;
}, objectIdSchema.optional());

const optionalTrimmedStringSchema = z.preprocess((value) => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
}, z.string().optional());

const optionalExamYearSchema = z.preprocess(
  (value) => {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed === '') {
        return undefined;
      }
      if (/^\d+$/.test(trimmed)) {
        return Number(trimmed);
      }
      return value;
    }
    return value;
  },
  z
    .number({ invalid_type_error: 'examYear must be an integer' })
    .int('examYear must be an integer')
    .min(MIN_EXAM_YEAR, `examYear must be ${MIN_EXAM_YEAR} or later`)
    .max(MAX_EXAM_YEAR, `examYear must be ${MAX_EXAM_YEAR} or earlier`)
    .optional()
);

function positiveIntQuerySchema(defaultValue, maxValue) {
  return z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === '') {
        return defaultValue;
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '') {
          return defaultValue;
        }
        if (/^\d+$/.test(trimmed)) {
          return Number(trimmed);
        }
        return value;
      }
      return value;
    },
    z
      .number({ invalid_type_error: 'Must be a positive integer' })
      .int('Must be an integer')
      .min(1, 'Must be at least 1')
      .max(maxValue, `Must be at most ${maxValue}`)
  );
}

const optionalSearchSchema = z.preprocess((value) => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
}, z.string().max(100, 'Search query cannot exceed 100 characters').optional());

const optionalTypeFilterSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return typeof value === 'string' ? value.trim() : value;
}, z.enum(RESOURCE_TYPES).optional());

const createResourceBodySchema = z
  .object({
    courseId: objectIdSchema,
    type: z.enum(RESOURCE_TYPES),
    title: z
      .string({ required_error: 'Title is required' })
      .trim()
      .min(2, 'Title must be at least 2 characters')
      .max(200, 'Title cannot exceed 200 characters'),
    description: z
      .string()
      .trim()
      .max(2000, 'Description cannot exceed 2000 characters')
      .optional()
      .default(''),
    externalUrl: optionalTrimmedStringSchema,
    examYear: optionalExamYearSchema,
  })
  .superRefine((data, ctx) => {
    if (data.type === 'video') {
      if (!data.externalUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['externalUrl'],
          message: 'Video resources require an externalUrl',
        });
      } else if (!isValidExternalVideoUrl(data.externalUrl)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['externalUrl'],
          message: 'externalUrl must be a valid http or https URL',
        });
      }
      if (data.examYear !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['examYear'],
          message: 'examYear is only supported for exam resources',
        });
      }
      return;
    }

    if (data.externalUrl !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['externalUrl'],
        message: 'externalUrl is only supported for video resources',
      });
    }

    if (data.type !== 'exam' && data.examYear !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['examYear'],
        message: 'examYear is only supported for exam resources',
      });
    }
  });

export const libraryValidation = {
  createResource: z.object({
    body: createResourceBodySchema,
  }),

  listResources: z.object({
    query: z.object({
      courseId: optionalObjectIdSchema,
      type: optionalTypeFilterSchema,
      examYear: optionalExamYearSchema,
      search: optionalSearchSchema,
      page: positiveIntQuerySchema(1, MAX_RESOURCE_PAGE),
      limit: positiveIntQuerySchema(20, 100),
    }),
  }),

  resourceIdParam: z.object({
    params: z.object({
      id: objectIdSchema,
    }),
  }),

  reportResource: z.object({
    params: z.object({
      id: objectIdSchema,
    }),
    body: z.object({
      reason: z
        .string({ required_error: 'Report reason is required' })
        .trim()
        .min(5, 'Report reason must be at least 5 characters')
        .max(1000, 'Report reason cannot exceed 1000 characters'),
      category: z.enum(REPORT_CATEGORIES).optional().default('other'),
    }),
  }),
};

/**
 * Parse `{ body, query, params }` with a Zod schema, producing consistent
 * `VALIDATION_ERROR` AppErrors even when shared `validate` middleware is a stub.
 */
export function parseLibraryRequest(schema, req) {
  try {
    return schema.parse({
      body: req.body || {},
      query: req.query || {},
      params: req.params || {},
    });
  } catch (err) {
    if (err?.name === 'ZodError') {
      const details = err.errors.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
      throw new AppError(details.join(', '), HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
    }
    throw err;
  }
}
