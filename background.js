/**
 * Background Service Worker
 * 
 * RESPONSIBILITIES:
 * - Monitor tab creation, updates, and navigation
 * - Check URLs against whitelist when Focus Mode is ON
 * - Redirect blocked sites to blocked.html
 * - Manage Pomodoro timer via chrome.alarms
 * - Initialize default settings on install
 * 
 * WHY SERVICE WORKER?
 * Manifest V3 requires service workers instead of persistent background pages.
 * Service workers can be terminated when idle, so we use chrome.alarms for timers
 * and chrome.storage for state (both survive worker restarts).
 */

// =============================================================================
// CONSTANTS
// =============================================================================

const STORAGE_KEYS = {
  FOCUS_MODE_ENABLED: 'focusModeEnabled',
  WHITELIST: 'whitelist',
  TIMER_END_TIME: 'timerEndTime',
  TIMER_DURATION: 'timerDuration',
  STATS: 'stats'
};

const ALARM_NAME = 'focusModeTimer';

// Default whitelist - common learning/productivity sites
const DEFAULT_WHITELIST = [
  'scrimba.com',
  'github.com',
  'stackoverflow.com',
  'developer.mozilla.org',
  'docs.google.com',
  'notion.so'
];

const DEFAULT_SETTINGS = {
  [STORAGE_KEYS.FOCUS_MODE_ENABLED]: false,
  [STORAGE_KEYS.WHITELIST]: DEFAULT_WHITELIST,
  [STORAGE_KEYS.TIMER_END_TIME]: null,
  [STORAGE_KEYS.TIMER_DURATION]: 25, // Default Pomodoro: 25 minutes
  [STORAGE_KEYS.STATS]: {
    blockedCount: 0,
    focusedMinutes: 0,
    lastResetDate: new Date().toDateString()
  }
};

// =============================================================================
// INITIALIZATION
// =============================================================================

/**
 * Initialize default settings on extension install
 * WHY: Ensures consistent state from first use
 */
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    await chrome.storage.local.set(DEFAULT_SETTINGS);
    console.log('[Focus Mode] Extension installed, default settings initialized');
  }
});

// =============================================================================
// STORAGE HELPERS
// =============================================================================

/**
 * Get current settings from storage
 * WHY: Centralizes storage access, makes code more readable
 */
async function getSettings() {
  const data = await chrome.storage.local.get(null);
  return {
    focusModeEnabled: data[STORAGE_KEYS.FOCUS_MODE_ENABLED] ?? false,
    whitelist: data[STORAGE_KEYS.WHITELIST] ?? DEFAULT_WHITELIST,
    timerEndTime: data[STORAGE_KEYS.TIMER_END_TIME] ?? null,
    timerDuration: data[STORAGE_KEYS.TIMER_DURATION] ?? 25,
    stats: data[STORAGE_KEYS.STATS] ?? DEFAULT_SETTINGS[STORAGE_KEYS.STATS]
  };
}

/**
 * Extract domain from URL
 * WHY: Whitelist is domain-based for simplicity
 * 
 * @param {string} url - Full URL
 * @returns {string|null} - Domain or null if invalid
 */
function extractDomain(url) {
  try {
    const urlObj = new URL(url);
    // Return hostname without 'www.' prefix for consistent matching
    return urlObj.hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * Check if a URL is allowed based on whitelist
 * WHY: Core blocking logic - determines if site should be blocked
 * 
 * @param {string} url - URL to check
 * @param {string[]} whitelist - Array of allowed domains
 * @returns {boolean} - True if allowed, false if should block
 */
function isUrlAllowed(url, whitelist) {
  // Always allow extension pages and browser internal pages
  if (url.startsWith('chrome://') || 
      url.startsWith('chrome-extension://') ||
      url.startsWith('about:') ||
      url.startsWith('edge://') ||
      url.startsWith('file://')) {
    return true;
  }
  
  const domain = extractDomain(url);
  if (!domain) return true; // Can't parse = allow (safety)
  
  // Check if domain matches any whitelist entry
  // Supports both exact match and subdomain match
  return whitelist.some(allowedDomain => {
    return domain === allowedDomain || domain.endsWith('.' + allowedDomain);
  });
}

/**
 * Get the URL for the blocked page with query params
 * WHY: Passes info to blocked page so it can display useful message
 */
function getBlockedPageUrl(blockedUrl) {
  const blockedPage = chrome.runtime.getURL('blocked/blocked.html');
  const params = new URLSearchParams({ url: blockedUrl });
  return `${blockedPage}?${params.toString()}`;
}

// =============================================================================
// TAB BLOCKING LOGIC
// =============================================================================

/**
 * Check and block a tab if necessary
 * WHY: Central function called by all navigation listeners
 * 
 * @param {number} tabId - Tab ID to check
 * @param {string} url - URL being navigated to
 */
async function checkAndBlockTab(tabId, url) {
  const settings = await getSettings();
  
  // Skip if Focus Mode is OFF
  if (!settings.focusModeEnabled) return;
  
  // Skip if URL is allowed
  if (isUrlAllowed(url, settings.whitelist)) return;
  
  // Block: Redirect to blocked page
  console.log(`[Focus Mode] Blocking: ${url}`);
  
  try {
    await chrome.tabs.update(tabId, { url: getBlockedPageUrl(url) });
    
    // Update stats
    const newStats = {
      ...settings.stats,
      blockedCount: settings.stats.blockedCount + 1
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.STATS]: newStats });
  } catch (error) {
    // Tab might have been closed already
    console.log('[Focus Mode] Could not redirect tab:', error.message);
  }
}

