import React from 'react';

import {
  SETTINGS_OPTION_STACK_CLASS,
  SettingsCheckboxRow,
  SettingsChipGroup,
  SettingsFieldRow,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { mascotModesAvailable } from '@/lib/mascot/presence';
import { useUIStore } from '@/stores/useUIStore';

export const ChatLookSettings: React.FC = () => {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const chatPresence = useUIStore((state) => state.chatPresence);
  const setChatPresence = useUIStore((state) => state.setChatPresence);
  const defaultMascot = useUIStore((state) => state.defaultMascot);
  const setDefaultMascot = useUIStore((state) => state.setDefaultMascot);
  const mascotVoice = useUIStore((state) => state.mascotVoice);
  const setMascotVoice = useUIStore((state) => state.setMascotVoice);

  if (isMobile || !mascotModesAvailable()) return null;

  return (
    <SettingsSection title={t('mascot.settings.title')} settingsItem="chat.presence" contentClassName="space-y-3">
      <SettingsFieldRow label={t('mascot.settings.view')} info={t('mascot.settings.viewInfo')}>
        <SettingsChipGroup
          value={chatPresence}
          options={[
            { value: 'classic', label: t('mascot.mode.classic') },
            { value: 'companion', label: t('mascot.mode.companion') },
            { value: 'stage', label: t('mascot.mode.stage') },
          ]}
          onChange={setChatPresence}
          aria-label={t('mascot.settings.view')}
        />
      </SettingsFieldRow>
      <SettingsFieldRow
        label={t('mascot.settings.default')}
        info={t('mascot.settings.defaultInfo')}
        settingsItem="chat.mascot-default"
      >
        <SettingsChipGroup
          value={defaultMascot}
          options={[
            { value: 'claude', label: t('mascot.name.claude') },
            { value: 'astra', label: t('mascot.name.astra') },
            { value: 'whale', label: t('mascot.name.whale') },
            { value: 'none', label: t('mascot.settings.none') },
          ]}
          onChange={setDefaultMascot}
          aria-label={t('mascot.settings.default')}
        />
      </SettingsFieldRow>
      <div className={SETTINGS_OPTION_STACK_CLASS}>
        <SettingsCheckboxRow
          checked={mascotVoice}
          onChange={setMascotVoice}
          label={t('mascot.settings.voice')}
          ariaLabel={t('mascot.settings.voice')}
          info={t('mascot.settings.voiceInfo')}
          settingsItem="chat.mascot-voice"
        />
      </div>
    </SettingsSection>
  );
};
