import crypto from 'node:crypto';
import path from 'node:path';
import { Transform } from 'node:stream';
import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

export const LIBRARY_BUCKET_NAME = 'libraryFiles';
export const DEFAULT_MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MiB
const HEADER_INSPECT_BYTES = 64;

function isValidObjectId(value) {
  if (!value) {
    return false;
  }
  return mongoose.Types.ObjectId.isValid(String(value));
}

function toObjectId(value, code = 'INVALID_FILE_ID') {
  if (!isValidObjectId(value)) {
    throw new AppError('Invalid file identifier', HTTP_STATUS.BAD_REQUEST, code);
  }
  return value instanceof mongoose.Types.ObjectId
    ? value
    : new mongoose.Types.ObjectId(String(value));
}

/**
 * Strip path traversal segments and control characters from uploaded filenames.
 */
export function sanitizeFileName(filename, fallback = 'resource') {
  const base = path.basename(String(filename || fallback));
  const cleaned = base
    .replace(/[\r\n\t\x00-\x1f\x7f"\\/;]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 180) || fallback;
}

function getDefaultBucket(bucketName = LIBRARY_BUCKET_NAME) {
  if (mongoose.connection?.readyState !== 1 || !mongoose.connection?.db) {
    throw new AppError('File storage is currently unavailable', 503, 'STORAGE_UNAVAILABLE');
  }
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName });
}

function isFileNotFoundError(err) {
  if (!err) {
    return false;
  }
  return err.code === 'ENOENT' || /FileNotFound|file not found/i.test(err.message || '');
}

/**
 * Create a GridFS storage adapter wrapping MongoDB GridFSBucket streaming APIs.
 * Supports dependency injection of `getBucket` for unit tests without a live DB.
 */
