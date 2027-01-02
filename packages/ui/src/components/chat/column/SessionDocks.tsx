import React from 'react';
import { useScopedBlockingForms, useScopedBlockingPermissions } from '@/sync/sync-context';
import { BtwPanel } from '../btw/BtwPanel';
import { btwHoldsDock, isBtwOpen, useBtwPanelState } from '../btw/useBtwPanelState';
import { FormDock } from '../FormDock';
import { PermissionDock } from '../PermissionDock';
import { PermissionConcealedContext } from '../usePermissionResponse';
import { showStageDock, StageDocksContext, useStageDock } from './stageDock';
import { useShownSession } from './useShownSession';
import { useSessionActivity } from '../composer/ui/activityDisclosure';

const ignoreExit = () => {};

export function SessionDocks({ directory: columnDirectory, hidden, onExitBtw }: {
    directory: string | undefined;
    hidden: boolean;
    onExitBtw?: () => void;
}) {
    const { session, early } = useShownSession();
    const activity = useSessionActivity();
    const { sessionId } = session;
    const directory = early ? session.directory ?? undefined : columnDirectory;
    const btw = useBtwPanelState(sessionId, directory);
    const permissions = useScopedBlockingPermissions(sessionId, directory);
    const forms = useScopedBlockingForms(sessionId, directory);
    const btwVisible = btwHoldsDock(btw, forms.length + permissions.length > 0);
    const covered = hidden || (onExitBtw !== undefined && (isBtwOpen(btw) || btwVisible));
    // Session activity holds both requests at once, so only the floating docks take turns on Stage.
    const stage = React.useContext(StageDocksContext) && !activity;
    const chosen = useStageDock((state) => state.requestID);
    const formShown = forms.some((form) => form.id === chosen) || permissions.length === 0;
    const [permissionAway, formAway] = [stage && formShown && forms.length > 0, stage && !formShown];
    const engage = (requestID: string | undefined) => stage && requestID ? () => showStageDock(requestID) : undefined;
    const [onPermission, onForm] = [engage(permissions[0]?.id), engage(forms[0]?.id)];
    return (
        <React.Fragment key={sessionId ?? ''}>
            <div className="contents" hidden={permissionAway} onPointerDownCapture={onPermission} onFocusCapture={onPermission}>
                <PermissionConcealedContext.Provider value={permissionAway}>
                    <PermissionDock sessionId={sessionId} directory={directory} hidden={covered} />
                </PermissionConcealedContext.Provider>
            </div>
            <div className="contents" hidden={formAway} onPointerDownCapture={onForm} onFocusCapture={onForm}>
                <FormDock sessionId={sessionId} directory={directory} hidden={covered || (!activity && !stage && permissions.length > 0)} />
            </div>
            {onExitBtw && sessionId ? <BtwPanel parentSessionId={sessionId} panel={btw} hidden={!btwVisible} onExit={early ? ignoreExit : onExitBtw} /> : null}
        </React.Fragment>
    );
}
