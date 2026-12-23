import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { BackendErrorBody } from '../../types';
import type { HttpOptions, HttpResponse } from '@capacitor/core';

/** A file part of a multipart request. */
export interface MultipartFile {
  fieldName: string;
  fileName: string;
  contentType: string;
  /** File bytes as Base64 (no data URL prefix). */
  base64: string;
}

export interface BackendRequest {
  method: 'GET' | 'HEAD' | 'POST' | 'DELETE';
  /** Path starting with `/`, appended to the base URL. */
  path: string;
  headers?: Record<string, string>;
  /** JSON body. */
  json?: unknown;
  /** Multipart body: text fields and files. */
  multipart?: { fields: Record<string, string>; files: MultipartFile[] };
  /** `blob` returns the body as Base64. */
  responseType?: 'json' | 'blob';
  timeoutMs?: number;
}

export interface BackendResponse<T> {
  status: number;
  data: T;
}

/** An HTTP error of the backend; `status` is 0 for network errors and timeouts. */
export class BackendApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: BackendErrorBody | null,
  ) {
    super(BackendApiError.describe(status, body));
    this.name = 'BackendApiError';
  }

  /** Machine-readable code: `error` of the mobile login, or `error_type` of a token error. */
  get code(): string | null {
    return this.body?.error ?? this.body?.error_type ?? null;
  }

  /** Human-readable `detail` text, when the server sent one. */
  get detail(): string | null {
    const detail = this.body?.detail;
    return typeof detail === 'string' ? detail : null;
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }

  private static describe(status: number, body: BackendErrorBody | null): string {
    if (status === 0) {
      return 'Bookstery backend is unreachable';
    }
    const text =
      (typeof body?.detail === 'string' ? body.detail : null) ??
      body?.message ??
      body?.error ??
      'Request failed';
    return `Bookstery backend error ${status}: ${text}`;
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;

function toErrorBody(data: unknown): BackendErrorBody | null {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data;
  }
  if (typeof data === 'string' && data.trim().startsWith('{')) {
    try {
      return JSON.parse(data) as BackendErrorBody;
    } catch {
      return null;
    }
  }
  return null;
}

function base64ToBlob(base64: string, contentType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: contentType });
}

/**
 * Sends requests to the Bookstery backend through CapacitorHttp (native HTTP,
 * no WebView CORS). Knows nothing about tokens: callers add the headers.
 */
export class BackendHttpClient {
  private static instance: BackendHttpClient | null = null;
  private baseUrl = '';

  static getInstance(): BackendHttpClient {
    if (!BackendHttpClient.instance) {
      BackendHttpClient.instance = new BackendHttpClient();
    }
    return BackendHttpClient.instance;
  }

  configure(baseUrl: string): void {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, '');
  }

  isConfigured(): boolean {
    return this.baseUrl.length > 0;
  }

  async request<T>(req: BackendRequest): Promise<BackendResponse<T>> {
    if (!this.isConfigured()) {
      throw new BackendApiError(0, { detail: 'Bookstery backend URL is not configured' });
    }

    const timeout = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const headers: Record<string, string> = { Accept: 'application/json', ...req.headers };
    const options: HttpOptions = {
      url: `${this.baseUrl}${req.path}`,
      method: req.method,
      headers,
      connectTimeout: timeout,
      readTimeout: timeout,
      responseType: req.responseType === 'blob' ? 'blob' : 'json',
    };

    if (req.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.data = req.json;
    } else if (req.multipart) {
      this.applyMultipart(options, headers, req.multipart);
    }

    let response: HttpResponse;
    try {
      response = await CapacitorHttp.request(options);
    } catch {
      throw new BackendApiError(0, null);
    }

    if (response.status < 200 || response.status >= 300) {
      throw new BackendApiError(response.status, toErrorBody(response.data));
    }
    return { status: response.status, data: response.data as T };
  }

  private applyMultipart(
    options: HttpOptions,
    headers: Record<string, string>,
    multipart: NonNullable<BackendRequest['multipart']>,
  ): void {
    if (Capacitor.isNativePlatform()) {
      // The native layer builds the multipart body from this entry list.
      headers['Content-Type'] = 'multipart/form-data';
      options.dataType = 'formData';
      options.data = [
        ...Object.entries(multipart.fields).map(([key, value]) => ({
          type: 'string',
          key,
          value,
        })),
        ...multipart.files.map((file) => ({
          type: 'base64File',
          key: file.fieldName,
          value: file.base64,
          fileName: file.fileName,
          contentType: file.contentType,
        })),
      ];
      return;
    }

    const form = new FormData();
    for (const [key, value] of Object.entries(multipart.fields)) {
      form.append(key, value);
    }
    for (const file of multipart.files) {
      form.append(file.fieldName, base64ToBlob(file.base64, file.contentType), file.fileName);
    }
    options.data = form;
  }
}
