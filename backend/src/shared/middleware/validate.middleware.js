import { AppError } from '../errors/AppError.js';
import { HTTP_STATUS } from '../constants/statusCodes.js';

/**
 * Zod request validation middleware.
 *
 * Validates req.body, req.query, and req.params against a Zod schema.
 * On validation error, throws AppError with 400 status and detailed error messages.
 *
 * @param {import('zod').ZodSchema} schema - Zod schema to validate against
 * @returns {Function} Express middleware
 */
export function validate(schema) {
  return (req, _res, next) => {
    try {
      const parsed = schema.parse({
        body: req.body,
        query: req.query,
        params: req.params,
      });

      // Replace req properties with validated/transformed data
      req.body = parsed.body || req.body;
      req.query = parsed.query || req.query;
      req.params = parsed.params || req.params;

      next();
    } catch (err) {
      if (err.name === 'ZodError') {
        // Format Zod validation errors into a readable message
        const errorMessages = err.errors.map((e) => `${e.path.join('.')}: ${e.message}`);
        throw new AppError(
          errorMessages.join(', '),
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }
      throw err;
    }
  };
}
