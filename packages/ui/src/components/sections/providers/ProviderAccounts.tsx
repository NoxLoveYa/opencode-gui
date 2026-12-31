import React from 'react';
import type { IntegrationConnection as ConnectionInfo } from '@/lib/opencode/model';
import { SETTINGS_ICON_BUTTON_CLASS } from '@/components/sections/shared/SettingsSection';
import { Button, ButtonFeedback } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { getCurrentIntlLocale, useI18n } from '@/lib/i18n';
import { ascendingIdCreatedAt } from '@/lib/opencode/ids';
import { openExternalUrl } from '@/lib/url';
import { cn } from '@/lib/utils';
import { describeReadingAge, summarizeClaudeRow, type ClaudeRowSummary, type ClaudeRowsInfo } from './claudeAccounts';
import { ClaudeTerminalSignInButton } from './ClaudeTerminalSignInButton';
import type { ClaudeTerminalSignIn } from './claudeAgentLogin';
import { connectionNeedsAuth, type AccountRenewState, type CredentialConnection } from './providerAuth';

interface ProviderAccountsProps {
  connections: readonly ConnectionInfo[];
  activeId: string | null;
  unusedIds: ReadonlySet<string>;
  busyId: string | null;
  renewingId?: string | null;
  replacingId?: string | null;
  renewStates?: Readonly<Record<string, AccountRenewState>>;
  canSwitch: boolean;
  showActive: boolean;
  onActivate: (account: CredentialConnection) => void;
  onRename: (account: CredentialConnection, label: string) => void;
  onRemove: (account: CredentialConnection) => void;
  /** Claude Agent only: each row's saved login, and the actions around it. */
  claude?: ClaudeRowsInfo;
  onRenew?: (account: CredentialConnection) => void;
  onReauthenticate?: (account: CredentialConnection, methodID?: string) => void;
  terminalSignIn?: ClaudeTerminalSignIn | null;
}

const METHOD_LABEL_KEYS = {
  key: {
    plain: 'settings.providers.accounts.method.key',
    unused: 'settings.providers.accounts.method.keyUnused',
    added: 'settings.providers.accounts.method.keyAdded',
  },
  oauth: {
    plain: 'settings.providers.accounts.method.oauth',
    unused: 'settings.providers.accounts.method.oauthUnused',
    added: 'settings.providers.accounts.method.oauthAdded',
  },
  external: {
    plain: 'settings.providers.accounts.method.external',
    unused: 'settings.providers.accounts.method.externalUnused',
    added: 'settings.providers.accounts.method.externalAdded',
  },
} as const satisfies Record<CredentialConnection['method'], Record<'plain' | 'unused' | 'added', string>>;

const formatAddedDate = (credentialId: string): string | null => {
  const addedAt = ascendingIdCreatedAt(credentialId);
  return addedAt === null
    ? null
    : new Intl.DateTimeFormat(getCurrentIntlLocale(), { dateStyle: 'medium' }).format(addedAt);
};

const AccountTile: React.FC<{ icon: IconName }> = ({ icon }) => (
  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-muted)] text-muted-foreground">
    <Icon name={icon} className="size-4" />
  </span>
);

const AccountSubtitle: React.FC<{
  connection: ConnectionInfo;
  fallback: string;
  renewState?: AccountRenewState;
}> = ({ connection, fallback, renewState }) => {
  const { t } = useI18n();
  if (connectionNeedsAuth(connection) && connection.status && renewState?.status === 'renewed') {
    return <div className="typography-micro text-[var(--status-warning)] break-words">{connection.status.message}</div>;
  }
  if (renewState) {
    if (renewState.status === 'renewed') {
      return <div className="typography-micro text-[var(--status-success)] break-words">{t('settings.providers.accounts.renew.renewed')}</div>;
    }
    if (renewState.status === 'needs_signin') {
      return <div className="typography-micro text-[var(--status-warning)] break-words">{t('settings.providers.accounts.renew.needsSignIn')}</div>;
    }
    if (renewState.status === 'unsupported') {
      return <div className="typography-micro text-muted-foreground break-words">{t('settings.providers.accounts.renew.unsupported')}</div>;
    }
    return <div className="typography-micro text-[var(--status-error)] break-words">{t('settings.providers.accounts.renew.failed')}</div>;
  }
  return connectionNeedsAuth(connection) && connection.status ? (
    <div className="typography-micro text-[var(--status-warning)] break-words">{connection.status.message}</div>
  ) : (
    <div className="typography-micro text-muted-foreground">{fallback}</div>
  );
};

