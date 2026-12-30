import React from 'react';
import type { MascotId } from '@openchamber/mascots';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import type { SpeechPlayer, SpeechSnapshot } from '@/lib/mascot/speechPlayer';
import type { MascotBeat } from '@/lib/mascot/types';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';

const MOST_DOTS = 8;
const AUDIBLE = { icon: 'volume-up', label: 'mascot.action.muteVoice' } as const;
const MUTED = { icon: 'volume-mute', label: 'mascot.action.unmuteVoice' } as const;

const CaptionButton: React.FC<{
    icon: IconName;
    label: string;
    disabled?: boolean;
    onClick: () => void;
}> = ({ icon, label, disabled, onClick }) => (
    <Tooltip>
        <TooltipTrigger asChild>
            <Button
                type="button"
                variant="ghost"
                size="xs"
                className="size-6 px-0 text-muted-foreground hover:text-foreground"
                aria-label={label}
                disabled={disabled}
                onClick={onClick}
            >
                <Icon name={icon} className="size-4" />
            </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>{label}</TooltipContent>
    </Tooltip>
);

const CaptionDots: React.FC<{ beats: readonly MascotBeat[]; beat: MascotBeat; onPick: (id: string) => void }> = ({ beats, beat, onPick }) => {
    const lines = beats.filter((item) => item.messageId === beat.messageId).slice(-MOST_DOTS);
    if (lines.length < 2) return null;
    return (
        <span className="flex items-center">
            {lines.map((line) => (
                <button
                    key={line.id}
                    type="button"
                    aria-label={line.text}
                    aria-current={line.id === beat.id ? 'true' : undefined}
                    onClick={() => onPick(line.id)}
                    className="group/dot flex h-6 w-3.5 items-center justify-center"
                >
                    <span className={cn(
                        'rounded-full',
                        line.id === beat.id ? 'size-1.5 bg-[var(--primary-text)]' : 'size-1 bg-muted-foreground group-hover/dot:bg-foreground',
                    )} />
                </button>
            ))}
        </span>
    );
};

const CaptionWords: React.FC<{ speech: SpeechSnapshot; beat: MascotBeat }> = ({ speech: { words, word, playing }, beat }) => (
    <p dir="auto" aria-live="polite" aria-atomic="true" className="mascot-caption__text select-text text-pretty text-foreground">
        {words.map((item, at) => (
            <React.Fragment key={item.start}>
                {at > 0 ? ' ' : null}
                <span data-yet={playing && at > word ? '' : undefined}>{beat.text.slice(item.start, item.end)}</span>
            </React.Fragment>
        ))}
    </p>
);

export const MascotCaption: React.FC<{
    mascot: MascotId;
    beat: MascotBeat | null;
    speech: SpeechSnapshot;
    player: SpeechPlayer;
    style?: React.CSSProperties;
    actions?: React.ReactNode;
}> = ({ mascot, beat, speech, player, style, actions }) => {
    const { t } = useI18n();
    const voice = useUIStore((state) => state.mascotVoice);
    const setVoice = useUIStore((state) => state.setMascotVoice);
    const talking = speech.playing && !speech.paused;
    const sound = voice ? AUDIBLE : MUTED;
    const last = speech.index >= speech.beats.length - 1;
    return (
        <section aria-label={t(`mascot.name.${mascot}`)} data-mascot-caption="" className="mascot-caption" style={style}>
            <div className="flex min-h-6 flex-wrap items-center gap-x-1">
                <span className="typography-ui-label font-semibold text-[var(--primary-text)]">{t(`mascot.name.${mascot}`)}</span>
                <div className="mascot-caption__controls ms-auto flex items-center">
                    {beat ? (
                        <>
                            <CaptionDots beats={speech.beats} beat={beat} onPick={player.replay} />
                            <CaptionButton icon="restart" label={t('mascot.action.back')} onClick={player.back} />
                            <CaptionButton
                                icon={talking ? 'pause' : 'play'}
                                label={t(talking ? 'mascot.action.pause' : speech.paused ? 'mascot.action.resume' : 'mascot.action.replay')}
                                onClick={talking ? player.pause : player.resume}
                            />
                            <CaptionButton icon="arrow-right-s" label={t('mascot.action.skip')} disabled={!speech.playing && last} onClick={player.skip} />
                        </>
                    ) : null}
                    <CaptionButton
                        icon={sound.icon}
                        label={t(sound.label)}
                        onClick={() => setVoice(!voice)}
                    />
                </div>
                {actions}
            </div>
            {beat ? <CaptionWords speech={speech} beat={beat} /> : null}
        </section>
    );
};