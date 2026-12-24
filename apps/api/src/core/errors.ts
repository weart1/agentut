/** Errors people see: a code, a clear sentence and a request number. Internal details stay in the log. */
export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string, public readonly details?: Record<string, unknown>) { super(message); }
}
export const bad = (code: string, message: string, details?: Record<string, unknown>) => new ApiError(400, code, message, details);
export const unauthorized = (message = 'Sign in to continue') => new ApiError(401, 'unauthorized', message);
export const reauth = () => new ApiError(403, 'reauth_required', 'Confirm it’s you to continue');
export const forbidden = (message = 'You don’t have access to this') => new ApiError(403, 'forbidden', message);
export const notFound = (what = 'This page or item') => new ApiError(404, 'not_found', `${what} was not found`);
export const conflict = (code: string, message: string, details?: Record<string, unknown>) => new ApiError(409, code, message, details);
export const tooMany = (message = 'Too many attempts. Try again later', retryAfter?: number) => new ApiError(429, 'too_many_requests', message, retryAfter ? { retry_after: retryAfter } : undefined);
