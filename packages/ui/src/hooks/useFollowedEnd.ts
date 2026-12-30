import React from 'react';

const NEAR_END = 60;

export const useFollowedEnd = (rows: number, open: boolean) => {
    const listRef = React.useRef<HTMLDivElement>(null);
    const atEndRef = React.useRef(true);
    React.useLayoutEffect(() => {
        const list = listRef.current;
        if (open && list && atEndRef.current) list.scrollTop = list.scrollHeight;
    }, [rows, open]);
    const onScroll = (event: React.UIEvent<HTMLDivElement>) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        atEndRef.current = scrollHeight - scrollTop - clientHeight < NEAR_END;
    };
    return { listRef, onScroll };
};
