import React from 'react';

import { useColumnMascot } from '@/hooks/useColumnMascot';
import { Companion, type MascotPlace } from './Companion';

export const MascotColumn: React.FC<MascotPlace & Parameters<typeof useColumnMascot>[0]> = ({ draft, expanded, onScreen, ...input }) => {
    const { mascot, scene, player } = useColumnMascot(input);
    if (!mascot) return null;
    return <Companion mascot={mascot} scene={scene} player={player} draft={draft} expanded={expanded} onScreen={onScreen} />;
};