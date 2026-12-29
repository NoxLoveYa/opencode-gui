import { describe, expect, test } from 'bun:test';

import { mascotI18n } from './mascot.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he', 'it', 'gl'] as const;

describe('mascot translations', () => {
  test('provides every key in every supported locale, with the spoken lines translated', () => {
    const english: Record<string, string> = mascotI18n.en;
    const keys = Object.keys(english);
    for (const locale of locales) {
      const translated: Record<string, string> = mascotI18n[locale];
      expect(Object.keys(translated)).toEqual(keys);
      for (const key of keys) {
        expect(translated[key]).toBeTruthy();
        if (locale !== 'en' && key.startsWith('mascot.line.')) expect(translated[key]).not.toBe(english[key]);
      }
    }
  });
});
