import { BackendAuthService } from './BackendAuthService';
import { BackendApiError, BackendHttpClient } from './BackendHttpClient';
import type { ChatBookUpload } from './chatBookSource';
import type {
  BackendAccessResponse,
  ChatBookOutputFormat,
  ChatBookParserMode,
  ChatBookResponse,
} from '../../types';

const CHECK_TIMEOUT_MS = 8_000;
const TRANSFER_TIMEOUT_MS = 120_000;

/** Chat-book endpoints of the Bookstery backend. */
export class ChatBookApiService {
  private static instance: ChatBookApiService | null = null;

  constructor(
    private readonly http: BackendHttpClient = BackendHttpClient.getInstance(),
    private readonly auth: BackendAuthService = BackendAuthService.getInstance(),
  ) {}

  static getInstance(): ChatBookApiService {
    if (!ChatBookApiService.instance) {
      ChatBookApiService.instance = new ChatBookApiService();
    }
    return ChatBookApiService.instance;
  }

  /** True when the backend and its database answer. */
  async isAvailable(): Promise<boolean> {
    try {
      const { data } = await this.http.request<BackendAccessResponse>({
        method: 'GET',
        path: '/api/v2/check-access',
        timeoutMs: CHECK_TIMEOUT_MS,
      });
      return data.status === 'ok';
    } catch {
      return false;
    }
  }

  async create(upload: ChatBookUpload, parserMode: ChatBookParserMode): Promise<ChatBookResponse> {
    const { data } = await this.auth.request<ChatBookResponse>(
      {
        method: 'POST',
        path: '/api/v2/chat-book',
        multipart: {
          fields: { parser_mode: parserMode },
          files: [{ fieldName: 'file', ...upload }],
        },
        timeoutMs: TRANSFER_TIMEOUT_MS,
      },
      { interactive: true },
    );
    return data;
  }

  /** Stage of the conversion; once the dialogues are ready it starts the export to `format`. */
  async getStatus(serverId: string, format: ChatBookOutputFormat): Promise<ChatBookResponse> {
    const { data } = await this.auth.request<ChatBookResponse>({
      method: 'GET',
      path: `/api/v2/chat-book/${encodeURIComponent(serverId)}?format=${format}`,
    });
    return data;
  }

  async retry(
    serverId: string,
    parserMode: ChatBookParserMode,
    format: ChatBookOutputFormat,
  ): Promise<ChatBookResponse> {
    const { data } = await this.auth.request<ChatBookResponse>(
      {
        method: 'POST',
        path: `/api/v2/chat-book/${encodeURIComponent(serverId)}/retry?format=${format}`,
        json: { parser_mode: parserMode },
      },
      { interactive: true },
    );
    return data;
  }

  /** Downloads the converted file and returns it as Base64. */
  async download(downloadUrl: string): Promise<string> {
    if (!downloadUrl.startsWith('/')) {
      // The access token must never leave for another host.
      throw new Error('Unexpected download URL');
    }
    const { data } = await this.auth.request<string>({
      method: 'GET',
      path: downloadUrl,
      headers: { Accept: '*/*' },
      responseType: 'blob',
      timeoutMs: TRANSFER_TIMEOUT_MS,
    });
    const base64 = data.slice(data.indexOf(',') + 1).replace(/\s/g, '');
    if (!base64) {
      throw new Error('Downloaded file is empty');
    }
    return base64;
  }

  /** Removes the book from the server; a book that is already gone counts as removed. */
  async remove(serverId: string): Promise<void> {
    try {
      await this.auth.request({
        method: 'DELETE',
        path: `/api/v1/book/delete/${encodeURIComponent(serverId)}`,
      });
    } catch (err: unknown) {
      if (!(err instanceof BackendApiError && err.status === 404)) {
        throw err;
      }
    }
  }
}
