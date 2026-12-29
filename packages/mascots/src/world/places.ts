import type { MascotId } from '../../index';
import { ASTRA } from './shaders/astra';
import { CLAUDE } from './shaders/claude';
import { COMMON } from './shaders/common';
import { WHALE } from './shaders/whale';

export const PLACES = { claude: COMMON + CLAUDE, astra: COMMON + ASTRA, whale: COMMON + WHALE } satisfies Record<MascotId, string>;
