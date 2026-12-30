import { VOICE_PROVIDER_LABEL_KEYS } from '@/lib/voice/providerLabel';
import React from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from '@/components/icon/Icon';
import { useMessageTTS } from '@/hooks/useMessageTTS';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useConfigStore } from '@/stores/useConfigStore';

export const ReadAloudButton: React.FC<{ text: string; readingKey?: string }> = ({ text, readingKey }) => {
    const { t } = useI18n();
    const { isPlaying, play, stop } = useMessageTTS(readingKey);
    const voiceProvider = useConfigStore((state) => state.voiceProvider);
    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        event.preventDefault();
        if (isPlaying) stop();
        else if (text.trim()) void play(text);
    };
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn('h-6 w-6', isPlaying && 'text-[var(--primary-text)]')}
                    aria-label={isPlaying ? t('chat.messageBody.tts.stopSpeaking') : t('chat.messageBody.tts.readAloud')}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={handleClick}
                >
                    <Icon name="volume-up" className={cn('h-3 w-3', isPlaying && 'text-[var(--primary-text)]')} />
                </Button>
            </TooltipTrigger>
            <TooltipContent sideOffset={6}>
                {isPlaying
                    ? t('chat.messageBody.tts.stopSpeaking')
                    : t('chat.messageBody.tts.readAloudWithProvider', { provider: t(VOICE_PROVIDER_LABEL_KEYS[voiceProvider]) })}
            </TooltipContent>
        </Tooltip>
    );
};
