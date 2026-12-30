import React from 'react';

import { useColumnMascot, type ColumnMascotInput } from '@/hooks/useColumnMascot';
import { useStageGestures } from '@/hooks/useStageGestures';
import { MascotLayer, type MascotPlace } from './MascotLayer';

export type MascotColumnProps = MascotPlace & ColumnMascotInput & {
    gestures: Parameters<typeof useStageGestures>[0];
};

export const MascotColumn: React.FC<MascotColumnProps> = ({
    draft, expanded, onScreen, transcript, onStage, gestures, ...input
}) => {
    const { presence, mascot, scene, turn, player } = useColumnMascot(input);
    useStageGestures(gestures);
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
