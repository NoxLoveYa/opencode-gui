import React from 'react';

import { SettingsInlineLink } from '@/components/sections/classification/JevAccessNote';
import { SETTINGS_HELPER_CLASS, SettingsControlGroup } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { MASCOT_CREDITS } from '@/lib/mascot/credits';
import { openExternalUrl } from '@/lib/url';
import { cn } from '@/lib/utils';

export const MascotCredits: React.FC = () => {
  const { t } = useI18n();
  return (
    <SettingsControlGroup
      title={t('mascot.credits.title')}
      description={t('mascot.credits.about')}
      settingsItem="chat.mascot-credits"
      className="pt-3"
      contentClassName={cn(SETTINGS_HELPER_CLASS, 'space-y-1')}
    >
      {MASCOT_CREDITS.map(({ id, artists, licence }) => (
        <p key={id}>
          <bdi className="text-foreground">{t(`mascot.name.${id}`)}</bdi>
          {artists.map(({ name, url }) => (
            <React.Fragment key={url}>
              {' · '}
              <SettingsInlineLink onClick={() => void openExternalUrl(url)}>{name}</SettingsInlineLink>
            </React.Fragment>
          ))}
          {' · '}
          {licence ? (
            <>
              {t('mascot.credits.adapted')}
              {' '}
              <SettingsInlineLink onClick={() => void openExternalUrl(licence.url)}>{licence.name}</SettingsInlineLink>
            </>
          ) : <bdi>{t('mascot.credits.freeOnly')}</bdi>}
        </p>
      ))}
    </SettingsControlGroup>
  );
};
