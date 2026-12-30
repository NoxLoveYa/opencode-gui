
import { useCallback, useEffect, useId, useRef } from 'react';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { toast } from '@/components/ui';
import { formatMessage, useI18nStore } from '@/lib/i18n';
import { useServerTTS } from './useServerTTS';
import { useSayTTS } from './useSayTTS';
import { useLocalTTS } from './useLocalTTS';
import { browserVoiceService } from '@/lib/voice/browserVoiceService';
import { startFocusedReading } from '@/lib/voice/readingAudioFocus';
import type { SpokenClip } from '@/lib/voice/spokenClip';
import { ensureLineTerminalPunctuation, sanitizeForTTS } from '@/lib/voice/summarize';
import { requestSmallModel } from '@/lib/smallModelRequest';
import {
    isCurrentReading,
    stopActiveReading,
    stopReadingUnderKey,
    useIsReading,
} from '@/lib/voice/activeReading';

const TTS_SUMMARIZE_MIN_CHARS = 600;

const SUMMARIZE_SYSTEM_PROMPT = 'Summarize the assistant reply for text-to-speech listening. Reply with 2-4 sentences of plain spoken prose in the same language as the reply. No markdown, no lists, no code — mention code changes briefly in words instead.';

export const reportReadingFailed = (description: string) => {
    toast.error(formatMessage(useI18nStore.getState().dictionary, 'chat.messageBody.tts.readFailed'), { description });
};

const reportNothingToRead = (options?: PlayMessageTTSOptions) => {
    if (options?.fromUserGesture) toast.info(formatMessage(useI18nStore.getState().dictionary, 'chat.messageBody.tts.nothingToRead'));
};

async function summarizeForSpeech(
    text: string,
    preferred: { providerID?: string; modelID?: string },
): Promise<string | null> {
    try {
        const response = await requestSmallModel({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                prompt: text,
                system: SUMMARIZE_SYSTEM_PROMPT,
                ...(preferred.providerID ? { preferredProviderID: preferred.providerID } : {}),
                ...(preferred.modelID ? { preferredModelID: preferred.modelID } : {}),
            }),
        }, { silentStatuses: [404] });
        if (!response.ok) return null;
        const payload = await response.json().catch(() => null) as { text?: unknown } | null;
        return typeof payload?.text === 'string' && payload.text.trim() ? payload.text.trim() : null;
    } catch {
        return null;
    }
}

export interface PlayMessageTTSOptions {
    canStart?: () => boolean;
    fromUserGesture?: boolean;
    summarize?: boolean;
    prepareOnly?: boolean;
    signal?: AbortSignal;
    onStart?: () => void;
    onWord?: (charIndex: number, length: number) => void;
    onClip?: (clip: SpokenClip) => void;
    onEnd?: () => void;
    onError?: (error: string) => void;
}

export interface UseMessageTTSReturn {
    isPlaying: boolean;
    play: (text: string, options?: PlayMessageTTSOptions) => Promise<void>;
    stop: () => void;
}

export function useMessageTTS(readingKey?: string): UseMessageTTSReturn {
    const instanceKey = useId();
    const key = readingKey ?? instanceKey;
    const isPlaying = useIsReading(key);
    const playUnderKey = usePlayMessageTTS();
    const play = useCallback((text: string, options?: PlayMessageTTSOptions) => playUnderKey(key, text, options), [key, playUnderKey]);
    const stop = useCallback(() => stopReadingUnderKey(key), [key]);
    return { isPlaying, play, stop };
}

