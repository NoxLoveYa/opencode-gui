import { targetForWindowReopen } from './background-window-close.mjs';
import { LOCAL_HOST_ID, sanitizeClientTokenForStorage } from './desktop-hosts-storage.mjs';
import { resolveHostEntryForRuntimeKey } from './notification-host-routing.mjs';
import { sanitizeRuntimeRequestHeaders } from './runtime-request-headers.mjs';
import { hostWindowTarget } from './saved-host-window.mjs';

const keepSessionAndView = (shown, windowUrl) => {
  const previous = URL.parse(shown);
  const next = URL.parse(windowUrl);
  if (!previous || !next) return windowUrl;
  if (previous.protocol === next.protocol && previous.host === next.host) return shown;
  next.search = previous.search;
  next.hash = previous.hash;
  return next.href;
};

export const createMainWindowOpening = ({
  state, initialStartup, resolveInitialUrl, activateMainWindow, packagedPageUrl, readLocalClientToken,
  resolveStoredClientTokenForUrl, readHostsConfig, hostRoutingContext, previousMain, remoteHosts, refuseSignIn,
}) => {
  let opening = null;
  const openedMeanwhile = () => (state.mainWindow && !state.mainWindow.isDestroyed() ? state.mainWindow : null);

  const open = async () => {
    state.mainWindowRequested = true;
    if (!state.startupResolved) {
      await initialStartup.promise;
      if (openedMeanwhile()) return openedMeanwhile();
    }

    if (!state.startupResolved) {
      const { initialUrl, localOrigin, bootOutcome, apiBaseUrl, clientToken, requestHeaders } = await resolveInitialUrl();
      return activateMainWindow(initialUrl, localOrigin, bootOutcome, { apiBaseUrl, clientToken, requestHeaders });
    }

    const localUiUrl = packagedPageUrl() ?? (state.localUiUrl || state.localOrigin || state.sidecarUrl);
    const openThisComputer = () => {
      const localAvailable = Boolean(state.sidecarUrl);
      const sshStartupFallbackHostId = state.bootOutcome?.sshStartupFallbackHostId;
      return activateMainWindow(localUiUrl, state.localOrigin, {
        target: 'local', status: localAvailable ? 'ok' : 'unreachable', localAvailable, ...(sshStartupFallbackHostId && { sshStartupFallbackHostId }),
      }, {
        apiBaseUrl: state.sidecarUrl || state.localOrigin || '',
        clientToken: readLocalClientToken(),
        requestHeaders: {},
        runtimeKey: 'local',
        explicitRuntime: true,
      });
    };

    const previous = previousMain();
    if (previous?.url) {
      const context = hostRoutingContext();
      const runtimeKey = previous.runtime?.runtimeKey;
      const saved = resolveHostEntryForRuntimeKey(runtimeKey, context);
      if (saved?.relay) {
        const { windowUrl, runtimeConfig } = hostWindowTarget(saved, { packagedUiUrl: packagedPageUrl() ?? '', localUiUrl });
        return activateMainWindow(keepSessionAndView(previous.url, windowUrl), state.localOrigin, state.bootOutcome, { ...runtimeConfig, explicitRuntime: true, runtimeKey });
      }
      const { url, runtime } = targetForWindowReopen(previous, context);
      const refused = !remoteHosts.isBlocked() && await refuseSignIn.forRuntime(runtime, runtime.runtimeKey, context);
      return openedMeanwhile() ?? (refused ? openThisComputer() : activateMainWindow(url, state.localOrigin, state.bootOutcome, runtime));
    }
    const config = remoteHosts.effectiveHostsConfig(readHostsConfig());
    const host = config.defaultHostId && config.defaultHostId !== LOCAL_HOST_ID
      ? config.hosts.find((entry) => entry.id === config.defaultHostId)
      : null;
    const unusable = host && (state.bootOutcome?.sshStartupFallbackHostId === host.id || await refuseSignIn(host));
    if (openedMeanwhile()) return openedMeanwhile();
    if (unusable) return openThisComputer();
    const relayHost = host && host.relay && typeof host.relay === 'object' ? host : null;
    if (relayHost) {
      const localApiBaseUrl = state.sidecarUrl || state.apiBaseUrl || state.localOrigin || '';
      const localToken = resolveStoredClientTokenForUrl(localApiBaseUrl, config);
      return activateMainWindow(localUiUrl, state.localOrigin, state.bootOutcome, {
        apiBaseUrl: localApiBaseUrl,
        clientToken: localToken,
        requestHeaders: {},
      });
    }
    const apiBaseUrl = host?.apiUrl || host?.url || state.sidecarUrl || state.apiBaseUrl || '';
    const clientToken = host ? sanitizeClientTokenForStorage(host.clientToken) || '' : resolveStoredClientTokenForUrl(apiBaseUrl, config);
    const requestHeaders = sanitizeRuntimeRequestHeaders(host?.requestHeaders || {});
    const targetUrl = host?.url && apiBaseUrl && !state.unreachableHosts.has(apiBaseUrl)
      ? (packagedPageUrl() ?? host.url)
      : localUiUrl;
    return activateMainWindow(targetUrl, state.localOrigin, state.bootOutcome, { apiBaseUrl, clientToken, requestHeaders });
  };

  return () => {
    opening ??= open().finally(() => { opening = null; });
    return opening;
  };
};
