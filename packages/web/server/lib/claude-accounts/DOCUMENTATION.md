# Claude accounts

## Ownership

Several Claude Code accounts for OpenCode's `claude-agent` provider. The module
keeps one saved login per OpenCode credential row, and puts the chosen row's
login into the live Claude Code files when that row becomes active. OpenCode is
never restarted and no session is stopped.

The rows themselves are OpenCode's: each holds `{"type":"external","methodID":"claude-login"}`
and no token, so OpenCode only knows "use the Claude login on this machine".
This module attaches a saved login to a row id.

| File | Owns |
| --- | --- |
| `claude-files.ts` | Every read and write of the live login: `.credentials.json`, the `oauthAccount` key of `~/.claude.json`, and the lock directories around them. |
| `login.ts` | The shape of a login and its fingerprint, shared by the live-file layer and the store. |
| `store.ts` | The saved logins under `<OPENCHAMBER_DATA_DIR>`: `claude-accounts.json` (metadata, no secrets), `claude-accounts/logins/<credentialId>.json` (the tokens), `backups/` (logins replaced without being saved) and `pending/` (captured logins waiting for their OpenCode row). |
| `swap.ts` | `switchTo` and the live → store copies, one operation at a time. |
| `claude-cli.ts` | `claude auth login` run against a temporary config folder, then `claude auth status` there to check what was captured. |
| `usage-guard.ts` | The usage guard's decisions: what is over a threshold, who is eligible, when to read again, when to stay still. Pure; reading usage, switching, announcing and keeping readings are injected. |
| `usage-scheduler.ts` | When the guard looks: once as a Claude Agent session goes idle → busy, then every 60 s while one stays busy (a round that has nothing to read does nothing), and not at all otherwise. |
| `exhaustion.ts` | What the guard and limit failover tell each other: which accounts are out until when, and which one was just switched to. |
| `account-switch.ts` | The only account switch: OpenCode's selected row, then the login (*The invariant*). |
| `claude-folder.ts` | Whether OpenCode's configuration gives Claude a folder of its own (*A Claude folder set in OpenCode*). |
| `mismatch-notice.ts` | Warns when the selected row and the live login are not the same account. |
| `runtime.ts` | The state the page reads, sign-in flows, adopting or saving the live login, and the interface limit failover uses. |
| `routes.ts` | `/api/openchamber/claude-accounts/*`, plus the handlers in front of OpenCode's `POST /api/credential/:id/activate` (selects the row itself, then moves the login) and `DELETE /api/credential/:id` (drops the saved login). Registered before the generic OpenCode proxy (`../opencode/feature-routes-runtime.js`). |
| `errors.ts` | The redactor and the error type routes answer with. |

Neighbours: `../limit-failover` calls `runtime.failover` before it answers the
plugin; `../quota/providers/claude/auth.js` reads whatever login is live and
needs no change; `../spaces/dispatcher.js` keeps the routes host-only;
`packages/ui/src/components/sections/providers` holds the Claude Agent page
(`claudeAccounts.ts`, `ClaudeAccountAddFlow.tsx`, `ClaudeUnsavedLoginDialog.tsx`).

Surfaces: web and Electron have the full feature. VS Code runs its own OpenCode
and shows that the feature is not available. A hosted mobile client or a
Capacitor shell talks to the same routes; adding and signing in work through the
link and the pasted code. Three cases report `available: false` with a reason,
and the interception passes every request through: an OpenCode OpenChamber did
not start (`external-opencode`), an OpenCode in WSL, which reads the Linux
side's Claude login (also `external-opencode`), and macOS
(`unsupported-platform`), where the login sits in the Keychain. In enterprise
mode adding an account, signing in again, adopting and saving the live login
answer 403 `enterprise_mode`; Use and limit failover stay allowed.

## The invariant

A Claude account is two writes: the row OpenCode has **selected** and the **live
login**, which is what Claude runs and bills on. Three rules hold:

1. A success is reported only for an account the row was confirmed on and the
   login was then written for.
