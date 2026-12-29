import React from 'react';

import { ForkSessionDialog } from '@/components/session/ForkSessionDialog';
import { AssistantTurnActionButtons } from '@/components/chat/message/body/AssistantTurnActionButtons';
import { ReadAloudButton } from '@/components/chat/message/body/ReadAloudButton';
import { useAssistantForkActions } from '@/components/chat/message/body/useAssistantForkActions';
import { useSessionProjectRef } from '@/components/chat/message/body/useSessionProjectRef';
import { copyAssistantText } from '@/components/chat/message/copyAssistantText';
import type { FooterSheetAction } from '@/components/chat/message/body/useFooterSheetActions';
import { useConfigStore } from '@/stores/useConfigStore';

const NO_ACTIONS: FooterSheetAction[] = [];
const ignore = () => undefined;

export const StageReplyActions: React.FC<{
    turnId: string;
    messageId: string;
    text: string;
    sessionId: string | null;
    directory: string | undefined;
}> = ({ turnId, messageId, text, sessionId, directory }) => {
    const readable = useConfigStore((state) => state.showMessageTTSButtons);
    const { sessionProjectRef } = useSessionProjectRef({ effectiveDirectory: directory, canUseProjectPlanActions: true });
    const fork = useAssistantForkActions({
        sessionId: sessionId ?? undefined, messageId, effectiveDirectory: directory, assistantPlanText: text,
    });
    return (
        <div className="flex items-center" data-stage-reply-actions="">
            <AssistantTurnActionButtons
                onCopyFooter={() => copyAssistantText(text).then((result) => result.ok)}
                hasCopyableText
                isTouchContext={false}
                isFooterTTSPlaying={false}
                stopFooterTTS={ignore}
                isMiniChatSurface={false}
                isReviewSessionView={false}
                handleForkFromHere={fork.handleForkFromHere}
                handleForkClick={fork.handleForkClick}
                canShowMultiRunAction
                turnId={turnId}
                handleAskOtherModels={fork.handleAskOtherModels}
                handleForkMultiRun={fork.handleForkMultiRun}
                onToggleContextPin={undefined}
                contextPinned={undefined}
                contextPinPending={undefined}
                footerMenuActions={NO_ACTIONS}
                askOtherModelsSession={fork.askOtherModelsSession}
                setAskOtherModelsSession={fork.setAskOtherModelsSession}
            />
            {readable ? <ReadAloudButton text={text} readingKey={messageId} /> : null}
            {fork.isForkDialogOpen ? (
                <ForkSessionDialog
                    onOpenChange={fork.setIsForkDialogOpen}
                    projectDirectory={directory ?? null}
                    sourceSessionId={sessionId}
                    worktreeProjectDirectory={sessionProjectRef?.path ?? null}
                    submitting={fork.isForkSubmitting}
                    onConfirm={fork.handleConfirmFork}
                />
            ) : null}
        </div>
    );
};