// =============================================================================
// NAVIGATION LISTENERS
// =============================================================================

/**
 * Listen for navigation events BEFORE the page loads
 * WHY: onBeforeNavigate fires early, allowing us to redirect before content loads
 * This provides better UX than waiting for page to load
 */
chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
  // Only handle main frame (not iframes)
  if (details.frameId !== 0) return;
  
  await checkAndBlockTab(details.tabId, details.url);
});

/**
 * Listen for completed navigations as backup
 * WHY: Some navigations might slip through onBeforeNavigate
 * (e.g., redirects, SPA navigation)
 */
chrome.webNavigation.onCompleted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  
  await checkAndBlockTab(details.tabId, details.url);
});

/**
 * Listen for tab URL changes
 * WHY: Catches cases where tab URL changes without full navigation
 * (e.g., pushState in SPAs)
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Only act on URL changes
  if (!changeInfo.url) return;
  
  await checkAndBlockTab(tabId, changeInfo.url);
});

// =============================================================================
// TIMER LOGIC (POMODORO)
// =============================================================================

/**
 * Handle alarm events (timer completion)
 * WHY: chrome.alarms survives service worker restarts, ensuring timer works reliably
 */
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    console.log('[Focus Mode] Timer completed, disabling Focus Mode');
    
    // Disable Focus Mode
    await chrome.storage.local.set({
      [STORAGE_KEYS.FOCUS_MODE_ENABLED]: false,
      [STORAGE_KEYS.TIMER_END_TIME]: null
    });
    
    // Notify user (optional: could show notification here)
  }
});

/**
 * Start a focus timer
 * WHY: Called from popup when user starts a session
 * 
 * @param {number} minutes - Duration in minutes
 */
async function startTimer(minutes) {
  const endTime = Date.now() + (minutes * 60 * 1000);
  
  // Save end time to storage (persists across restarts)
  await chrome.storage.local.set({
    [STORAGE_KEYS.TIMER_END_TIME]: endTime,
    [STORAGE_KEYS.FOCUS_MODE_ENABLED]: true
  });
  
  // Create alarm
  await chrome.alarms.create(ALARM_NAME, {
    when: endTime
  });
  
  console.log(`[Focus Mode] Timer started for ${minutes} minutes`);
}

/**
 * Stop the focus timer
 * WHY: Called when user manually stops timer
 */
async function stopTimer() {
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.storage.local.set({
    [STORAGE_KEYS.TIMER_END_TIME]: null
  });
  
  console.log('[Focus Mode] Timer stopped');
}

// =============================================================================
// MESSAGE HANDLING
// =============================================================================

/**
 * Handle messages from popup
 * WHY: Popup can't directly call background functions, needs message passing
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message.type) {
      case 'START_TIMER':
        await startTimer(message.minutes);
        sendResponse({ success: true });
        break;
        
      case 'STOP_TIMER':
        await stopTimer();
        sendResponse({ success: true });
        break;
        
      case 'GET_SETTINGS':
        const settings = await getSettings();
        sendResponse(settings);
        break;
        
      default:
        sendResponse({ error: 'Unknown message type' });
    }
  })();
  
  // Return true to indicate async response
  return true;
});

// =============================================================================
// STARTUP CHECK
// =============================================================================

/**
 * On service worker startup, restore timer if needed
 * WHY: Service worker can restart, need to re-register alarm if timer was active
 */
(async function restoreTimerOnStartup() {
  const settings = await getSettings();
  
  if (settings.timerEndTime && settings.timerEndTime > Date.now()) {
    // Timer still active, ensure alarm exists
    const alarm = await chrome.alarms.get(ALARM_NAME);
    if (!alarm) {
      await chrome.alarms.create(ALARM_NAME, {
        when: settings.timerEndTime
      });
      console.log('[Focus Mode] Timer alarm restored on startup');
    }
  } else if (settings.timerEndTime && settings.timerEndTime <= Date.now()) {
    // Timer expired while worker was inactive, disable focus mode
    await chrome.storage.local.set({
      [STORAGE_KEYS.FOCUS_MODE_ENABLED]: false,
      [STORAGE_KEYS.TIMER_END_TIME]: null
    });
    console.log('[Focus Mode] Expired timer cleared on startup');
  }
})();
