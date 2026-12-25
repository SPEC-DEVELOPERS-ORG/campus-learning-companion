import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { corsOptions } from './config/cors.js';
import { requestIdMiddleware } from './shared/middleware/requestId.middleware.js';
import { errorHandler } from './shared/errors/errorHandler.js';
import academicRoutes from './modules/academic/academic.routes.js';
import requestRoutes from './modules/request/request.routes.js';
import buildlabRoutes from './modules/buildlab/buildlab.routes.js';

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

// Module 5 (Request Center) routes
app.use('/api/v1/requests', requestRoutes);

// Module 7 (BuildLab) routes — mounted before `/api/v1` so academic
// router-level middleware does not intercept `/api/v1/buildlab`.
app.use('/api/v1/buildlab', buildlabRoutes);

// Module 2 (Academic Structure) routes
app.use('/api/v1', academicRoutes);

app.use(errorHandler);

export default app;
