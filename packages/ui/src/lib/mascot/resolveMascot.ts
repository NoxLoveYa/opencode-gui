import type { MascotId } from '@openchamber/mascots';
import type { DefaultMascot } from './types';

const MODEL_FAMILIES: ReadonlyArray<readonly [MascotId, RegExp]> = [
    ['claude', /claude|(?:^|[/:.])(?:opus|sonnet|haiku|fable)(?![a-z])/],
    ['whale', /deepseek/],
    ['astra', /(?:^|[/:._-])(?:chat)?gpt(?![a-z])|codex|(?:^|[/:.])o[1-9](?![a-z0-9])/],
];

const PROVIDER_FAMILIES: ReadonlyArray<readonly [MascotId, RegExp]> = [
    ['claude', /anthropic|claude/],
    ['whale', /deepseek/],
    ['astra', /^(?:openai|chatgpt|codex|openai-codex)$/],
];

const familyOf = (families: typeof MODEL_FAMILIES, id: string | null | undefined) => {
    const value = id?.toLowerCase() ?? '';
    return families.find(([, pattern]) => pattern.test(value))?.[0];
};

export const resolveMascot = (
    providerID: string | null | undefined,
    modelID: string | null | undefined,
    defaultMascot: DefaultMascot,
): MascotId | null => familyOf(MODEL_FAMILIES, modelID)
    ?? familyOf(PROVIDER_FAMILIES, providerID)
    ?? (defaultMascot === 'none' ? null : defaultMascot);
