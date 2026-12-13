export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'ApiFailure';
  }
}

export type Query = Record<string, string | number | undefined | null>;

export type CallOptions = {
  query?: Query;
  body?: unknown;
  /** Polling that must not count as user activity. */
  background?: boolean;
};

export type ApiClient = {
  get<T>(path: string, query?: Query, options?: CallOptions): Promise<T>;
  post<T>(path: string, body?: unknown, options?: CallOptions): Promise<T>;
  put<T>(path: string, body?: unknown, options?: CallOptions): Promise<T>;
  del<T>(path: string, options?: CallOptions): Promise<T>;
  /** Fetches a generated file (CSV export). */
  file(path: string, query?: Query): Promise<{ content: string; filename: string; contentType: string }>;
};

export type GeneratedFile = { content: string; filename: string; contentType: string };

/** What became of a file offered to the user: saved, refused by the user, or not possible on this page. */
export type SaveOutcome = 'saved' | 'declined' | 'unavailable';
