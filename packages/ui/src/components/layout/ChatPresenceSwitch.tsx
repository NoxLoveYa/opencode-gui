import React from 'react';

import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { CHAT_PRESENCES, shownPresence } from '@/lib/mascot/modes';
import { mascotModesAvailable } from '@/lib/mascot/presence';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { useUIStore } from '@/stores/useUIStore';

export const ChatPresenceSwitch: React.FC = () => {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const presence = useUIStore((state) => shownPresence(state.chatPresence));
  const setChatPresence = useUIStore((state) => state.setChatPresence);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  if (isMobile || !mascotModesAvailable()) return null;
  const shortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_mascot_mode', shortcutOverrides), '');
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex" data-chat-presence-switch={presence}>
          <SettingsChipGroup
            value={presence}
            options={CHAT_PRESENCES.map((value) => ({ value, label: t(`mascot.mode.${value}`) }))}
            onChange={setChatPresence}
            aria-label={t('mascot.settings.title')}
            className="chat-presence-switch"
          />
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <TooltipLabelWithShortcut label={t('mascot.settings.title')} shortcut={shortcut} />
      </TooltipContent>
    </Tooltip>
  );
};