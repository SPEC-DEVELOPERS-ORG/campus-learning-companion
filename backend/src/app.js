import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { corsOptions } from './config/cors.js';
import { requestIdMiddleware } from './shared/middleware/requestId.middleware.js';
import { errorHandler } from './shared/errors/errorHandler.js';
import { HTTP_STATUS } from './shared/constants/statusCodes.js';
import { AppError } from './shared/errors/AppError.js';
import libraryRouter, { createLibraryRouter } from './modules/library/library.routes.js';
import { createLibraryService, libraryService } from './modules/library/library.service.js';
import moderationRouter, {
  createModerationRouter,
} from './modules/moderation/moderation.routes.js';
import {
  createModerationService,
  moderationService,
} from './modules/moderation/moderation.service.js';

const wiredModerationByLibrary = new WeakMap();

function wireLibraryModerationPair(libService, modService) {
  if (
    !libService ||
    typeof libService.registerHooks !== 'function' ||
    !modService ||
    typeof modService.createReport !== 'function'
  ) {
    return;
  }

  const existingMod = wiredModerationByLibrary.get(libService);
  if (existingMod && existingMod !== modService) {
    throw new Error(
      'LibraryService instance is already wired to a different ModerationService; use separate instances per app'
    );
  }

  if (!existingMod) {
    libService.registerHooks({
      reportResource: (payload) => modService.createReport(payload),
    });
    wiredModerationByLibrary.set(libService, modService);
  }
}

function buildAppContainer({ mountedLibraryRouter, mountedModerationRouter }) {
  const app = express();

  app.use(helmet());
  app.use(cors(corsOptions));
  app.use(express.json());
  app.use(cookieParser());
  app.use(requestIdMiddleware);

  // Health check for scaffolding and runtime verification
  app.get('/health', (req, res) => {
    res.status(200).json({
      success: true,
      data: {
        status: 'ok',
        service: 'campus-learning-companion-backend',
        requestId: req.requestId,
      },
    });
  });

  // Mounted module routers (remaining modules will be mounted here once implemented).
  app.use('/api/v1/library', mountedLibraryRouter);
  app.use('/api/v1/moderation', mountedModerationRouter);

  app.use((req, _res, next) => {
    next(
      new AppError(
        `Route not found: ${req.method} ${req.originalUrl}`,
        HTTP_STATUS.NOT_FOUND,
        'ROUTE_NOT_FOUND'
      )
    );
  });

  app.use(errorHandler);

  return app;
}

/**
 * Construct an isolated Express application with factory-level dependency injection
 * so multiple `createApp()` instances never mutate or interfere with shared singletons.
 */
export function createApp(deps = {}) {
  const hasLibService = Object.prototype.hasOwnProperty.call(deps, 'libraryService');
  const hasModService = Object.prototype.hasOwnProperty.call(deps, 'moderationService');

  if (deps.libraryRouter && deps.moderationRouter && !hasLibService && !hasModService) {
    return buildAppContainer({
      mountedLibraryRouter: deps.libraryRouter,
      mountedModerationRouter: deps.moderationRouter,
    });
  }

  let libService;
  if (hasLibService) {
    libService = deps.libraryService;
  } else if (
    hasModService &&
    deps.moderationService &&
    typeof deps.moderationService.hasExplicitLibraryService === 'function' &&
    deps.moderationService.hasExplicitLibraryService()
  ) {
    libService = deps.moderationService.getLibraryService();
  } else {
    libService = createLibraryService({
      Resource: deps.Resource,
      storageAdapter: deps.storageAdapter,
      hooks: deps.libraryHooks,
    });
  }

  let modService;
  if (hasModService) {
    modService = deps.moderationService;
  } else {
    modService = createModerationService({
      libraryService: libService ?? null,
      Report: deps.Report,
      ActivityLog: deps.ActivityLog,
      hooks: deps.moderationHooks,
    });
  }

  // Bind matching Library dependency onto Moderation if caller omitted it at service construction,
  // while preserving all custom/external hooks (`verifySuggestion`, `verifyProfile`, etc.).
  if (modService && typeof modService.bindLibraryService === 'function') {
    if (!modService.hasExplicitLibraryService() || hasLibService) {
      if (modService.getLibraryService() !== (libService ?? null)) {
        modService.bindLibraryService(libService ?? null);
      }
    }
  }

  if (!deps.preserveReportHook && !deps.libraryHooks?.reportResource) {
    wireLibraryModerationPair(libService, modService);
  }

  const mountedLibraryRouter =
    deps.libraryRouter ||
    createLibraryRouter({
      service: libService,
      storageAdapter: deps.storageAdapter,
      authMiddleware: deps.authMiddleware,
      universityScopeMiddleware: deps.universityScopeMiddleware,
      validate: deps.validate,
      maxFileSizeBytes: deps.maxFileSizeBytes,
    });

  const mountedModerationRouter =
    deps.moderationRouter ||
    createModerationRouter({
      service: modService,
      authMiddleware: deps.authMiddleware,
      requireRole: deps.requireRole,
      universityScopeMiddleware: deps.universityScopeMiddleware,
      validate: deps.validate,
    });

  return buildAppContainer({
    mountedLibraryRouter,
    mountedModerationRouter,
  });
}

function createDefaultApp() {
  wireLibraryModerationPair(libraryService, moderationService);
  return buildAppContainer({
    mountedLibraryRouter: libraryRouter,
    mountedModerationRouter: moderationRouter,
  });
}

const app = createDefaultApp();

export default app;
