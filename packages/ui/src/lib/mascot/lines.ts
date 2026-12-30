import type { I18nKey } from '@/lib/i18n';

export interface MascotLines {
    error: string;
    retry: string;
    stopped: string;
    rest: string;
    board: string;
    secret: string;
    permission: Record<'shell' | 'edit' | 'read' | 'web' | 'folder' | 'other', string>;
}

export const mascotLines = (t: (key: I18nKey) => string, hasBoard: boolean): MascotLines => ({
    error: t('mascot.line.error'),
    retry: t('mascot.line.retry'),
    stopped: t('mascot.line.stopped'),
    rest: t('mascot.line.rest'),
    board: t(hasBoard ? 'mascot.line.board' : 'mascot.line.rest'),
    secret: t('mascot.line.secret'),
    permission: {
        shell: t('mascot.line.permission.shell'),
        edit: t('mascot.line.permission.edit'),
        read: t('mascot.line.permission.read'),
        web: t('mascot.line.permission.web'),
        folder: t('mascot.line.permission.folder'),
        other: t('mascot.line.permission.other'),
    },
});

const PERMISSION_KINDS = new Map<string, keyof MascotLines['permission']>([
    ['shell', 'shell'],
    ['bash', 'shell'],
    ['shell_command', 'shell'],
    ['edit', 'edit'],
    ['write', 'edit'],
    ['patch', 'edit'],
    ['read', 'read'],
    ['glob', 'read'],
    ['grep', 'read'],
    ['webfetch', 'web'],
    ['websearch', 'web'],
    ['external_directory', 'folder'],
]);

export const permissionLine = (lines: MascotLines, action: string): string =>
    lines.permission[PERMISSION_KINDS.get(action.toLowerCase()) ?? 'other'];
