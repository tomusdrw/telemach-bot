import { buildSubjectPrompt } from '../bot/subject-prompt.js';
import { type ChatOptions, requestChat } from './openrouter-chat.js';

export interface SubjectClient {
  generateSubject(body: string): Promise<string | null>;
}

export function makeSubjectClient(opts: ChatOptions): SubjectClient {
  return {
    generateSubject: (body) => requestChat(opts, 'subject', buildSubjectPrompt(body)),
  };
}
