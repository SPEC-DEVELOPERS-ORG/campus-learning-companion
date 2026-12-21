import { AppError } from '../errors/AppError.js';
import { HTTP_STATUS } from '../constants/statusCodes.js';

/**
 * Zod request validation middleware.
 *
 * Validates req.body, req.query, and req.params against a Zod schema.
 * Accepts a Zod schema shaped as { body?, query?, params? } and validates
 * each present segment, attaching parsed values to req.validated.
 *
 * On validation error, returns AppError with 400 status and first error detail.
 *
 * @param {import('zod').ZodTypeAny} schema - Zod schema to validate against
 * @returns {Function} Express middleware
 */
export function validate(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse({
      body: req.body,
      query: req.query,
      params: req.params,
    });

    if (!result.success) {
      const firstIssue = result.error.issues[0];
      const fieldPath = firstIssue?.path?.join('.') || 'request';
      const detail = firstIssue?.message || 'Invalid request input';
      return next(
        new AppError(
          `Validation failed at ${fieldPath}: ${detail}`,
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        )
      );
    }

    req.validated = result.data;
    return next();
  };
}
