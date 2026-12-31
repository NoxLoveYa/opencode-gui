import React from 'react';

export const useFrameEngage = (container: React.RefObject<HTMLElement | null>, engage: (() => void) | undefined): void => {
    const engageRef = React.useRef(engage);
    engageRef.current = engage;
    React.useEffect(() => {
        const onBlur = () => {
            if (container.current?.contains(document.activeElement)) engageRef.current?.();
        };
        window.addEventListener('blur', onBlur);
        return () => window.removeEventListener('blur', onBlur);
    }, [container]);
};