export function createStorageAdapter({
  getBucket = () => getDefaultBucket(LIBRARY_BUCKET_NAME),
} = {}) {
  async function safeAbortAndDelete(bucket, uploadStream) {
    if (!uploadStream) {
      return;
    }
    try {
      if (typeof uploadStream.abort === 'function') {
        await uploadStream.abort();
        return;
      }
    } catch {
      // Fallback to explicit delete below when abort fails.
    }
    if (uploadStream.id) {
      try {
        await bucket.delete(uploadStream.id);
      } catch {
        // Ignore cleanup errors for partial/non-existent files.
      }
    }
  }

  return {
    /**
     * Stream an incoming Readable into GridFS while computing SHA-256 and
     * enforcing file size and leading-byte inspection without full-file RAM buffering.
     */
    async uploadFromStream({
      stream,
      filename,
      mimeType,
      metadata = {},
      maxBytes = DEFAULT_MAX_FILE_SIZE_BYTES,
      inspectHeader,
    }) {
      if (!stream || typeof stream.on !== 'function') {
        throw new AppError('Upload stream is required', HTTP_STATUS.BAD_REQUEST, 'UPLOAD_REQUIRED');
      }

      const bucket = getBucket();
      const safeFilename = sanitizeFileName(filename);

      return new Promise((resolve, reject) => {
        let settled = false;
        let headerChecked = false;
        let sourceEnded = false;
        let bytesRead = 0;
        let headerChunks = [];
        let headerLength = 0;
        let uploadStream = null;
        let meterTransform = null;
        const hasher = crypto.createHash('sha256');

        const cleanupStreams = () => {
          stream.removeListener('data', onInitialData);
          stream.removeListener('end', onInitialEnd);
          stream.removeListener('error', onSourceError);
          stream.removeListener('limit', onLimitExceeded);
        };

        const fail = async (error) => {
          if (settled) {
            return;
          }
          settled = true;
          cleanupStreams();

          if (typeof stream.destroy === 'function' && !stream.destroyed) {
            stream.destroy();
          }
          if (meterTransform && !meterTransform.destroyed) {
            meterTransform.destroy();
          }
          await safeAbortAndDelete(bucket, uploadStream);

          if (error instanceof AppError) {
            reject(error);
            return;
          }
          reject(
            new AppError(
              'Failed to store uploaded file',
              HTTP_STATUS.INTERNAL_SERVER_ERROR,
              'STORAGE_UPLOAD_FAILED'
            )
          );
        };

        const onLimitExceeded = () => {
          void fail(
            new AppError(
              `Uploaded file exceeds the maximum allowed size of ${maxBytes} bytes`,
              HTTP_STATUS.BAD_REQUEST,
              'FILE_TOO_LARGE'
            )
          );
        };

        const onSourceError = (err) => {
          void fail(err);
        };

        const startGridFsPipe = (initialBuffer) => {
          try {
            uploadStream = bucket.openUploadStream(safeFilename, {
              metadata: {
                ...metadata,
                originalName: safeFilename,
                mimeType,
                uploadedAt: new Date().toISOString(),
              },
            });
          } catch (err) {
            void fail(err);
            return;
          }

          uploadStream.on('error', (err) => {
            void fail(err);
          });

          uploadStream.on('finish', () => {
            if (settled) {
              return;
            }
            settled = true;
            cleanupStreams();
            resolve({
              gridFsId: uploadStream.id,
              fileHash: hasher.digest('hex'),
              size: bytesRead,
              filename: safeFilename,
              mimeType,
            });
          });

          const processChunk = (chunk) => {
            bytesRead += chunk.length;
            if (bytesRead > maxBytes) {
              throw new AppError(
                `Uploaded file exceeds the maximum allowed size of ${maxBytes} bytes`,
                HTTP_STATUS.BAD_REQUEST,
                'FILE_TOO_LARGE'
              );
            }
            hasher.update(chunk);
          };

          try {
            processChunk(initialBuffer);
          } catch (err) {
            void fail(err);
            return;
          }

          if (sourceEnded) {
            uploadStream.end(initialBuffer);
            return;
          }

          meterTransform = new Transform({
            transform(chunk, _encoding, callback) {
              try {
                processChunk(chunk);
                callback(null, chunk);
              } catch (err) {
                callback(err);
              }
            },
          });

          meterTransform.on('error', (err) => {
            void fail(err);
          });

          const writeInitialAndPipe = () => {
            if (settled) {
              return;
            }
            if (sourceEnded) {
              stream.removeListener('end', onInitialEnd);
              uploadStream.end();
              return;
            }
            stream.removeListener('end', onInitialEnd);
            meterTransform.pipe(uploadStream);
            stream.pipe(meterTransform);
            stream.resume();
          };

          const canContinue = uploadStream.write(initialBuffer);
          if (canContinue) {
            writeInitialAndPipe();
          } else {
            uploadStream.once('drain', writeInitialAndPipe);
          }
        };

        const validateAndStart = () => {
          if (headerChecked || settled) {
            return;
          }
          headerChecked = true;
          stream.removeListener('data', onInitialData);

          const initialBuffer = Buffer.concat(headerChunks);
          headerChunks = [];

          if (initialBuffer.length === 0) {
            void fail(
              new AppError('Uploaded file cannot be empty', HTTP_STATUS.BAD_REQUEST, 'EMPTY_FILE')
            );
            return;
          }

          if (typeof inspectHeader === 'function') {
            try {
              inspectHeader(initialBuffer);
            } catch (err) {
              void fail(err);
              return;
            }
          }

          startGridFsPipe(initialBuffer);
        };

        const onInitialData = (chunk) => {
          if (settled || headerChecked) {
            return;
          }
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          headerChunks.push(buf);
          headerLength += buf.length;

          if (headerLength > maxBytes) {
            onLimitExceeded();
            return;
          }

          if (headerLength >= HEADER_INSPECT_BYTES) {
            stream.pause();
            validateAndStart();
          }
        };

        const onInitialEnd = () => {
          sourceEnded = true;
          if (!headerChecked && !settled) {
            validateAndStart();
          }
        };

        stream.on('data', onInitialData);
        stream.on('end', onInitialEnd);
        stream.on('error', onSourceError);
        stream.on('limit', onLimitExceeded);
      });
    },

    /**
     * Fetch stored file metadata from GridFS without reading binary chunks.
     */
    async getFileMetadata(gridFsId) {
      const objectId = toObjectId(gridFsId);
      const bucket = getBucket();
      const files = await bucket.find({ _id: objectId }).limit(1).toArray();
      if (!files || files.length === 0) {
        throw new AppError(
          'Resource file not found',
          HTTP_STATUS.NOT_FOUND,
          'RESOURCE_FILE_NOT_FOUND'
        );
      }
      return files[0];
    },

    /**
     * Open a GridFS download stream after verifying the underlying file exists.
     */
    async openDownloadStream(gridFsId) {
      const objectId = toObjectId(gridFsId);
      const bucket = getBucket();
      const files = await bucket.find({ _id: objectId }).limit(1).toArray();
      if (!files || files.length === 0) {
        throw new AppError(
          'Resource file not found',
          HTTP_STATUS.NOT_FOUND,
          'RESOURCE_FILE_NOT_FOUND'
        );
      }
      return {
        stream: bucket.openDownloadStream(objectId),
        fileDoc: files[0],
      };
    },

    /**
     * Delete a file and its chunks from GridFS. Ignores already-deleted files.
     */
    async deleteFile(gridFsId) {
      if (!gridFsId) {
        return { deleted: false };
      }
      const objectId = toObjectId(gridFsId);
      const bucket = getBucket();
      try {
        await bucket.delete(objectId);
        return { deleted: true };
      } catch (err) {
        if (isFileNotFoundError(err)) {
          return { deleted: false };
        }
        throw new AppError(
          'Failed to delete file from storage',
          HTTP_STATUS.INTERNAL_SERVER_ERROR,
          'STORAGE_DELETE_FAILED'
        );
      }
    },
  };
}

export const storageAdapter = createStorageAdapter();
