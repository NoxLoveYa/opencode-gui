import React from 'react';

import { useColumnMascot } from '@/hooks/useColumnMascot';
import { MascotLayer, type MascotPlace } from './MascotLayer';

export const MascotColumn: React.FC<MascotPlace & Parameters<typeof useColumnMascot>[0]> = ({
    draft, expanded, onScreen, transcript, onStage, ...input
}) => {
    const { presence, mascot, scene, turn, player } = useColumnMascot(input);
    if (!mascot) return null;
    return (
        <MascotLayer
            presence={presence}
            mascot={mascot}
            scene={scene}
            turn={turn}
            player={player}
            working={input.working}
            sessionId={input.sessionId}
            directory={input.directory}
            draft={draft}
            expanded={expanded}
            onScreen={onScreen}
            transcript={transcript}
            onStage={onStage}
        />
    );
};
