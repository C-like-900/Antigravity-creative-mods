// ============================================================================
// Точка входа Node.js RPC-бэкенда мода Accounts.
// Принимает вызовы из UI через `ctx.rpc.call(...)` и делегирует их в `service.mjs`.
// ============================================================================

const cacheBust = new URL(import.meta.url).search || '';
const accountService = await import(`./service.mjs${cacheBust}`);

/**
 * Создаёт экземпляр RPC-бэкенда мода Accounts с привязкой к директории данных хоста.
 */
export function createBackend(hostContext) {
  const hostDataDir = hostContext?.dataDir;

  return {
    methods: {
      async getDashboard(payload = {}) {
        return await accountService.getDashboardState({
          platform: payload?.platform || 'antigravity',
          dataDir: hostDataDir,
        });
      },

      async refreshQuota(payload = {}) {
        return await accountService.refreshQuota({
          accountId: payload?.accountId || 'all',
          platform: payload?.platform || 'antigravity',
          dataDir: hostDataDir,
        });
      },

      async switchAccount(payload = {}) {
        return await accountService.switchAccount({
          accountId: payload?.accountId,
          platform: payload?.platform || 'antigravity',
          launchAfterSwitch: Boolean(payload?.launchAfterSwitch),
          dataDir: hostDataDir,
        });
      },

      async deleteAccount(payload = {}) {
        return await accountService.deleteAccount({
          accountId: payload?.accountId,
          platform: payload?.platform || 'antigravity',
          dataDir: hostDataDir,
        });
      },

      async startOAuth(payload = {}) {
        const oauthResult = await accountService.startOAuthLogin({
          lang: payload?.lang === 'en' ? 'en' : 'ru',
          dataDir: hostDataDir,
        });
        const dashboardState = await accountService.getDashboardState({
          platform: 'antigravity',
          dataDir: hostDataDir,
        });
        return { ...oauthResult, state: dashboardState };
      },

      async importCurrentAccount(payload = {}) {
        return await accountService.importCurrentAccount({
          platform: payload?.platform || 'antigravity',
          dataDir: hostDataDir,
        });
      },

      async savePreferences(payload = {}) {
        return accountService.saveUiPreferences(payload || {}, hostDataDir);
      },

      async getPreferences() {
        return accountService.readUiPreferences(hostDataDir);
      },

      async syncCurrentQuota(payload = {}) {
        return await accountService.syncCurrentAccountQuota({
          email: payload?.email,
          windows: payload?.windows,
          observedAtMs: payload?.observedAtMs,
          platform: payload?.platform || 'antigravity',
          dataDir: hostDataDir,
        });
      },

      async getOAuthConfig() {
        return accountService.getOAuthConfig({ dataDir: hostDataDir });
      },

      async saveOAuthConfig(payload = {}) {
        return accountService.saveOAuthConfig({
          clientId: payload?.clientId,
          clientSecret: payload?.clientSecret,
          dataDir: hostDataDir,
        });
      },

      async clearOAuthConfig() {
        return accountService.clearOAuthConfig({ dataDir: hostDataDir });
      },

      async getActiveAccessToken(payload = {}) {
        return await accountService.getActiveAccessToken({
          forceRefresh: Boolean(payload?.forceRefresh),
          includeProject: payload?.includeProject !== false,
          dataDir: hostDataDir,
        });
      },
    },

    dispose() {
      accountService.closeActiveOAuthServer?.();
      hostContext?.log?.('Accounts backend disposed.');
    },
  };
}
