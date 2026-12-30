import { describe, expect, test } from 'bun:test';

import { resolveMascot } from './resolveMascot';

describe('which character a model gets', () => {
    test('goes by the model first, whichever provider serves it', () => {
        const cases = [
            ['claude-agent', 'opus', 'claude'],
            ['anthropic', 'claude-sonnet-4-5', 'claude'],
            ['openrouter', 'anthropic/claude-haiku', 'claude'],
            ['openrouter', 'openai/gpt-5.2', 'astra'],
            ['github-copilot', 'o4-mini', 'astra'],
            ['openai', 'gpt-5.3-codex', 'astra'],
            ['openrouter', 'deepseek/deepseek-chat', 'whale'],
        ] as const;
        for (const [provider, model, mascot] of cases) expect([model, resolveMascot(provider, model, 'none')]).toEqual([model, mascot]);
    });

    test('falls back to the provider, then to the chosen default', () => {
        expect(resolveMascot('deepseek', 'v4', 'claude')).toBe('whale');
        expect(resolveMascot('openai', 'some-new-model', 'claude')).toBe('astra');
        expect(resolveMascot('google', 'gemini-3-pro', 'astra')).toBe('astra');
        expect(resolveMascot('ollama', 'llama3.2:8b', 'none')).toBeNull();
    });
});
