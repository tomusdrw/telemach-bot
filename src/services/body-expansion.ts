import { buildExpansionPrompt } from '../bot/body-expansion-prompt.js';
import { type ChatOptions, requestChat } from './openrouter-chat.js';

export interface BodyExpansionClient {
  expand(body: string): Promise<string | null>;
}

export function makeBodyExpansionClient(opts: ChatOptions): BodyExpansionClient {
  return {
    expand: (body) => requestChat(opts, 'expansion', buildExpansionPrompt(body)),
  };
}
