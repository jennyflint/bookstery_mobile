import { generateText } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LlmProviderFactory } from '../../../app/services/ai/LlmProviderFactory';
import type { LlmSettingsRecord } from '../../../app/types';

interface SentRequest {
  url: string;
  body: Record<string, unknown>;
}

describe('LlmProviderFactory', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The request the SDK really sends for these settings. The answer is an error
  // on purpose: only the request matters here.
  async function sentRequest(baseUrl: string, modelId: string): Promise<SentRequest> {
    const settings: LlmSettingsRecord = {
      id: 1,
      provider: 'custom',
      api_key: 'test-key',
      base_url: baseUrl,
      model_id: modelId,
      temperature: 0.5,
      max_tokens: 1000,
      is_enabled: 1,
      updated_at: 0,
    };
    const model = await LlmProviderFactory.createLanguageModel(settings);
    await expect(generateText({ model, prompt: 'Ping', maxRetries: 0 })).rejects.toThrow();

    const [url, init] = fetchMock.mock.lastCall ?? [];
    return { url: String(url), body: JSON.parse(String(init?.body)) };
  }

  it.each(['deepseek-flash', 'deepseek-chat', 'deepseek-reasoner'])(
    'sends %s to DeepSeek as deepseek-flash with thinking turned off',
    async (modelId) => {
      const { url, body } = await sentRequest('https://api.deepseek.com/v1', modelId);

      expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
      expect(body.model).toBe('deepseek-flash');
      expect(body.reasoning_effort).toBe('none');
    },
  );

  it('does not change requests to other custom endpoints', async () => {
    const { url, body } = await sentRequest(
      'https://api.groq.com/openai/v1',
      'llama-3.3-70b-versatile',
    );

    expect(url).toBe('https://api.groq.com/openai/v1/responses');
    expect(body.model).toBe('llama-3.3-70b-versatile');
    expect(body).not.toHaveProperty('reasoning_effort');
    expect(body).not.toHaveProperty('reasoning');
  });
});
