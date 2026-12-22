import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { corsOptions } from './config/cors.js';
import { requestIdMiddleware } from './shared/middleware/requestId.middleware.js';
import { errorHandler } from './shared/errors/errorHandler.js';
import aiRouter from './modules/ai/ai.routes.js';
import academicRoutes from './modules/academic/academic.routes.js';
import requestRoutes from './modules/request/request.routes.js';

const app = express();

app.use(helmet());
app.use(cors(corsOptions));
app.use(express.json());
app.use(cookieParser());
app.use(requestIdMiddleware);

// Health check for scaffolding verification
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

// AI Assistant routes (POST /api/v1/ai/ask, POST /api/v1/ai/ask/stream)
app.use('/api/v1/ai', aiRouter);

// Module 5 (Request Center) routes
app.use('/api/v1/requests', requestRoutes);

// Module 2 (Academic Structure) routes — mounted after /api/v1/ai and
// /api/v1/requests so its router-level auth/scope middleware does not
// intercept those subpath routers.
app.use('/api/v1', academicRoutes);

// Remaining module routes (/api/v1/auth, /library, /moderation, /buildlab)
// will be mounted here once implemented.

app.use(errorHandler);

export default app;
