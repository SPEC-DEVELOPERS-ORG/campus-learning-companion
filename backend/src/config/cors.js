import { env } from './env.js';
import { AppError } from '../shared/errors/AppError.js';
import { HTTP_STATUS } from '../shared/constants/statusCodes.js';

const allowedOrigins = [env.clientUrl, env.dashboardUrl].filter(Boolean);

export const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(
      new AppError(
        'Request origin is not allowed',
        HTTP_STATUS.FORBIDDEN,
        'CORS_ORIGIN_NOT_ALLOWED'
      )
    );
  },
  credentials: true,
};
