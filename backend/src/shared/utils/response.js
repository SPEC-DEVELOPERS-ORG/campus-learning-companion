/**
 * Send a standardized v2.1 JSON success response.
 *
 * @param {import('express').Response} res
 * @param {unknown} data
 * @param {number} [statusCode=200]
 * @param {{ page: number, limit: number, total: number, totalPages: number } | null} [meta=null]
 */
export function sendSuccess(res, data, statusCode = 200, meta = null) {
  const payload = {
    success: true,
    data,
  };

  if (meta) {
    payload.meta = meta;
  }

  return res.status(statusCode).json(payload);
}

/**
 * Build v2.1 page-based pagination metadata.
 *
 * @param {number} page
 * @param {number} limit
 * @param {number} total
 */
export function buildPaginationMeta(page, limit, total) {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}
