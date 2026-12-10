/** Errors the API turns into HTTP responses. The message is shown to the user as written. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const invalid = (message: string, field?: string) => new ApiError(400, 'invalid', message, field);

export const unauthenticated = (message = 'Sign in to continue.', code = 'unauthenticated') =>
  new ApiError(401, code, message);

export const forbidden = (message = 'Your user level does not allow this action.', code = 'forbidden') =>
  new ApiError(403, code, message);

export const notFound = (what = 'Record') => new ApiError(404, 'not_found', `${what} not found.`);

export const stale = () =>
  new ApiError(
    409,
    'stale',
    'Someone else changed this record while you were working on it. Reload it and apply your change again.',
  );

export const duplicate = (message: string, field?: string) => new ApiError(409, 'duplicate', message, field);

export const tooMany = (message: string) => new ApiError(429, 'too_many', message);
