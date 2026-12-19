import { buildEventPrompt, type EventData, parseEventResponse } from '../bot/event-prompt.js';
import { logger } from '../lib/logger.js';
import { type ChatOptions, containsWebAddress, requestChat } from './openrouter-chat.js';

export interface EventExtractionClient {
  extract(input: { body: string; nowInTz: string; timezone: string }): Promise<EventData | null>;
}

export function makeEventExtractionClient(opts: ChatOptions): EventExtractionClient {
  return {
    async extract(input) {
      const content = await requestChat(opts, 'event', buildEventPrompt(input));
      if (!content) return null;
      try {
        const event = parseEventResponse(JSON.parse(content));
        if (
          event &&
          [event.summary, event.location, event.description].some((s) => s && containsWebAddress(s))
        ) {
          return null;
        }
        return event;
      } catch {
        logger.warn('Invalid event JSON from OpenRouter');
        return null;
      }
    },
  };
}
