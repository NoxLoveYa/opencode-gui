import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { BusyDots } from '@/components/ui/busy-dots';
import { useAgentStatusLabel } from '@/hooks/useAgentStatusLabel';
import { useAssistantStatus } from '@/hooks/useAssistantStatus';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

// Inline mirror of the composer pill while the session works: it stays mounted
// for the whole working period (thinking AND streaming) so there is an
// animated signal directly under the last history text. The label follows the
// same `useAssistantStatus` source as the pill and capitalizes the same way
// its no-model fallback does; before the first part lands there is no status
// yet, so it falls back to the translated Thinking string. The pill owns the
// live announcement — this row is deliberately not a live region, so screen
// readers do not hear every status change twice.
// Non-interactive on purpose (no hover tokens). BusyDots is opacity-only and
// reduced-motion safe.
export const PendingThinkingIndicator: React.FC = () => {
    const { t } = useI18n();
    const statusText = useAgentStatusLabel(useAssistantStatus().working.status);
    const rawText = statusText ?? t('chat.reasoningTrace.thinking');
    const label = rawText.charAt(0).toUpperCase() + rawText.slice(1);
    return (
        <div className="chat-message-column">
            <div className="flex items-center gap-1.5 px-1 py-1.5">
                <span style={{ color: 'var(--tools-icon)' }} className="flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center">
                    <Icon name="brain-ai-3" className="h-3.5 w-3.5" />
                </span>
                <span
                    className={cn('typography-meta font-medium !text-[length:var(--text-meta)] !leading-5 sm:!leading-6 tracking-normal flex items-center gap-1')}
                    style={{ color: 'var(--tools-title)' }}
                >
                    <span>{label}</span>
                    <BusyDots />
                </span>
            </div>
        </div>
    );
};

PendingThinkingIndicator.displayName = 'PendingThinkingIndicator';
