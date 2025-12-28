/**
 * Popup Script
 * 
 * RESPONSIBILITIES:
 * - Read and display current settings from storage
 * - Handle UI interactions (toggle, timer, whitelist)
 * - Update storage and communicate with background worker
 * 
 * WHY SEPARATE FROM BACKGROUND?
 * - Popup is ephemeral (closes when user clicks away)
 * - Background is persistent (handles blocking logic)
 * - Separation of concerns: UI vs logic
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

// =============================================================================
// DOM ELEMENTS
// =============================================================================

const elements = {
  focusToggle: document.getElementById('focusToggle'),
  statusText: document.getElementById('statusText'),
  timerDisplay: document.getElementById('timerDisplay'),
  timerInput: document.getElementById('timerInput'),
  startTimerBtn: document.getElementById('startTimerBtn'),
  stopTimerBtn: document.getElementById('stopTimerBtn'),
  domainInput: document.getElementById('domainInput'),
  addDomainBtn: document.getElementById('addDomainBtn'),
  whitelistDisplay: document.getElementById('whitelistDisplay'),
  blockedCount: document.getElementById('blockedCount')
};

// Timer interval reference for cleanup
let timerInterval = null;

// =============================================================================
// INITIALIZATION
// =============================================================================

/**
 * Initialize popup on load
 * WHY: Need to load current state from storage and set up UI
 */
document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  setupEventListeners();
  startTimerDisplayUpdate();
});

/**
 * Load settings from storage and update UI
 */
async function loadSettings() {
  const data = await chrome.storage.local.get(null);
  
  // Update toggle
  const focusModeEnabled = data[STORAGE_KEYS.FOCUS_MODE_ENABLED] ?? false;
  elements.focusToggle.checked = focusModeEnabled;
  updateStatusText(focusModeEnabled);
  
  // Update timer input with saved duration
  const timerDuration = data[STORAGE_KEYS.TIMER_DURATION] ?? 25;
  elements.timerInput.value = timerDuration;
  
  // Update timer display
  const timerEndTime = data[STORAGE_KEYS.TIMER_END_TIME];
  updateTimerDisplay(timerEndTime);
  updateTimerButtons(timerEndTime);
  
  // Update whitelist
  const whitelist = data[STORAGE_KEYS.WHITELIST] ?? [];
  renderWhitelist(whitelist);
  
  // Update stats
  const stats = data[STORAGE_KEYS.STATS] ?? { blockedCount: 0 };
  
  // Reset stats if it's a new day
  const today = new Date().toDateString();
  if (stats.lastResetDate !== today) {
    stats.blockedCount = 0;
    stats.lastResetDate = today;
    await chrome.storage.local.set({ [STORAGE_KEYS.STATS]: stats });
  }
  
  elements.blockedCount.textContent = stats.blockedCount;
}

// =============================================================================
// EVENT LISTENERS
// =============================================================================

/**
 * Set up all event listeners
 * WHY: Centralized setup makes code easier to understand and maintain
 */
function setupEventListeners() {
  // Focus Mode toggle
  elements.focusToggle.addEventListener('change', handleToggleChange);
  
  // Timer controls
  elements.startTimerBtn.addEventListener('click', handleStartTimer);
  elements.stopTimerBtn.addEventListener('click', handleStopTimer);
  elements.timerInput.addEventListener('change', handleTimerInputChange);
  
  // Whitelist controls
  elements.addDomainBtn.addEventListener('click', handleAddDomain);
  elements.domainInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') handleAddDomain();
  });
  
  // Listen for storage changes (e.g., timer expires)
  chrome.storage.onChanged.addListener(handleStorageChange);
}

/**
 * Handle Focus Mode toggle
 */
async function handleToggleChange(e) {
  const enabled = e.target.checked;
  
  await chrome.storage.local.set({
    [STORAGE_KEYS.FOCUS_MODE_ENABLED]: enabled
  });
  
  updateStatusText(enabled);
  
  // If disabling, also stop the timer
  if (!enabled) {
    await chrome.runtime.sendMessage({ type: 'STOP_TIMER' });
    updateTimerDisplay(null);
    updateTimerButtons(null);
  }
}

/**
 * Handle start timer button
 */
async function handleStartTimer() {
  const minutes = parseInt(elements.timerInput.value, 10);
  
  if (isNaN(minutes) || minutes < 1 || minutes > 120) {
    alert('Please enter a valid duration (1-120 minutes)');
    return;
  }
  
  // Save the duration preference
  await chrome.storage.local.set({
    [STORAGE_KEYS.TIMER_DURATION]: minutes
  });
  
  // Start timer via background
  await chrome.runtime.sendMessage({
    type: 'START_TIMER',
    minutes: minutes
  });
  
  // Update UI
  const endTime = Date.now() + (minutes * 60 * 1000);
  updateTimerDisplay(endTime);
  updateTimerButtons(endTime);
  
  // Also enable focus mode
  elements.focusToggle.checked = true;
  updateStatusText(true);
}

/**
 * Handle stop timer button
 */
async function handleStopTimer() {
  await chrome.runtime.sendMessage({ type: 'STOP_TIMER' });
  
  updateTimerDisplay(null);
  updateTimerButtons(null);
}

/**
 * Handle timer input change - save preference
 */