/** The line under a Claude Agent account: who the saved login belongs to, or that none is saved. */
const ClaudeRowSubtitle: React.FC<{ summary: ClaudeRowSummary; now: number }> = ({ summary, now }) => {
  const { t } = useI18n();
  if (summary.kind === 'missing') {
    return <div className="typography-micro text-[var(--status-warning)]">{t('settings.providers.claude.loginNotSaved')}</div>;
  }
  const usage = [
    summary.usage.fiveHour === null ? null : t('settings.providers.claude.usage.fiveHour', { percent: summary.usage.fiveHour }),
    summary.usage.weekly === null ? null : t('settings.providers.claude.usage.weekly', { percent: summary.usage.weekly }),
  ].filter((part): part is string => part !== null).join(' · ');
  // How old the numbers are, so a stale one does not pass for the present.
  const age = usage && summary.usage.readAt !== null
    ? describeReadingAge(summary.usage.readAt, now, getCurrentIntlLocale())
    : '';
  const lead = [summary.identity, usage, age].filter(Boolean).join(' · ');
  return (
    <div className="typography-micro break-words">
      <span className="text-muted-foreground">{lead}</span>
      {summary.expiresAt !== null ? (
        <span className="text-[var(--status-warning)]">
          {lead ? ' · ' : ''}
          {t('settings.providers.claude.refreshExpiring', {
            date: new Date(summary.expiresAt).toLocaleDateString(getCurrentIntlLocale(), { dateStyle: 'medium' }),
          })}
        </span>
      ) : null}
    </div>
  );
};

const SignInAgainButton: React.FC<{ connection: ConnectionInfo; account: string }> = ({ connection, account }) => {
  const { t } = useI18n();
  const url = connectionNeedsAuth(connection) ? connection.status?.url : undefined;
  if (!url) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => { void openExternalUrl(url); }}
      aria-label={t('settings.providers.accounts.signInAria', { account })}
    >
      {t('settings.providers.accounts.signIn')}
    </Button>
  );
};

const RenameField: React.FC<{
  initial: string;
  onSave: (label: string) => void;
  onCancel: () => void;
}> = ({ initial, onSave, onCancel }) => {
  const { t } = useI18n();
  const [value, setValue] = React.useState(initial);
  const trimmed = value.trim();
  const save = () => {
    if (trimmed.length === 0 || trimmed === initial) {
      onCancel();
      return;
    }
    onSave(trimmed);
  };

  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Input
        autoFocus
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        aria-label={t('settings.providers.accounts.nameAria')}
        className="max-w-[18rem]"
      />
      <Button type="submit" size="sm">{t('settings.providers.accounts.save')}</Button>
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
        {t('settings.providers.page.actions.cancel')}
      </Button>
    </form>
  );
};

