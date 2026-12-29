import { isToolRowShown } from '@/components/chat/lib/turns/activityRows';
import type { Part, ToolPart } from '@/lib/opencode/model';
import { isSessionNoticePart } from '@/lib/opencode/session-notices';
import { isQuestionTool, isShownInPlace } from '@/lib/opencode/tools';

import type { StageList } from './stageRoom';
import type { Turn } from './turn';

export const workParts = ({ records }: Turn): ToolPart[] => records.flatMap((record) => record.parts.filter(
    (part: Part): part is ToolPart => part.type === 'tool' && isToolRowShown(part) && !isSessionNoticePart(part)
        && !isQuestionTool(part.tool) && !isShownInPlace(part.tool, part.state),
));

interface ListInput {
    rows: number;
    working: boolean;
    asked: boolean | null;
    reading: boolean;
}

export const listState = ({ rows, working, asked, reading }: ListInput): StageList => {
    if (rows === 0) return 'none';
    if (asked === false || (asked === null && !working)) return 'folded';
    if (reading) return 'reading';
    return asked ? 'open' : 'auto';
};
