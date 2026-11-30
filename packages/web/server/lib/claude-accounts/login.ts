import { createHash } from 'node:crypto';
import { z } from 'zod';

export const objectSchema = z.record(z.string(), z.unknown());

export const claudeAiOauthSchema = z.object({ accessToken: z.string().min(1) }).passthrough();

export type JsonRecord = z.infer<typeof objectSchema>;
export type ClaudeAiOauth = z.infer<typeof claudeAiOauthSchema>;

const refreshTokenSchema = z.string().min(1);

export const fingerprintOf = (claudeAiOauth: ClaudeAiOauth | null | undefined): string => {
  const secret = refreshTokenSchema.safeParse(claudeAiOauth?.refreshToken).data ?? claudeAiOauth?.accessToken ?? '';
  return createHash('sha256').update(secret).digest('hex').slice(0, 32);
};
