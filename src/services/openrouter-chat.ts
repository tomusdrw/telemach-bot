import { z } from 'zod';
import { requestFailureReason } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export interface ChatOptions {
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
}

const response = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});

const endpoint = new URL('https://openrouter.ai/api/v1/chat/completions');
const tokenLimits = { subject: 60, expansion: 500, event: 400 };

// Links have already been separated from notes. A new one is unsupported.
export function containsWebAddress(text: string): boolean {
  return /https?:\/\/|\bwww\./i.test(text);
}

/** Optional enrichment only. Never log the prompt or raw model output. */
export async function requestChat(opts: ChatOptions, feature: keyof typeof tokenLimits, prompt: string) {
  try {
    const res = await (opts.fetchImpl ?? fetch)(endpoint.href, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: opts.model,
        messages: [{ role: 'user', content: prompt }],
        response_format: feature === 'event' ? { type: 'json_object' } : undefined,
        max_tokens: tokenLimits[feature],
        temperature: 0,
      }),
    });
    if (!res.ok) {
      logger.warn({ feature, status: res.status }, 'OpenRouter chat request failed');
      await res.body?.cancel();
      return null;
    }
    const parsed = response.safeParse(await res.json());
    if (!parsed.success) {
      logger.warn({ feature }, 'Unexpected OpenRouter chat response');
      return null;
    }
    const content = parsed.data.choices[0]!.message.content;
    // Event fields need to be checked after JSON decoding.
    if (feature !== 'event' && containsWebAddress(content)) return null;
    return content;
  } catch (error) {
    logger.warn(
      { feature, hostname: endpoint.hostname, reason: requestFailureReason(error) },
      'OpenRouter chat unavailable',
    );
    return null;
  }
}