export function usePlayMessageTTS() {
    const ownTokenRef = useRef<symbol | null>(null);

    const voiceProvider = useConfigStore((state) => state.voiceProvider);
    const speechRate = useConfigStore((state) => state.speechRate);
    const speechPitch = useConfigStore((state) => state.speechPitch);
    const speechVolume = useConfigStore((state) => state.speechVolume);
    const sayVoice = useConfigStore((state) => state.sayVoice);
    const localTtsVoiceId = useConfigStore((state) => state.localTtsVoiceId);
    const localTtsModelId = useConfigStore((state) => state.localTtsModelId);
    const ttsFollowTextLanguage = useConfigStore((state) => state.ttsFollowTextLanguage);
    const opencodeTtsModel = useConfigStore((state) => state.opencodeTtsModel);
    const opencodeTtsVoice = useConfigStore((state) => state.opencodeTtsVoice);
    const browserVoice = useConfigStore((state) => state.browserVoice);
    const openaiVoice = useConfigStore((state) => state.openaiVoice);
    const openaiCompatibleVoice = useConfigStore((state) => state.openaiCompatibleVoice);
    const openaiCompatibleUrl = useConfigStore((state) => state.openaiCompatibleUrl);
    const openaiCompatibleTtsModel = useConfigStore((state) => state.openaiCompatibleTtsModel);
    const openaiCompatibleTtsEndpointPath = useConfigStore((state) => state.openaiCompatibleTtsEndpointPath);
    const openaiCompatibleKeyProvider = useConfigStore((state) => state.openaiCompatibleKeyProvider);
    const showMessageTTSButtons = useConfigStore((state) => state.showMessageTTSButtons);
    const autoReadAloudEnabled = useConfigStore((state) => state.autoReadAloudEnabled);
    const mascotVoice = useUIStore((state) => state.mascotVoice);
    const ttsInputMode = useConfigStore((state) => state.ttsInputMode);

    const isServerProvider = voiceProvider === 'openai' || voiceProvider === 'openai-compatible';
    const voicePlaybackEnabled = showMessageTTSButtons || autoReadAloudEnabled || mascotVoice;
    const shouldCheckOpenAIAvailability = voicePlaybackEnabled && isServerProvider;
    const shouldCheckSayAvailability = voicePlaybackEnabled && voiceProvider === 'say';

    const { speak: speakServerTTS, stop: stopServerTTS, isAvailable: isServerTTSAvailable } = useServerTTS({
        enabled: shouldCheckOpenAIAvailability,
        availabilityMode: voiceProvider === 'openai-compatible' ? voiceProvider : 'openai',
    });
    const { speak: speakSayTTS, stop: stopSayTTS, isAvailable: isSayTTSAvailable } = useSayTTS({
        enabled: shouldCheckSayAvailability,
    });
    const { speak: speakLocalTTS, prepare: prepareLocalTTS, stop: stopLocalTTS, unlockAudio: unlockLocalAudio } = useLocalTTS();

    const stopPlayback = useCallback(() => {
        stopServerTTS();
        stopSayTTS();
        stopLocalTTS();
        browserVoiceService.cancelSpeech();
    }, [stopServerTTS, stopSayTTS, stopLocalTTS]);

    useEffect(() => () => {
        const token = ownTokenRef.current;
        if (token && isCurrentReading(token)) {
            stopActiveReading();
        }
    }, []);

    return useCallback(async (key: string, text: string, options?: PlayMessageTTSOptions, onStart?: (token: symbol) => void) => {
        const localRequest = {
            model: localTtsModelId,
            speakerId: localTtsVoiceId,
            speed: speechRate,
            pitch: speechPitch,
            language: ttsFollowTextLanguage ? 'auto' as const : undefined,
        };
        if (options?.prepareOnly) {
            if (voiceProvider === 'local') prepareLocalTTS(sanitizeForTTS(text, localTtsModelId), { ...localRequest, signal: options.signal });
            return;
        }
        if (!text.trim()) {
            reportNothingToRead(options);
            options?.onEnd?.();
            return;
        }

        const reading = startFocusedReading(key, stopPlayback, options?.canStart);
        const { token } = reading;
        ownTokenRef.current = token;
        onStart?.(token);

        let started = false;
        const markStarted = () => { started = true; };
        const finish = () => {
            if (isCurrentReading(token)) options?.onEnd?.();
            reading.finish();
        };
        const failed = (error: string, report: boolean) => {
            if (!isCurrentReading(token)) return;
            const ineligible = !started && options?.canStart?.() === false;
            if (!ineligible) options?.onError?.(error);
            reading.finish();
            if (!ineligible && report && !options?.onError) reportReadingFailed(error);
        };
        const fail = (error: string) => failed(error, true);
        const failQuietly = () => failed('', false);
        const beforePlayback: typeof reading.beforePlayback = async (playback) => {
            await reading.beforePlayback(playback);
            options?.onStart?.();
        };

        try {
            if (voiceProvider === 'local' && options?.fromUserGesture) unlockLocalAudio();
            let sourceText = text;
            const shouldSummarize = options?.summarize !== false
                && ttsInputMode === 'summarized'
                && text.length >= TTS_SUMMARIZE_MIN_CHARS;
            if (shouldSummarize) {
                const { currentProviderId, currentModelId } = useConfigStore.getState();
                const summary = await summarizeForSpeech(text, {
                    providerID: currentProviderId || undefined,
                    modelID: currentModelId || undefined,
                });
                if (!isCurrentReading(token)) return;
                if (summary) {
                    sourceText = summary;
                }
            }

            const shouldUseRaw = ttsInputMode === 'raw' && (isServerProvider || voiceProvider === 'opencode');
            const sanitizedText = sanitizeForTTS(sourceText, voiceProvider === 'local' ? localTtsModelId : undefined);
            const textToSpeak = shouldUseRaw ? sourceText : sanitizedText;
            if (!textToSpeak) {
                finish();
                reportNothingToRead(options);
                return;
            }

            if (voiceProvider === 'opencode') {
                await speakServerTTS(textToSpeak, {
                    opencodeModel: opencodeTtsModel,
                    voice: opencodeTtsVoice,
                    speed: speechRate,
                    pitch: speechPitch,
                    volume: speechVolume,
                    beforePlayback,
                    onClip: options?.onClip,
                    onStart: markStarted,
                    onEnd: finish,
                    onError: fail,
                });
            } else if (isServerProvider && isServerTTSAvailable) {
                const voice = voiceProvider === 'openai-compatible' ? openaiCompatibleVoice : openaiVoice;
                const baseURL = voiceProvider === 'openai-compatible' ? openaiCompatibleUrl : undefined;
                const model = voiceProvider === 'openai-compatible' ? openaiCompatibleTtsModel : undefined;
                const endpointPath = voiceProvider === 'openai-compatible' ? openaiCompatibleTtsEndpointPath : undefined;
                const keyProvider = voiceProvider === 'openai-compatible' ? openaiCompatibleKeyProvider : undefined;
                await speakServerTTS(textToSpeak, {
                    voice,
                    model,
                    speed: speechRate,
                    pitch: speechPitch,
                    volume: speechVolume,
                    summarize: false,
                    baseURL,
                    beforePlayback,
                    onClip: options?.onClip,
                    endpointPath,
                    keyProvider,
                    onStart: markStarted,
                    onEnd: finish,
                    onError: fail,
                });
            } else if (voiceProvider === 'local') {
                await speakLocalTTS(sanitizedText, {
                    ...localRequest,
                    volume: speechVolume,
                    beforePlayback,
                    onClip: options?.onClip,
                    onEnd: finish,
                    onError: (error) => failed(error, options?.fromUserGesture === true),
                });
            } else if (voiceProvider === 'say' && isSayTTSAvailable) {
                const wordsPerMinute = Math.round(100 + (speechRate - 0.5) * 200);
                await speakSayTTS(ensureLineTerminalPunctuation(sanitizedText), {
                    voice: sayVoice,
                    rate: wordsPerMinute,
                    language: ttsFollowTextLanguage ? 'auto' : undefined,
                    beforePlayback,
                    onClip: options?.onClip,
                    onEnd: finish,
                    onError: (error) => failed(error, false),
                });
            } else {
                await browserVoiceService.waitForVoices();
                await browserVoiceService.resumeAudioContext();
                if (!isCurrentReading(token)) return;
                const utterance = ensureLineTerminalPunctuation(sanitizedText);
                await browserVoiceService.speakText(
                    utterance,
                    navigator.language || 'en-US',
                    finish,
                    {
                        rate: speechRate,
                        pitch: speechPitch,
                        volume: speechVolume,
                        voiceName: browserVoice || undefined,
                        beforePlayback,
                        onError: failQuietly,
                        onBoundary: (charIndex) => options?.onWord?.(charIndex, utterance.length),
                    }
                );
            }
        } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') {
                finish();
                return;
            }
            console.error('[useMessageTTS] Playback error:', err);
            failed(err instanceof Error ? err.message : '', false);
        }
    }, [
        voiceProvider,
        isServerProvider,
        speechRate,
        speechPitch,
        speechVolume,
        sayVoice,
        browserVoice,
        openaiVoice,
        opencodeTtsModel,
        opencodeTtsVoice,
        openaiCompatibleVoice,
        openaiCompatibleUrl,
        openaiCompatibleTtsModel,
        openaiCompatibleTtsEndpointPath,
        openaiCompatibleKeyProvider,
        isServerTTSAvailable,
        isSayTTSAvailable,
        ttsInputMode,
        speakServerTTS,
        speakSayTTS,
        speakLocalTTS,
        prepareLocalTTS,
        unlockLocalAudio,
        localTtsVoiceId,
        localTtsModelId,
        ttsFollowTextLanguage,
        stopPlayback,
    ]);
}
