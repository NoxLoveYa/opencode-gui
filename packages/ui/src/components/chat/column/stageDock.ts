import React from 'react';
import { create } from 'zustand';

import { pendingRequestRevealID, subscribeRequestReveal } from '@/sync/request-reveal';

/** On while Stage is in front: it shows one dock at a time and keeps the other mounted. */
export const StageDocksContext = React.createContext(false);

/** The request the person is on. Once it has settled, a permission comes first again. */
export const useStageDock = create<{ requestID: string | null }>(() => ({ requestID: null }));

export const showStageDock = (requestID: string): void => useStageDock.setState({ requestID });

// Heard before the dock that holds the request takes the reveal as its own.
subscribeRequestReveal(() => {
    const requestID = pendingRequestRevealID();
    if (requestID) showStageDock(requestID);
});
