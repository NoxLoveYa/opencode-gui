import { z } from 'zod';
import type { SanitizedSettings, SettingsDocument } from './settings-helpers.js';

const chatLayoutSchema = z.object({
  chatWidth: z.enum(['default', 'wider', 'full']).optional().catch(undefined),
  wideChatLayoutEnabled: z.boolean().optional().catch(undefined),
  chatPresence: z.enum(['classic', 'companion', 'stage']).optional().catch(undefined),
  defaultMascot: z.enum(['claude', 'astra', 'whale', 'none']).optional().catch(undefined),
});

export const sanitizeChatLayoutSettings = (candidate: SettingsDocument, result: SanitizedSettings) => {
  const layout = chatLayoutSchema.parse(candidate);
  if (layout.chatWidth !== undefined) result.chatWidth = layout.chatWidth;
  if (layout.wideChatLayoutEnabled !== undefined) result.wideChatLayoutEnabled = layout.wideChatLayoutEnabled;
  if (layout.chatPresence !== undefined) result.chatPresence = layout.chatPresence;
  if (layout.defaultMascot !== undefined) result.defaultMascot = layout.defaultMascot;
};
