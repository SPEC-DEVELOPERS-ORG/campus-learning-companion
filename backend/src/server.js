import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import app from './app.js';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import { logger } from './shared/utils/logger.js';
import { libraryService } from './modules/library/library.service.js';
import { moderationService } from './modules/moderation/moderation.service.js';

const LOCAL_TEST_ENVIRONMENTS = new Set(['development', 'test']);
const defaultLibraryIndexFn = () => libraryService.ensureIndexesReady();
const defaultModerationIndexFn = () => moderationService.ensureIndexesReady();

const indexInitCache = new WeakMap();
const activeStartPromises = new WeakMap();

function resolveRealPath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

async function defaultDisconnectDB(connection) {
  if (typeof connection?.disconnect === 'function') {
    await connection.disconnect();
    return;
  }
  if (typeof connection?.close === 'function') {
    await connection.close();
    return;
  }
  if (mongoose.connection && mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

/**
 * Initialize required MongoDB indexes for mounted modules before listening.
 * Deduplicates concurrent or repeated runs for the same initializer pair while
 * clearing failed runs so transient errors remain retryable.
 */
export async function initializeIndexes({
  ensureLibraryIndexes = defaultLibraryIndexFn,
  ensureModerationIndexes = defaultModerationIndexFn,
} = {}) {
  let perModMap = indexInitCache.get(ensureLibraryIndexes);
  if (!perModMap) {
    perModMap = new WeakMap();
    indexInitCache.set(ensureLibraryIndexes, perModMap);
  }

  const existingPromise = perModMap.get(ensureModerationIndexes);
  if (existingPromise) {
    return existingPromise;
  }

  const initPromise = (async () => {
    await ensureLibraryIndexes();
    await ensureModerationIndexes();
  })();

  perModMap.set(ensureModerationIndexes, initPromise);

  try {
    return await initPromise;
  } catch (err) {
    if (perModMap.get(ensureModerationIndexes) === initPromise) {
      perModMap.delete(ensureModerationIndexes);
    }
    throw err;
  }
}

/**
 * Connect to MongoDB, verify critical module indexes are ready, and start HTTP listening.
 *
 * Database skip policy:
 * - Production, staging, preview, and unknown environments always fail closed if DB is unavailable.
 * - `development` and `test` fail closed by default unless `ALLOW_START_WITHOUT_DB=true`
 *   (or `deps.allowWithoutDb = true`) is explicitly configured.
 *
 * Deduplicates repeated/concurrent starts per `app` instance and ensures DB cleanup on failure
 * or graceful shutdown never masks the primary error.
 */
export async function startServer(deps = {}) {
  const expressApp = deps.app || app;

  const existingStart = activeStartPromises.get(expressApp);
  if (existingStart) {
    return existingStart;
  }

  const connect = deps.connectDB || connectDB;
  const ensureIndexes =
    deps.ensureIndexes ||
    (() =>
      initializeIndexes({
        ensureLibraryIndexes: deps.ensureLibraryIndexes,
        ensureModerationIndexes: deps.ensureModerationIndexes,
      }));
  const port = deps.port ?? env.port;
  const nodeEnv = String(deps.nodeEnv ?? env.nodeEnv)
    .trim()
    .toLowerCase();
  const allowWithoutDb =
    deps.allowWithoutDb !== undefined
      ? Boolean(deps.allowWithoutDb)
      : process.env.ALLOW_START_WITHOUT_DB === 'true';
  const registerSignalHandlers = deps.registerSignalHandlers ?? true;
  const signalTarget = deps.process || process;
  const onExit = deps.onExit || ((code) => process.exit(code));

  const startPromise = (async () => {
    let connection = null;
    let disconnectFn = deps.disconnectDB || (() => defaultDisconnectDB(connection));

    try {
      connection = await connect();

      if (connection) {
        await ensureIndexes();
      } else if (LOCAL_TEST_ENVIRONMENTS.has(nodeEnv) && allowWithoutDb) {
        logger.warn(
          `Database connection skipped with explicit opt-in for local environment (${nodeEnv}); skipping index initialization`
        );
      } else {
        throw new Error(
          `Database connection is required before starting server in "${nodeEnv}" environment`
        );
      }

      const server = await new Promise((resolve, reject) => {
        let settled = false;
        let callbackFired = false;
        let instance;

        const onListenError = (listenErr) => {
          if (!settled) {
            settled = true;
            reject(listenErr);
          }
        };

        instance = expressApp.listen(port, () => {
          callbackFired = true;
          if (!settled) {
            settled = true;
            if (typeof instance?.removeListener === 'function') {
              instance.removeListener('error', onListenError);
            }
            logger.info(`Backend server listening on port ${port} (${nodeEnv})`);
            if (instance !== undefined) {
              resolve(instance);
            }
          }
        });

        if (callbackFired && instance !== undefined) {
          if (typeof instance?.removeListener === 'function') {
            instance.removeListener('error', onListenError);
          }
          resolve(instance);
          return;
        }

        if (typeof instance?.once === 'function') {
          instance.once('error', onListenError);
        }
      });

      let shutdownPromise = null;
      const runShutdown = async (signal) => {
        if (shutdownPromise) {
          return shutdownPromise;
        }
        shutdownPromise = (async () => {
          logger.info('Shutting down backend server...', ...(signal ? [{ signal }] : []));
          let primaryError = null;

          try {
            if (typeof server?.closeIdleConnections === 'function') {
              server.closeIdleConnections();
            }
            if (typeof server?.close === 'function') {
              await new Promise((resolve, reject) => {
                server.close((closeErr) => (closeErr ? reject(closeErr) : resolve()));
              });
            }
          } catch (closeErr) {
            primaryError = closeErr;
            logger.error('Failed to close HTTP server cleanly', {
              message: closeErr?.message || String(closeErr),
            });
          } finally {
            activeStartPromises.delete(expressApp);
          }

          if (connection || deps.disconnectDB) {
            try {
              await disconnectFn();
            } catch (dbErr) {
              if (!primaryError) {
                primaryError = dbErr;
              }
              logger.warn('Failed to disconnect database during shutdown', {
                message: dbErr?.message || String(dbErr),
              });
            }
          }

          onExit(primaryError ? 1 : 0);
          if (primaryError) {
            throw primaryError;
          }
        })();
        return shutdownPromise;
      };

      let cleanupListeners = () => {};

      if (registerSignalHandlers) {
        let onSigint;
        let onSigterm;

        cleanupListeners = () => {
          signalTarget.removeListener('SIGINT', onSigint);
          signalTarget.removeListener('SIGTERM', onSigterm);
        };

        onSigint = () => {
          cleanupListeners();
          void runShutdown('SIGINT').catch(() => {});
        };

        onSigterm = () => {
          cleanupListeners();
          void runShutdown('SIGTERM').catch(() => {});
        };

        signalTarget.once('SIGINT', onSigint);
        signalTarget.once('SIGTERM', onSigterm);
      }

      if (typeof server?.once === 'function') {
        server.once('close', () => {
          cleanupListeners();
          activeStartPromises.delete(expressApp);
        });
      }

      if (server && typeof server === 'object') {
        server.shutdown = runShutdown;
      }

      return server;
    } catch (error) {
      activeStartPromises.delete(expressApp);
      if (connection) {
        try {
          await disconnectFn();
        } catch (cleanupErr) {
          logger.warn('Database cleanup failed after startup error', {
            message: cleanupErr?.message || String(cleanupErr),
          });
        }
      }
      logger.error('Failed to start backend server', { message: error.message });
      throw error;
    }
  })();

  activeStartPromises.set(expressApp, startPromise);
  return startPromise;
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  resolveRealPath(process.argv[1]) === resolveRealPath(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  startServer().catch(() => {
    process.exit(1);
  });
}