async function handleTimerInputChange() {
  const minutes = parseInt(elements.timerInput.value, 10);
  if (!isNaN(minutes) && minutes >= 1 && minutes <= 120) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.TIMER_DURATION]: minutes
    });
  }
}

/**
 * Handle add domain button
 */
async function handleAddDomain() {
  let domain = elements.domainInput.value.trim().toLowerCase();
  
  // Basic validation and cleanup
  if (!domain) return;
  
  // Remove protocol if present
  domain = domain.replace(/^(https?:\/\/)?(www\.)?/, '');
  // Remove trailing slashes and paths
  domain = domain.split('/')[0];
  
  // Basic domain validation
  if (!domain.includes('.') || domain.length < 4) {
    alert('Please enter a valid domain (e.g., example.com)');
    return;
  }
  
  // Get current whitelist
  const data = await chrome.storage.local.get(STORAGE_KEYS.WHITELIST);
  const whitelist = data[STORAGE_KEYS.WHITELIST] ?? [];
  
  // Check if already exists
  if (whitelist.includes(domain)) {
    alert('This domain is already in your whitelist');
    return;
  }
  
  // Add to whitelist
  whitelist.push(domain);
  await chrome.storage.local.set({ [STORAGE_KEYS.WHITELIST]: whitelist });
  
  // Update UI
  renderWhitelist(whitelist);
  elements.domainInput.value = '';
}

/**
 * Handle remove domain
 * WHY: Event delegation - handles clicks on dynamically created buttons
 */
async function handleRemoveDomain(domain) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.WHITELIST);
  let whitelist = data[STORAGE_KEYS.WHITELIST] ?? [];
  
  // Remove domain
  whitelist = whitelist.filter(d => d !== domain);
  await chrome.storage.local.set({ [STORAGE_KEYS.WHITELIST]: whitelist });
  
  // Update UI
  renderWhitelist(whitelist);
}

/**
 * Handle storage changes from background or other sources
 * WHY: Keep popup UI in sync with actual state
 */
function handleStorageChange(changes, area) {
  if (area !== 'local') return;
  
  if (changes[STORAGE_KEYS.FOCUS_MODE_ENABLED]) {
    const enabled = changes[STORAGE_KEYS.FOCUS_MODE_ENABLED].newValue;
    elements.focusToggle.checked = enabled;
    updateStatusText(enabled);
  }
  
  if (changes[STORAGE_KEYS.TIMER_END_TIME]) {
    const endTime = changes[STORAGE_KEYS.TIMER_END_TIME].newValue;
    updateTimerDisplay(endTime);
    updateTimerButtons(endTime);
  }
  
  if (changes[STORAGE_KEYS.STATS]) {
    const stats = changes[STORAGE_KEYS.STATS].newValue;
    elements.blockedCount.textContent = stats?.blockedCount ?? 0;
  }
}

// =============================================================================
// UI UPDATE FUNCTIONS
// =============================================================================

/**
 * Update status text based on Focus Mode state
 */
function updateStatusText(enabled) {
  elements.statusText.textContent = enabled ? 'Active - Stay focused! 💪' : 'Off';
  elements.statusText.classList.toggle('active', enabled);
}

/**
 * Update timer display
 */
function updateTimerDisplay(endTime) {
  if (!endTime || endTime <= Date.now()) {
    elements.timerDisplay.textContent = '--:--';
    elements.timerDisplay.classList.remove('active');
    return;
  }
  
  const remaining = Math.max(0, endTime - Date.now());
  const minutes = Math.floor(remaining / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000);
  
  elements.timerDisplay.textContent = 
    `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  elements.timerDisplay.classList.add('active');
}

/**
 * Update timer button states
 */
function updateTimerButtons(endTime) {
  const timerActive = endTime && endTime > Date.now();
  
  elements.startTimerBtn.disabled = timerActive;
  elements.stopTimerBtn.disabled = !timerActive;
  elements.timerInput.disabled = timerActive;
}

/**
 * Render whitelist to UI
 */
function renderWhitelist(whitelist) {
  elements.whitelistDisplay.innerHTML = '';
  
  whitelist.forEach(domain => {
    const li = document.createElement('li');
    
    const domainSpan = document.createElement('span');
    domainSpan.className = 'domain-name';
    domainSpan.textContent = domain;
    
    const removeBtn = document.createElement('button');
    removeBtn.className = 'remove-btn';
    removeBtn.textContent = '×';
    removeBtn.title = 'Remove domain';
    removeBtn.addEventListener('click', () => handleRemoveDomain(domain));
    
    li.appendChild(domainSpan);
    li.appendChild(removeBtn);
    elements.whitelistDisplay.appendChild(li);
  });
}

/**
 * Start interval to update timer display every second
 * WHY: Timer needs real-time updates while popup is open
 */
function startTimerDisplayUpdate() {
  // Clear any existing interval
  if (timerInterval) clearInterval(timerInterval);
  
  // Update every second
  timerInterval = setInterval(async () => {
    const data = await chrome.storage.local.get(STORAGE_KEYS.TIMER_END_TIME);
    const endTime = data[STORAGE_KEYS.TIMER_END_TIME];
    
    updateTimerDisplay(endTime);
    
    // Check if timer just expired
    if (endTime && endTime <= Date.now()) {
      updateTimerButtons(null);
    }
  }, 1000);
}