2. Only an explicit switch (Use, Replace, an extension's switch) or a configured
   failover (limit failover, the usage guard) moves the login to another
   account. The first account ever added goes live where no login is. Adding,
   signing in again, saving, reading, restarting and recovering from a failure
   never do.
3. Once everything has settled the row and the login agree, or the user is told,
   and told again whenever a Claude Agent session starts working.

There is one writer, `account-switch.ts`, inside one queue. It selects the row,
confirms it by reading it (also after a success: OpenCode answers 204 for a row
that was just removed), and only then writes the login. So an answer that is
late, lost or missing can move the row but never the login.

The login's write is the commit point. Right before it, after every lock wait
and before each retried rename, a switch whose client has left or whose budget
is over is abandoned: `oauthAccount` is put back and the previous row selected
again. Once the login is written the switch counts as done. Nothing is stored
about a switch in progress: there is no journal, no recovery and nothing to
resume after a restart. When a write cannot be completed, the previous row is
selected again, once; if that fails too, the two disagree and the user is told.

### States at rest

| Selected row | Live login | What it means | What the app does |
| --- | --- | --- | --- |
| A | A's | Agree | Nothing. |
| any | none | Claude is signed in nowhere, so nothing is billed | Nothing. Use signs in. |
| none (no rows) | any | Nothing is selected to differ from | Nothing. |
| A, no saved login | not saved | A names no account | The page warns that the login is unknown. |
| A, saved | B's | Disagree | Warning naming both (`mismatch-notice.ts`); Use on A or on B. |
| A, saved | not saved | Disagree | Warning; Use on A offers to save or replace the login. |
| A, no saved login | B's | Disagree | Warning naming both. |

The warning is the `openchamber:claude-account-mismatch` event, a toast in the
app, and the `active-mismatch` or `live-unknown` line on the Claude Agent page.
The server looks after every switch attempt, when OpenCode says its selection
moved (`credential.switched`, which is how a late answer shows), and when a
Claude Agent session goes from idle to busy. It repairs nothing by itself. A
`switch.json` an unreleased build left behind is ignored.

### A switch from A to B, step by step

"(B, A)" is row B with A's login. Every step runs in the account queue.

| Step | Refused or failed | Reply lost (it was done) | Hangs, or answers late | OpenChamber restarts here | OpenCode restarts here |
| --- | --- | --- | --- | --- | --- |
| 1. Check the saved login and the live one | Nothing written | — | Past the deadline: nothing written | (A, A) | No effect |
| 2. Read the selected row | Nothing written | — | Deadline, nothing written | (A, A) | As refused |
| 3. Select B and read the row | Row read: not B, so refused, (A, A). Success answered but the row cannot be read: A selected again | Row read: B, so it goes on | Deadline, row read: not B, refused (A, A). If it lands later: (B, A), warned on `credential.switched` | (A, A) or (B, A), warned when Claude next works | As refused or lost |
| 4. Write the login (Claude's lock, `oauthAccount`, token) | Select A again: (A, A). If that fails: (B, A), warned | — | Lock held, or the client gone or the budget over after the wait: as refused | Between the two files the token still says A: (B, A), warned | Not involved |
| 5. Select A again (only after 4 failed) | (B, A), warned | (A, A) | (B, A) until it lands, warned | (A, A) or (B, A), warned | (A, A) or (B, A), warned |
| 6. Read the row once more | Read fails: success, step 3 confirmed it. Another row: failure, (X, B), warned | — | As failed | (B, B) | (B, B) |
| After: a request given up on earlier lands | (X, B), warned on `credential.switched` | | | | |

A second operation at any step waits for the queue, then starts from what it
reads: it never acts on a row or login read before the queue. Failover's 5
seconds include that wait, so it may answer `none` without writing. Outside the
queue only the saved logins change (Remove, saving a sign-in, the live → store
sync), never the row or the login; Remove during a switch ends in a refused
switch or in a warned disagreement.

### Who is acting

| Operation | Writes | When it cannot finish |
| --- | --- | --- |
| Use, Replace, an extension's switch | Row, then login | The request fails. A client that leaves before the login is written gets both back; after it, both stay on B. |
| Limit failover | The same, only while the selected row is still the account that hit the limit and the login is that one or none | `none`, and no announcement. Another row selected by now: `retry` without a write. |
| Usage guard | The same, only while the login is the one whose usage it read | Waits and tries again. |
| Add account, save the live login | A new row with `activate: false`, so the selection stays | No row: the sign-in can be retried with the same id. A row that arrives late has no login and is not selected. |
| The first account ever | OpenCode selects it; the login goes live only if none is, or it is that account's | Warned. |
| Sign in again | The saved login of its row. The live login only when that row is selected and no other account's is live | Warned. |
| Remove | OpenCode's row (it picks another when the selected one goes), then the saved login | The login stays; warned. |
| Restart of OpenChamber | Nothing | Warned when Claude next works. |

`account-model.test.js` runs these operations alone, in pairs and in random
sequences against a fake OpenCode whose every call can be refused, lost, hung or
late, and checks the three rules. After changing how an account is switched, run
it with `CLAUDE_ACCOUNT_MODEL=full`.

### A Claude folder set in OpenCode

OpenCode's `settings.configDir` on the `claude-agent` provider or a model runs
Claude on that folder, whose login no switch here reaches. `claude-folder.ts`
reads OpenCode's `config.get` with a 3-second deadline and keeps it for 5
seconds. A read that fails counts as nothing set. A `configDir` that names the
folder OpenChamber switches anyway does not count, nor does `null`, which clears
a lower file's or the provider's; a list counts when any entry is another folder.
Failover reads it once, for its session, and waits 1 second for it: two reads of
3 seconds left nothing of its budget for the switch when OpenCode was slow.

| What is set | Read from | What happens |
| --- | --- | --- |
| The provider, in a global file, with no model or project file that goes back to the switched folder | OpenCode's default directory | `ownFolder: 'all'`. Use, Replace and an extension's switch refuse (409 `own-folder`), the usage guard switches nothing and looks again each round, no disagreement is reported, and the page says why instead of offering Use. |
| Only some of them: a model, a file of the default directory's project, or a global provider setting one of those undoes | The same | `ownFolder: 'some'`. Switching works, and the page says those keep their own login. |
| Anything, for a session that reports a limit | The session's directory | Failover switches no account for it and marks none exhausted; the fallback model still applies. |

Only the default directory is read for the page, since reading another project
would start it in OpenCode: a setting of some other project is not named there.

## Invariants

- One shared Claude config folder. `CLAUDE_CONFIG_DIR` is read from the managed
  OpenCode's environment, else `~/.claude`; nothing is linked or moved. Only
  `claudeAiOauth` of `.credentials.json` and `oauthAccount` of `.claude.json`
  change, and every other key of both files stays.
- Nothing swaps at startup, on a list read, or when a row is added to others. A
  pending switch does not exist, so none outlives OpenChamber.
- Which saved account the live login belongs to is decided by its token first:
  the fingerprint (a hash of the refresh token) is compared with the one
  recorded for each saved account and for the token OpenChamber last wrote.
  `oauthAccount` decides only for a token the store has not seen, which is how a
  login Claude Code refreshed itself looks. A token OpenChamber wrote is always
  known, so a half-finished write cannot make a copy land in the wrong account.
- Copies run from live into the store only, into the account that holds the
  token, and only when the live `expiresAt` is later. A newer stored token is
  never overwritten by an older one.
- A live login that no saved account holds is never overwritten by a switch.
  Use answers 409 `live-login-unsaved`; failover answers `none`. The user saves
  it as a new account, or replaces it explicitly, and the replaced login goes to
  a user-only file under `backups/` first (the last 3 stay).
- A switch writes the target's `oauthAccount` first, then the token, under the
  refresh lock. A failed token write puts the previous `oauthAccount` back. A
  state that is left anyway (a crash between the two writes) names its owner by
  token, and the next sync or switch writes that owner's own `oauthAccount`
  again before it copies anything.
- The outgoing account's login is saved before the incoming one is written. Both
  happen under the refresh lock, so a failure inside it leaves live and store as
  they were.
- A file that does not parse is never overwritten: the saved-login files, the
  index, `.credentials.json` and `.claude.json`. A damaged store makes the
  feature report `store-unreadable` and stop swapping.
- A live file is replaced through a temporary file and a rename, retried for a
  short while when the file is busy, and left unchanged (409
  `live-write-failed`) when the rename keeps failing. It is never copied over
  in place. The write always moves the mtime, because Claude Code notices a new
  login only through it.
- A switch started by failover has one budget (5 seconds) for the queue, the
  sync, OpenCode, the configuration read and every lock wait together. Past it
  no login is written and the answer is `none`.
- The usage guard (off by default) never switches on its own authority: it uses
  the same switch as Use, behind the same queue, lock and unsaved-live refusal.
  It passes `onlyIfLiveCredentialId`, so a switch another caller made in between
  is not undone; the swap is refused inside the queue and the guard looks again.
- The guard reads usage itself, with an access token, and never refreshes one
  from OpenChamber (that would rotate the token behind Claude Code's back). The
  live account's token comes from the folder the swaps write to (`peekLiveAccess`),
  checked against the login's owner before and after the request; a saved
  account's own token is used as saved, and none is sent once it has ended. Both
  requests time out after 15 seconds, and a round that has not ended after 45
  seconds is given up. Usage it cannot read is unknown. A reading dated after now
  (the clock was set back) is not current, and the next read does not wait for the
  clock to catch up.
- What a reading is worth: a window over its threshold stays over until it ends
  (`resetsAt`, or six hours after the read when the API gave no end), whatever
  the age. A reading that says "under" is trusted for the live account for three
  minutes, ten and a half when it is 15 or more points below every threshold; after that its
  usage is unknown and the user is told. If it stays
  unknown for three minutes of the guard trying, the guard moves to an account known
  to be under, when there is one (see *Why a usage guard besides failover* and *Why
  unreadable usage switches*). Before either, the live account may be asked once
  past its 429 pause (*Why one check past a pause*).
- Every failed read of the live account is logged with its kind, the Retry-After
  and the wait chosen (a 429 pause once, not once a round; the check past a pause
  not at all), and so is every
  change between protected and unprotected,
  with the reason. A log line holds a kind and an error code, never a message that
  could carry a token.
- The guard keeps, per account, the last reading of the 5-hour window and of the
  weekly one (the fullest of the account's own and each model's, Opus included),
  as percent, end time and the time it was read. They are in the index
  (`usage`), so a restart does not forget which accounts were full. No token and
  nothing derived from one is in them, in the state, in an event or in a log line.
- Adopting a login into a row refuses a row that holds another account's login.
- Credential ids that reach the filesystem match `^[A-Za-z0-9_-]{1,128}$`.
- Tokens never reach a response, a log line or an error message. Routes answer
  with identity metadata only; messages pass `redactSecrets`, which replaces
  `sk-ant-…`.
- Two folders hold full tokens, not only metadata, and are as sensitive as
  `logins/`: `claude-accounts/backups/` (a login replaced without being saved;
  the last 3 stay, and each is deleted 30 days after it was written, checked at
  startup) and `claude-accounts/pending/` (a captured login waiting for its
  OpenCode row; removed once the row exists, and swept at startup when older
  than a sign-in can run, about 15 minutes). Nothing reads a backup back
  automatically: it is for the user to recover a login by hand.
- A token nobody has seen, under an `oauthAccount` that names a different saved
  account than the one OpenChamber put live last, is ambiguous (a refresh of that
  account after a half-finished write, or a terminal sign-in as another). Nothing
  is copied, the state reports `unsavedLive`, and a switch needs "Replace anyway",
  which backs the login up. `unsavedLive` is also true for a live token whose
  account is unknown; the page then offers Replace but not "Save as new account".
- Accounts in the state carry `identity`, `savedAt` and `refreshTokenExpiresAt`
  only. The fingerprint stays in the index on the server.
- Saved files are `0600` in a `0700` folder on POSIX. On Windows they sit in the
  user's profile under its inherited ACL, the same protection Claude Code gives
  its own file.
- Every request that changes something needs a JSON body or an
  `X-Requested-With` header (415 `intent-required`). The UI's `runtimeFetch`
  adds the header to the account routes and to OpenCode's credential routes.
- A login capture runs in a temporary folder under `<OPENCHAMBER_DATA_DIR>/claude-accounts`
  with `CLAUDE_CONFIG_DIR` pointing there, and `CLAUDE_SECURESTORAGE_CONFIG_DIR`,
  `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`
  removed. The folder is deleted in every outcome, after the login process
  exited, and a leftover from a crash is swept at the next start. The process is
  stopped when the server exits. The live folder is never touched by a capture.
- One sign-in runs at a time, decided before the first await of a start.
- Adding an account never switches: the row is created with `activate: false`,
  which the pinned OpenCode and the oldest supported one both honour. Should one
  select it anyway, the previous row is selected again and the new login stays
  out of the live files.
- A captured login whose row could not be created stays in a user-only file and
  the sign-in reports it as retryable; creating the row again needs no second
  sign-in. A row whose login could not be stored is removed again.
- "Use" on a Claude row is answered by this server, not proxied, so a client that
  goes away cannot cut the switch off unobserved. The route watches for that close
  before its first await, because a close during an await is not replayed.
  "Replace anyway" is one request too (`replace-live`): it backs the unsaved
  login up and switches. An older app's second activation of the same row changes
  nothing.
- Every write of the login or of OpenCode's active row runs in one queue
  (`../shared/account-queue.ts`), shared with limit failover and extensions: Use,
  Replace, the usage guard, a new sign-in or saved login, and failover. Every
  call to OpenCode in it has a deadline, and a request whose client has left is
  not queued.
- A client that goes away while "replace the live login" waits for the lock leaves
  the unsaved login in place.
- Not covered: a writer that bypasses this server, such as OpenCode's own CLI,
  moves the row alone (warned, not repaired), and a Claude session started
  outside OpenChamber starts no look.

## Decisions

### Why swap one login and not one config folder per account

Per-account folders (`CLAUDE_CONFIG_DIR` per row) would isolate logins, but they
also split projects, transcripts, settings, skills, plugins and MCP servers per
account, and a running OpenCode could not follow a switch without a restart,
since its environment is fixed at launch. The requirements were one shared
folder and no restart, so only the login moves.

### Why the lock mirrors Claude Code's

Claude Code refreshes tokens by read-modify-write of `.credentials.json` under a
directory lock at `<configDir>/.oauth_refresh.lock` and a legacy lock at
`<realpath(configDir)>.lock`, stale after 60 seconds; writes to `.claude.json`
use `<path>.lock`. Taking the same locks makes a swap and a refresh exclusive,
so a refresh that ends mid-swap cannot be lost. The package that implements the
CLI's lock is only a transitive dev dependency here, so the module writes the
`mkdir` lock by hand. It does not write the CLI's owner record; the lock is held
for under a second. The tests pin the three lock names. Check them again on a
Claude Code upgrade: a changed path or format breaks the guarantee without an
error.

### Why the owner of the live login is found by token

The first version decided from `oauthAccount`. A switch wrote the token and then
`oauthAccount`; when the second write failed (a config lock held, an unreadable
`.claude.json`, a crash between the writes), the live files said "account A"
over account B's token, and the next sync saved B's token over A's stored login.
Identity alone cannot tell that state from a login Claude Code refreshed, but a
token OpenChamber wrote is one it has a fingerprint for. Matching the token
first, and the identity only for tokens the store has not seen, closes the hole
without blocking the sync that keeps the stored copy of the active account
fresh. The residual case is a crash between the two writes followed by a Claude
Code refresh before the next OpenChamber operation: the refreshed token is then
unknown and the identity is the old one. That needs two faults in a row and is
not guarded.

### Why `oauthAccount` is written first

With the token first, a failure of the second write leaves a new token under the
old identity, the dangerous state. With `oauthAccount` first, a failure of the
second write leaves the old token under the new identity, which the token match
reads as "account A's token" and heals; and a failed token write restores the
previous `oauthAccount` at once. A failure to write `oauthAccount` now stops the
switch. Before, it was a warning and the token swap stood; that is what produced
the half-finished state.

### Why `oauthAccount` is swapped at all

Claude Code never changes `emailAddress`, `accountUuid` or `organizationUuid` in
`oauthAccount` after sign-in. Without swapping it, `claude auth status`, `/status`
and caches keyed by organization keep showing the previous account after every
switch, and the live identity could no longer be matched to a saved account. The
cost is one key of `~/.claude.json`, written only under Claude Code's own lock,
only when the file parses, and atomically.

### Why live → store sync is the only automatic copy

The CLI refreshes and rotates the tokens of the active account, so the stored
copy of that account goes stale. Copying live into the store (on startup after
OpenCode is ready, on every read of the account list, before a failover
decision, and as step one of every switch) keeps it usable. The other direction
would write a possibly older token over the one the CLI holds, and Anthropic
rejects the old token of a rotated pair. So the store never flows back to live
except through an explicit `switchTo`. With no account saved the sync takes no
lock and writes nothing.

### Why an unsaved live login blocks Use and failover

A login nobody saved (the user signed in from a terminal, or OpenChamber's
store lost the account) exists only in the live files. A switch would delete
it with no way back, and a rotated refresh token cannot be signed in again for
free. So Use refuses with `live-login-unsaved` until the user saves it as a new
account (a row is created and the live login adopted into it, with no CLI
sign-in) or replaces it explicitly. Failover cannot ask, so it answers `none`.
The backup of a replaced login is a safety net, not an account: nothing reads
it back.

### Why a usage guard besides failover

An account with extra usage (paid overage) is not rate-limited at 100% of its
5-hour or weekly window: the API starts billing. Limit failover reacts to a
rate-limit error, so it never fires, and money is spent. The guard reads the
usage percentages instead and moves to another saved account when the live one
reaches a threshold the user set (whole percents from 50 to 100, default 100,
one for each window). The setting is off by default, because a second account can
be one kept apart on purpose. The switch comes shortly after a threshold is
reached, so at 100% a little extra usage may still be billed; a lower threshold
leaves room.

It looks only while a Claude Agent session is busy: once as a session goes from
idle to busy, then a round every 60 seconds. Money is spent by a working session, so an idle
OpenChamber asks Anthropic for nothing. What counts as busy is only what the hub
said lately: a disconnect or reconnect forgets it, a deleted session leaves, a
session silent for ten minutes is dropped, and a session that is still working
comes back with its next unfinished assistant message. A session whose provider is
not known yet counts; the first assistant message tells. The guard also does
nothing while the setting is off, the feature is unavailable or fewer than two
accounts have a saved login, and its timer then stays down. Settings are read
from disk once and again after a save of one of the guard's three keys.

Reads are rate-limited by account. A saved account is read at most once a minute.
The live account is read by its distance to the nearest threshold: every 3 minutes
when it is 15 or more points below every threshold, every minute otherwise. A
round between two reads answers from the last reading and asks Anthropic for
nothing. A read that is due takes a reading of the token younger than that
interval, whoever made it (`../quota/DOCUMENTATION.md`, *Claude credential and
limit semantics*); it keeps the time it was asked for, and the next read is due
from that time. The age asked for follows the previous reading, so a reading
taken over that is already older than the interval it calls for itself (the account was far
below a threshold and is near now) is read again at once. When that second read
fails, the guard keeps and acts on the first, and the failure backs off like any
other. A failing usage API (5xx, network) doubles the wait, up to ten
minutes for a saved account and 90 seconds for the live one. A 429 pauses the
token for every reader, and the guard waits for the end of that pause: each round
it asks its own reader again, which sends nothing while the pause runs and
notices one that ended early (a renewed token, a claimed limit reset, a check past
the pause that succeeded). The exception is *Why one check past a pause*, below.

The live account is read by the guard itself, with the live token, and not through
the quota module's `fetchQuota`. That one answers the last good reading while
Anthropic rate-limits, and it reads the folder of its own process, which can
differ from the managed OpenCode's. Either would let the guard act on numbers
from the past, or from another login. Reading it directly makes both impossible:
the numbers are those of the login the swapper holds, with the time they were
asked for, or there are none. The request itself goes through
`fetchClaudeUsageForToken`, which shares the reading and the 429 pause of the
token with `fetchQuota`, so two readers do not both ask, and the cached answer
the page shows on a 429 does not hide a guard that is being rate-limited.

The live account is unprotected when its usage is unknown for more than three
minutes, or ten and a half when its last reading was 15 or more points below every threshold
(the API keeps failing, the token has ended, the answer has no windows)
and there is no account to move to (see *Why unreadable usage switches*), or when
its login is one nobody saved or whose owner is uncertain, which the guard never
replaces. Then the page shows "Can't read Claude usage — extra usage is not
protected", and one toast says so per episode. Each row shows how old its numbers
are.

Whom it switches to, in OpenCode's order after the live account: accounts known to
be under both thresholds first; an account nothing is known about (its token
ended, its reading failed) only when none is. A candidate whose last reading is
over with its window still running is skipped without a read, also after a restart,
and so is one limit failover marked exhausted. A window with no known end stops
counting six hours after it was read.

After a switch of its own the guard waits two minutes, and it never goes to an
account still over a threshold, so two full accounts do not trade the login back
and forth. A switch that fails (OpenCode refuses the row, a lock stays held) is
tried again after 2 minutes, then 4, up to half an hour, and the wait starts over
after one that works. A Use by hand of an account that is over a threshold is
left alone for ten minutes, and the page asks first. With no account left the
guard stays, the page shows a notice, and one toast per episode says extra usage
may be billed. The notice goes when a window ends or the live account drops under
its threshold.

An account is out until the latest end among its windows that are over (an
account over its weekly window stays out after the 5-hour one ends). An
inactive account's "under" reading is worth 30 minutes; older, nothing is known
about it. The live token has usually just expired when a session starts after a
long idle (Claude Code renews it on its first request), so a first refusal of it
is asked again after 15 seconds, and "not protected" is said only if that fails
too. A settings read that fails is not "off": the guard keeps looking, reads
again next time, and does not keep the failure.

The scheduler is kicked when something the last round depended on changes while
a Claude session is already working: a save of the guard's settings, or an account
saved (adopted, saved from the live login, or signed in). It looks at once if no
timer is armed, instead of waiting for the next idle-to-busy.

A usage reading in the index that does not parse is dropped on its own; it never
makes the saved logins unreadable. A row signed in again as a different account
loses the readings of the old one.

It does not switch back when an earlier account resets. That is left for later.

Next to failover: both switch through the swapper's queue. The guard decides from
what it read, then passes `onlyIfLiveCredentialId` with the account it read. If
failover (or the user) moved the login first, the swap is refused inside the
queue and the guard decides again from the new live account, up to twice. They
also tell each other what they know (`exhaustion.ts`): an account either marked
out is skipped by the other, and the account the guard switched to is excused for
a minute for a failure in flight on the one it left, so that failure is not
counted against the new account.

### Why unreadable usage switches

The guard first stayed still when the live account's usage was unknown and said it
could not protect the user. That left the account free to cross 100% unwatched,
with extra usage billed and no switch, which is the case the guard exists for. A
usage API that rate-limits for minutes while the live account is nearly full is
exactly that state. So a live account whose reading is no longer trusted, and which
has failed to be read for three minutes, moves
to another account that is known to be under both thresholds: a reading of at most
half an hour old, taken through the same gated read as for any candidate. An
account nothing is known about, or one that is over, is never chosen blind: a
switch to it could land on a full account. The first refusal of an expired live
token still gets its retry after 15 seconds before anything happens, and a live
login nobody saved is never replaced.

The three minutes are counted from the first failed live read after the last good
one (or the first round with no usable reading), also while that last reading is
still trusted, and only over rounds that followed
each other: a silence of more than 150 seconds between two rounds means no session
worked, and the period starts again. A good read, or a different live account
(switch, failover, manual Use), ends the period. So the first failed read after an
idle start, with a reading kept from before the restart or a day old, does not
switch anything; the failures have to go on. Rounds keep coming every minute during
that time, also while a long 429 pause keeps the live account from being asked
(the scheduler does not depend on the read gates), and a round asks to come back
sooner when the period is due before the next one. The page's "not protected" notice
does not wait for the three minutes. A far-below reading is trusted for ten and a
half minutes, so one 429 there warns and switches nothing; if the failures go on
past that, they have lasted more than three minutes by then and the switch follows
at once. The extra half minute is for a reading another reader took between two
guard rounds: with ten minutes it ran out one round earlier than the guard's own,
and a 10-minute limit caused more switches than before readings were shared.

The target needs a reading from the last three minutes (a candidate that can be
read gets a fresh read through the usual gate; one that cannot is skipped) and may
not be within 5 points of either threshold. The half hour of an ordinary switch is
too long here: the account just left keeps its last good reading, and if both
accounts then stay unreadable, that old "under" would send the login back to an
account that may be billing, every 15 minutes.

The switch respects the manual hold, the two-minute pause after a switch and the
backoff after a failed one, uses the same swap with `expectLiveCredentialId`, and
does not mark the account it leaves as exhausted, since its usage is unknown. The
event is `switched` with `reason: 'unreadable'` and no window or percent, so the
toast can say why. With no known-under account, or while a hold, pause or backoff
runs, nothing changes and the account is unprotected as before.

Two accounts that both cannot be read would otherwise trade the login every few
minutes, each time reading the other as known to be under from an older reading.
After such a switch no other one of this kind is made for 15 minutes. A switch
because an account is over a threshold stays allowed during that time.

### Why one check past a pause

A 429 pause doubles, so a limit that ends between two tries (minutes 0, 1, 3, 7,
15 and 25 of a limit) is noticed only at the next one. The live reading goes stale
in that time, and the guard would leave, or call unprotected, an account that can
be read again. So once a target is chosen, and before the "not protected" warning
while a pause runs, the guard asks the live account once past the pause. A reading
is used like any other, the threshold path included; a failure changes nothing and
the guard acts as it would have. There is at most one such check per unreadable
spell before a switch and one before a warning, and none while a `Retry-After`
Anthropic sent still runs. Shorter pauses were the alternative: they send more
requests during every limit, not only when the guard is about to act.

A reading another reader made and the guard reused keeps the time it was asked
for, so it stops being trusted sooner than one the guard would have asked for
itself. A limit still on at that moment switches or warns, although a few rounds
later it would have been over.

### Why the live read slows down far from a threshold

The guard read the live account every minute whatever its usage, and the usage API
answered with a 429 and a `Retry-After` of 5 minutes after every 3 to 5 good reads. The
account then sat 5 minutes unread, the "not protected" warning showed, and the
fail-safe switched accounts for a rate limit alone. Reading less often where nothing
is at stake removes most of those reads: an account 15 or more points below its
thresholds is read every 3 minutes and trusted for ten and a half, so a single 429 there
changes nothing, while an account within 5 points is read every minute. A fixed
slower cadence was weighed and dropped: it leaves the near-threshold case, which is
the only one where money can be spent in minutes, as slow as the idle one.

The page's own poll hit the same endpoint with the same token, and its cached
answer on a 429 hid the failures. Both readers now keep their good payload per
token and the page reuses one under 150 seconds old, so there is one reader while the
guard is on duty and the page reads by itself when it is not.
### Why a sign-in sometimes makes its login live

A sign-in captures the login in a temporary folder and saves it under a row; the
live files are not touched by the capture. Left at that, a fresh setup is stuck:
OpenCode's only Claude Agent row is active, the user signs in on it, and Claude
Code still finds no login, so OpenCode keeps saying it is not logged in. So after
a sign-in is saved, the login is written live through the same swap as Use (locks,
`oauthAccount` first, atomic), but only where nothing is lost by it:

- Signing in again on the row OpenCode has active: when no login is live, or the
  live one is that same account's (an older token of it, which the swap renews).
- Adding the first account ever: OpenCode selects it, and the login goes live
  when none is. Every other new account stays unselected and its login stays out
  of the live files, also in a setup whose selected row has no saved login.

A live login that belongs to another saved account, that nobody saved, or whose
owner is uncertain is never replaced, and no backup is made: the swap is asked to
proceed only if the live login is one of the allowed owners (`onlyIfLiveCredentialId`
takes a list, `null` for none) and refuses an unsaved one as always. The sign-in
does not fail for this; the login is saved and a warning is logged. The page shows
a row's saved identity even when OpenCode reports that Claude Code is not logged in,
and OpenCode's message only for a row with no saved login.

### Why the state reads OpenCode's rows fresh

The state names the row OpenCode has active (`activeCredentialId`, from the
credential's own flag) next to the login that is live, and warns when they differ.
Both are read at the moment of the request. A short-lived copy of the row list
(3 seconds, kept for other checks) named the old row as active right after Use, so
the page warned that OpenCode and the computer disagree until a reload. The page
takes the active Claude row from this field and not from the order of OpenCode's
integration list, and says nothing about a disagreement while a switch is under
way or in the 3 seconds after it.

### Why startup never swaps

At startup OpenCode's active row and the live login can disagree for innocent
reasons: the user signed in from a terminal, or removed a row. Picking a winner
at launch would change the login under every Claude Code process on the machine
without the user asking. The page shows the mismatch with a Use button, and
the user or failover decides.

### Why rows without a saved login are not attached automatically

Both old rows (`Perso`, `Work`) pointed at the one login on the machine, and only
the user knows which account that was. The page offers "Save current login" on
the active row and "Sign in" on the others.

### Why the row list comes from `credential.list` and not `integration.get`

Credential routes are global and start no OpenCode location; integration reads
are scoped to a directory and start every MCP server configured for it
(`opencode-v2`, *Every directory-scoped read starts a location*). The row ids
and the active flag are in the credential list, so the interception, the page and
the duplicate check read it. Creating a row has no global route: it uses
global `credential.create` too, with an id chosen here, so a row whose reply
was lost is found again in the list. No row operation resolves a directory. The
one that does, the configuration read (*A Claude folder set in OpenCode*), has a
deadline, so a stalled filesystem delays the account queue but cannot hold it.

### Why "Use" is intercepted at the proxy

The UI's Use button calls `credential.activate`, which reaches OpenCode through
the generic proxy. A route before the proxy answers it for Claude rows: it
selects the row itself, then moves the login (*The invariant*). A row without a
saved login answers 409 `claude-login-missing` and nothing is forwarded. Remove
drops the saved login only after OpenCode answered 2xx; the live login stays.

### Why the row first, and no journal

Writing the login first meant that every refused, late or lost answer from
OpenCode left the login on an account nobody had confirmed, to be undone by a
journal, a settle step and a lease on the failover plugin. Each of those had its
own late answer: a failover slower than its lease was announced for B after the
login had been put back to A. With the row first, a late answer can only move the
row, which OpenCode reports and the user is told. The login is written by one
call, after the confirmation, and is never rolled back. The cost is that a switch
needs OpenCode to answer: a login is not moved while it does not.

For the same reason the server does the whole failover switch before it answers
the plugin, which only retries. There is no write left for a plugin to make late.

### Why nothing repairs a mismatch

A repair has to choose between moving the login and moving the selection, and
either can be the thing the user did not choose. A terminal sign-in, a removed
row and a late answer look alike from here. The user is told which account runs,
and picks.

### Why failover gets a time budget

The plugin gives the server 10 seconds. A switch can wait for the account queue,
OpenCode and Claude Code's lock (5 seconds per lock in the plain path). One
deadline of 5 seconds covers all of them, so the server answers `none` while the
plugin still listens.

### Why macOS is unavailable

The live login there sits in the login Keychain and the write path (`security -i`
with the login on stdin, Claude Code's service naming for a custom folder) was
never exercised on a Mac. A feature that writes the user's only login is not
shipped on a guess, so it reports `unsupported-platform` until someone verifies
it on a Mac.

### Why a rename that keeps failing is an error

`writeFileAtomic` falls back to copying over the file when Windows refuses the
rename, which lets Claude Code read a half-written login. For these two files
the swap retries the rename for a few hundred milliseconds and then fails with
409; the user can press Use again. Other callers of `writeFileAtomic` are
unchanged.

## Unverified in a live runtime

That OpenCode honours `activate: false` and publishes `credential.switched` was
read in the 2.2.4 and 2.6.7 sources, and the model test fakes both. How it
applies `configDir`, and that `config.get` lists files from the lowest to the
highest priority, was read in the 2.6.7 sources and is not observed live.

Written against the Claude Code 2.1.318 binary's strings and OpenCode's
documented routes, and covered by tests with temporary folders and mocked
processes. Not yet observed live: whether a running `claude.exe` picks up a
swapped file for its next request, which error type the Claude subscription limit
reaches the failover plugin with, and what `claude auth login` prints and
whether it works without a terminal (the URL and prompt patterns in
`claude-cli.ts` are guesses).
