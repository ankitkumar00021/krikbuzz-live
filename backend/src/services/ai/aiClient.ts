import { env } from '../../config/env';
import { logger } from '../../utils/logger';

export type AiProviderName = 'groq' | 'gemini';

export interface AiCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  responseFormat?: 'text' | 'json';
}

export interface AiCompletionResult {
  text: string;
  provider: AiProviderName;
  model: string;
}

export interface AiClient {
  readonly provider: AiProviderName;
  readonly model: string;
  isConfigured(): boolean;
  complete(request: AiCompletionRequest): Promise<AiCompletionResult>;
}

export class AiProviderError extends Error {
  public readonly retryable: boolean;
  public readonly statusCode?: number;

  constructor(message: string, retryable = false, statusCode?: number) {
    super(message);
    this.name = 'AiProviderError';
    this.retryable = retryable;
    this.statusCode = statusCode;
  }
}

export interface HttpAiClientConfig {
  provider: AiProviderName;
  apiKey?: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
  fetchFn?: typeof fetch;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Provider-independent AI client supporting Groq and Gemini with timeouts and safe retries.
 */
export class HttpAiClient implements AiClient {
  public readonly provider: AiProviderName;
  public readonly model: string;
  private readonly apiKey?: string;
  private readonly defaultTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: HttpAiClientConfig) {
    this.provider = config.provider;
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.defaultTimeoutMs = config.timeoutMs;
    this.maxRetries = config.maxRetries;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  public async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    if (!this.isConfigured() || !this.apiKey) {
      throw new AiProviderError('AI_API_KEY is not configured', false);
    }

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const text =
          this.provider === 'gemini'
            ? await this.callGemini(request, timeoutMs, this.apiKey)
            : await this.callGroq(request, timeoutMs, this.apiKey);

        return {
          text: text.trim(),
          provider: this.provider,
          model: this.model,
        };
      } catch (error) {
        lastError = error;
        const retryable =
          error instanceof AiProviderError ? error.retryable : true;

        if (!retryable || attempt >= this.maxRetries) {
          break;
        }

        logger.warn('Transient AI provider failure; retrying', {
          provider: this.provider,
          attempt: attempt + 1,
          error: error instanceof Error ? error.message : String(error),
        });
        await sleep(150 * (attempt + 1));
      }
    }

    if (lastError instanceof AiProviderError) {
      throw lastError;
    }
    throw new AiProviderError(
      lastError instanceof Error ? lastError.message : 'AI provider request failed',
      false
    );
  }

  private async callGroq(
    request: AiCompletionRequest,
    timeoutMs: number,
    apiKey: string
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const body: Record<string, unknown> = {
        model: this.model,
        messages: [
          { role: 'system', content: request.systemPrompt },
          { role: 'user', content: request.userPrompt },
        ],
        temperature: request.temperature ?? 0.3,
        max_tokens: request.maxTokens ?? 180,
      };

      if (request.responseFormat === 'json') {
        body.response_format = { type: 'json_object' };
      }

      const response = await this.fetchFn('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new AiProviderError(
          `Groq API responded with HTTP ${response.status}`,
          isRetryableStatus(response.status),
          response.status
        );
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content;
      if (!content || typeof content !== 'string') {
        throw new AiProviderError('Groq API returned an empty completion', false);
      }
      return content;
    } catch (error) {
      if (error instanceof AiProviderError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AiProviderError(`Groq API request timed out after ${timeoutMs}ms`, true);
      }
      throw new AiProviderError(
        error instanceof Error ? error.message : 'Groq network error',
        true
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async callGemini(
    request: AiCompletionRequest,
    timeoutMs: number,
    apiKey: string
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const generationConfig: Record<string, unknown> = {
        temperature: request.temperature ?? 0.3,
        maxOutputTokens: request.maxTokens ?? 180,
      };

      if (request.responseFormat === 'json') {
        generationConfig.responseMimeType = 'application/json';
      }

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
      const response = await this.fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: request.systemPrompt }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: request.userPrompt }],
            },
          ],
          generationConfig,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new AiProviderError(
          `Gemini API responded with HTTP ${response.status}`,
          isRetryableStatus(response.status),
          response.status
        );
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const text = data.candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? '')
        .join('')
        .trim();

      if (!text) {
        throw new AiProviderError('Gemini API returned an empty completion', false);
      }
      return text;
    } catch (error) {
      if (error instanceof AiProviderError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AiProviderError(`Gemini API request timed out after ${timeoutMs}ms`, true);
      }
      throw new AiProviderError(
        error instanceof Error ? error.message : 'Gemini network error',
        true
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

export const defaultAiClient: AiClient = new HttpAiClient({
  provider: env.ai.provider,
  apiKey: env.ai.apiKey,
  model: env.ai.model,
  timeoutMs: env.ai.timeoutMs,
  maxRetries: env.ai.maxRetries,
});
