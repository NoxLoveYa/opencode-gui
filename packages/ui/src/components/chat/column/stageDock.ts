import React from 'react';
import { create } from 'zustand';

import { pendingRequestRevealID, subscribeRequestReveal } from '@/sync/request-reveal';

export const StageDocksContext = React.createContext(false);

export const useStageDock = create<{ requestID: string | null }>(() => ({ requestID: null }));

export const showStageDock = (requestID: string): void => useStageDock.setState({ requestID });

subscribeRequestReveal(() => {
    const requestID = pendingRequestRevealID();
    if (requestID) showStageDock(requestID);
});
