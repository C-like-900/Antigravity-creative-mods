/**
 * Antigravity Creative Mod (tokens) — Node.js RPC-бэкенд мода.
 *
 * Экспортирует createBackend(hostContext) для платформы Antigravity Creative.
 * Обрабатывает RPC-вызовы из renderer.js (getAnalytics, syncActiveAccount, savePreferences,
 * getPreferences) и интегрируется с модом Accounts через hostContext.mods.call('accounts', 'getDashboard'),
 * не дублируя его хранилище и OAuth-логику.
 */

// Пробрасываем query-параметр cacheBust при динамическом импорте, чтобы hot-reload
// обновлял не только backend.mjs, но и все подмодули аналитики без перезапуска хоста.
const cacheBust = new URL(import.meta.url).search || '';
const analyticsModule = await import(`./analytics.mjs${cacheBust}`);
const accountTracker = await import(`./account-tracker.mjs${cacheBust}`);

// ============================================================================
// 1. Константы интеграции с модом Accounts
// ============================================================================

const ACCOUNTS_MOD_ID = 'accounts';
const ACCOUNTS_INITIAL_SYNC_DELAY_MS = 2_500;
const ACCOUNTS_POLL_INTERVAL_MS = 60_000;

// ============================================================================
// 2. Фабрика бэкенда для Antigravity Creative Host
// ============================================================================

/**
 * Создаёт RPC-обработчики мода Token Usage, привязывает их к каталогу данных хоста
 * и запускает тихую синхронизацию таймлайна аккаунтов (только пока активен мод Accounts).
 */
export function createBackend(hostContext) {
  const hostDataDir = hostContext?.dataDir;

  // Запоминаем последний живой email, полученный от renderer.js из Redux-состояния окна.
  let lastKnownLiveEmail = '';
  let initialSyncTimer = null;
  let pollTimer = null;

  /**
   * Запрашивает актуальный список аккаунтов и активный профиль у мода Accounts через hostContext.mods.
   * Возвращает null-состояние, если Accounts выключен, не установлен или временно недоступен.
   */
  async function resolveAccountsContext(liveEmailOverride = '') {
    const isAccountsModActive = Boolean(hostContext?.mods?.isActive?.(ACCOUNTS_MOD_ID));
    const modSettings = hostContext?.getSettings?.() || {};
    const isSplitEnabled = modSettings.splitByAccount !== false;

    if (!isAccountsModActive) {
      return {
        isAccountsModActive: false,
        isSplitEnabled: false,
        timeline: null,
        accountsMetaMap: new Map(),
        currentAccountEmail: null,
      };
    }

    const effectiveLiveEmail =
      accountTracker.normalizeAccountEmail(liveEmailOverride) || lastKnownLiveEmail;
    if (effectiveLiveEmail) {
      lastKnownLiveEmail = effectiveLiveEmail;
    }

    let accountsDashboard = null;
    try {
      accountsDashboard = await hostContext.mods.call(ACCOUNTS_MOD_ID, 'getDashboard', {
        platform: 'antigravity',
      });
    } catch {
      // Если бэкенд Accounts ещё инициализируется или временно недоступен, работаем по локальному таймлайну.
      accountsDashboard = null;
    }

    const timeline = accountTracker.syncAccountTimeline({
      hostDataDir,
      accountsDashboard,
      liveActiveEmail: effectiveLiveEmail,
    });
    const accountsMetaMap = accountTracker.buildAccountsMetaMap(accountsDashboard, effectiveLiveEmail);
    const currentAccountEmail =
      effectiveLiveEmail ||
      accountTracker.normalizeAccountEmail(accountsDashboard?.currentAccountEmail) ||
      null;

    return {
      isAccountsModActive: true,
      isSplitEnabled,
      timeline,
      accountsMetaMap,
      currentAccountEmail,
    };
  }

  /**
   * Тихо фиксирует текущее состояние аккаунта в журнале account-timeline.json,
   * чтобы переключения в Accounts отслеживались даже без открытой вкладки Tokens.
   */
  async function runBackgroundAccountSync() {
    if (!hostContext?.mods?.isActive?.(ACCOUNTS_MOD_ID)) {
      return;
    }
    try {
      await resolveAccountsContext('');
    } catch {
      // Фоновая синхронизация носит вспомогательный характер и не должна шуметь ошибками.
    }
  }

  // Отложенный старт после createBackend(), чтобы избежать гонки при параллельной загрузке бэкендов.
  initialSyncTimer = setTimeout(() => {
    initialSyncTimer = null;
    void runBackgroundAccountSync();
  }, ACCOUNTS_INITIAL_SYNC_DELAY_MS);
  initialSyncTimer.unref?.();

  pollTimer = setInterval(() => {
    void runBackgroundAccountSync();
  }, ACCOUNTS_POLL_INTERVAL_MS);
  pollTimer.unref?.();

  return {
    methods: {
      /**
       * Возвращает агрегированную статистику токенов по выбранным фильтрам, аккаунту и временному окну.
       */
      async getAnalytics(payload = {}) {
        const accountsContext = await resolveAccountsContext(payload?.activeAccountEmail || '');

        return analyticsModule.getTokenAnalytics({
          range: payload?.range,
          groupBy: payload?.groupBy,
          model: payload?.model,
          workspace: payload?.workspace,
          account: payload?.account,
          selectedBucket: payload?.selectedBucket || null,
          selectedUnit: payload?.selectedUnit,
          utcOffsetMinutes: payload?.utcOffsetMinutes,
          forceRescan: Boolean(payload?.forceRescan),
          dataDir: hostDataDir,
          accountsContext,
        });
      },

      /**
       * Фиксирует текущий активный email из Redux-состояния окна Antigravity в журнале переключений.
       */
      async syncActiveAccount(payload = {}) {
        const normalizedEmail = accountTracker.normalizeAccountEmail(payload?.email || '');
        if (normalizedEmail) {
          lastKnownLiveEmail = normalizedEmail;
        }
        const accountsContext = await resolveAccountsContext(normalizedEmail);
        return {
          ok: true,
          active: accountsContext.isAccountsModActive,
          currentAccountEmail: accountsContext.currentAccountEmail,
          segmentsCount: accountsContext.timeline?.segments?.length || 0,
        };
      },

      /**
       * Сохраняет пользовательские предпочтения UI (тема, цвета, язык, шаг и тип графика).
       */
      async savePreferences(patch = {}) {
        return analyticsModule.saveUiPreferences(patch || {}, hostDataDir);
      },

      /**
       * Читает текущие сохранённые предпочтения UI с диска.
       */
      async getPreferences() {
        return analyticsModule.readUiPreferences(hostDataDir);
      },
    },

    /**
     * Останавливает фоновые таймеры и очищает кэши при выгрузке или перезагрузке мода.
     */
    dispose() {
      if (initialSyncTimer) {
        clearTimeout(initialSyncTimer);
        initialSyncTimer = null;
      }
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      analyticsModule.clearAnalyticsCaches?.();
      hostContext?.log?.('Token Usage backend disposed.');
    },
  };
}
