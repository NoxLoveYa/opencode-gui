import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { StageBoardState } from '@/hooks/useStagePieces';
import { useI18n } from '@/lib/i18n';
import { openWorkflowRunInPanel, workflowPanelAvailable } from '@/lib/workflows/panel';
import { useGlobalBlockingRequestsStore } from '@/sync/global-blocking-requests';
import { revealRequest, revealWaitingPage } from '@/sync/request-reveal';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useScopedBlockingForms, useScopedBlockingPermissions } from '@/sync/sync-context';
import { showStageDock } from '../column/stageDock';
import { getPermissionToolPresentation } from '../permissionToolPresentation';

const workflowRunOf = (pageId: string): string | null => /^workflow:(?:panel:)?([^:]+):/.exec(pageId)?.[1] ?? null;

interface Waiting {
    id: string;
    label: string;
    open: () => void;
}

/** Everything that waits for an answer, listed so that nothing on Stage waits out of reach. */
export const StageWaiting: React.FC<{
    board: StageBoardState;
    sessionId: string | null;
    directory: string | undefined;
    showTranscript: () => void;
}> = ({ board, sessionId, directory, showTranscript }) => {
    const { t } = useI18n();
    const permissions = useScopedBlockingPermissions(sessionId, directory);
    const forms = useScopedBlockingForms(sessionId, directory);
    const pages = useGlobalBlockingRequestsStore((state) => sessionId ? state.bySession.get(sessionId)?.pages : undefined) ?? [];
    const runs = pages.filter((page) => workflowRunOf(page.id) !== null);
    if (permissions.length + forms.length + pages.length < 2 && runs.length === 0) return null;

    const reveal = (requestID: string) => {
        showStageDock(requestID);
        revealRequest(requestID);
    };
    const openPage = (pageId: string) => {
        const runId = workflowRunOf(pageId);
        if (runId) {
            const target = directory ?? (sessionId ? useSessionUIStore.getState().getDirectoryForSession(sessionId) : null);
            if (sessionId && target && workflowPanelAvailable()) void openWorkflowRunInPanel(target, sessionId, runId);
            else showTranscript();
            return;
        }
        const item = board.items.find((entry) => entry.id === `page:${pageId}`);
        if (item) board.pick(item.id);
        // The list can know a request before its card has reached the chat: the board takes it when it does.
        else if (sessionId) revealWaitingPage(sessionId, pageId);
    };
    const waiting: Waiting[] = [
        ...permissions.map((permission) => ({
            id: permission.id,
            label: `${t('chat.permissionCard.title')} · ${getPermissionToolPresentation(permission).name}`,
            open: () => reveal(permission.id),
        })),
        ...forms.map((form) => ({ id: form.id, label: form.title?.trim() || t('chat.formCard.inputNeeded'), open: () => reveal(form.id) })),
        ...pages.map((page) => ({ id: page.id, label: page.title, open: () => openPage(page.id) })),
    ];
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="xs" data-stage-waiting={waiting.length}>
                    <Icon name="time" className="size-3.5" />
                    {t('mascot.waiting.count', { count: String(waiting.length) })}
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-w-80">
                {waiting.map((entry) => (
                    <DropdownMenuItem key={entry.id} data-stage-waiting-item={entry.id} onClick={entry.open}>
                        <span dir="auto" className="min-w-0 truncate">{entry.label}</span>
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
};