export const ProviderAccounts: React.FC<ProviderAccountsProps> = ({
  connections,
  activeId,
  unusedIds,
  busyId,
  renewingId = null,
  replacingId = null,
  renewStates,
  canSwitch,
  showActive,
  onActivate,
  onRename,
  onRemove,
  claude,
  onRenew,
  onReauthenticate,
  terminalSignIn = null,
}) => {
  const { t } = useI18n();
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const labels = connections.flatMap((connection) => (connection.type === 'credential' ? [connection.label] : []));
  const repeatedLabels = new Set(labels.filter((label, index) => labels.indexOf(label) !== index));

  return (
    <div className="divide-y divide-[var(--surface-subtle)]">
      {connections.map((connection) => {
        if (connection.type === 'env') {
          return (
            <div key={`env:${connection.name}`} className="flex min-w-0 items-center gap-3 py-2.5">
              <AccountTile icon="terminal-box" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono typography-ui-label text-foreground">{connection.name}</div>
                <AccountSubtitle connection={connection} fallback={t('settings.providers.accounts.environment')} />
              </div>
              <SignInAgainButton connection={connection} account={connection.name} />
            </div>
          );
        }

        const active = connection.id === activeId;
        const unused = unusedIds.has(connection.id);
        const busy = busyId !== null || renewingId !== null || replacingId !== null;
        const claudeSummary = claude ? summarizeClaudeRow(connection.id, claude.accounts, claude.now) : null;
        const loginMissing = claudeSummary?.kind === 'missing';
        const isRenewing = renewingId === connection.id;
        const renewState = renewStates?.[connection.id];
        const hasExternalSignInUrl = Boolean(connectionNeedsAuth(connection) && connection.status?.url);
        const showInPlaceSignIn = connection.method === 'oauth'
          && !hasExternalSignInUrl
          && replacingId !== connection.id
          && Boolean(onReauthenticate)
          && (renewState?.status === 'needs_signin' || renewState?.status === 'unsupported'
            || (!onRenew && connectionNeedsAuth(connection)));
        const showCheckRenew = connection.method === 'oauth'
          && !hasExternalSignInUrl
          && replacingId !== connection.id
          && !showInPlaceSignIn
          && Boolean(onRenew);
        const labelKeys = METHOD_LABEL_KEYS[connection.method];
        const added = !unused && repeatedLabels.has(connection.label) ? formatAddedDate(connection.id) : null;
        const methodLabel = unused
          ? t(labelKeys.unused)
          : added ? t(labelKeys.added, { date: added }) : t(labelKeys.plain);
        // The terminal sign-in recreates the row under a new id, which would orphan its saved login.
        const terminalSignInHere = !claude?.canSignIn && terminalSignIn?.account.id === connection.id ? terminalSignIn : null;
        const methodIcon = connection.method === 'oauth' ? 'user-3' : connection.method === 'external' ? 'terminal-box' : 'key';

        return (
          <ContextMenu key={connection.id} disabled={busy || renamingId === connection.id}>
          <ContextMenuTrigger render={<div className={cn('flex min-w-0 items-center gap-3 py-2.5', terminalSignInHere && 'max-sm:flex-wrap', unused && 'opacity-60')} />}>
            <AccountTile icon={methodIcon} />
            {renamingId === connection.id ? (
              <RenameField
                initial={connection.label}
                onCancel={() => setRenamingId(null)}
                onSave={(label) => {
                  setRenamingId(null);
                  onRename(connection, label);
                }}
              />
            ) : (
              <>
                <div className={cn('min-w-0 flex-1', terminalSignInHere && 'max-sm:basis-40')}>
                  <div className="flex min-w-0 items-center gap-2">
                    <span dir="auto" className="truncate typography-ui-label font-medium text-foreground">{connection.label}</span>
                    {showActive && active ? (
                      <span className="shrink-0 rounded-full bg-[var(--interactive-selection)] px-2 py-px text-[0.625rem] font-medium text-[var(--interactive-selection-foreground)]">
                        {t('settings.providers.accounts.active')}
                      </span>
                    ) : null}
                  </div>
                  {/* A saved login says who the row is, whatever OpenCode's own check of Claude Code reports (it can be stale). */}
                  {claudeSummary && (claudeSummary.kind === 'saved' || !connectionNeedsAuth(connection))
                    ? <ClaudeRowSubtitle summary={claudeSummary} now={claude?.now ?? 0} />
                    : <AccountSubtitle connection={connection} fallback={methodLabel} renewState={renewState} />}
                </div>
                {claudeSummary?.kind === 'saved' ? null : <SignInAgainButton connection={connection} account={connection.label} />}
                {terminalSignInHere ? <ClaudeTerminalSignInButton signIn={terminalSignInHere} disabled={busy} /> : null}
                {showInPlaceSignIn && onReauthenticate ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    className="shrink-0"
                    onClick={() => onReauthenticate(connection, renewState && 'methodID' in renewState ? renewState.methodID : undefined)}
                    aria-label={t('settings.providers.accounts.signInAria', { account: connection.label })}
                  >
                    {t('settings.providers.accounts.signInAgain')}
                  </Button>
                ) : null}
                {showCheckRenew && onRenew ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    aria-busy={isRenewing}
                    className="shrink-0"
                    onClick={() => onRenew(connection)}
                    aria-label={t('settings.providers.accounts.checkRenewAria', { account: connection.label })}
                  >
                    <ButtonFeedback state={isRenewing ? 'pending' : null}>{t('settings.providers.accounts.checkRenew')}</ButtonFeedback>
                  </Button>
                ) : null}
                {claude && loginMissing && claude.canSignIn ? (
                  claude.adoptTargetId === connection.id ? (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={busy}
                      onClick={() => claude.onAdopt(connection)}
                      aria-label={t('settings.providers.claude.saveCurrentAria', { account: connection.label })}
                    >
                      {t('settings.providers.claude.saveCurrent')}
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={busy}
                      onClick={() => claude.onSignIn(connection)}
                      aria-label={t('settings.providers.accounts.signInAria', { account: connection.label })}
                    >
                      {t('settings.providers.accounts.signIn')}
                    </Button>
                  )
                ) : null}
                {canSwitch && !claude?.useBlocked && (!active || claude?.mismatchedId === connection.id) && !unused ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || loginMissing}
                    title={loginMissing ? t('settings.providers.claude.useNeedsLogin') : undefined}
                    aria-busy={busyId === connection.id}
                    className="shrink-0"
                    onClick={() => onActivate(connection)}
                    aria-label={t('settings.providers.accounts.useAria', { account: connection.label })}
                  >
                    <ButtonFeedback state={busyId === connection.id ? 'pending' : null}>{t('settings.providers.accounts.use')}</ButtonFeedback>
                  </Button>
                ) : null}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      className={cn(SETTINGS_ICON_BUTTON_CLASS, 'shrink-0')}
                      aria-label={t('settings.providers.accounts.menuAria', { account: connection.label })}
                    >
                      <Icon name="more" className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {claude?.canSignIn ? (
                      <DropdownMenuItem onSelect={() => claude.onSignIn(connection)}>
                        <Icon name="user-3" className="size-4" />
                        {t('settings.providers.claude.signInAgain')}
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onSelect={() => setRenamingId(connection.id)}>
                      <Icon name="pencil" className="size-4" />
                      {t('settings.providers.accounts.rename')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => onRemove(connection)}
                    >
                      <Icon name="delete-bin" className="size-4" />
                      {t('settings.providers.accounts.remove')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={() => setRenamingId(connection.id)}>
              <Icon name="pencil" className="size-4" />
              {t('settings.providers.accounts.rename')}
            </ContextMenuItem>
            <ContextMenuItem className="text-destructive focus:text-destructive" onClick={() => onRemove(connection)}>
              <Icon name="delete-bin" className="size-4" />
              {t('settings.providers.accounts.remove')}
            </ContextMenuItem>
          </ContextMenuContent>
          </ContextMenu>
        );
      })}
    </div>
  );
};
