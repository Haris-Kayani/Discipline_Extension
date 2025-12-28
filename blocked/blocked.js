/**
 * Blocked Page Script
 * 
 * RESPONSIBILITIES:
 * - Display blocked URL from query params
 * - Show remaining timer (if active)
 * - Handle navigation back
 * - Display motivational quotes
 * 
 * WHY A CUSTOM BLOCK PAGE?
 * - Better UX than just closing tab
 * - Shows remaining time to encourage patience
 * - Provides escape routes (go back, modify settings)
 * - Motivational element helps maintain focus
 */

// =============================================================================
// CONSTANTS
// =============================================================================

const STORAGE_KEYS = {
  TIMER_END_TIME: 'timerEndTime'
};

// Motivational quotes to display randomly
const QUOTES = [
  { text: "The secret of getting ahead is getting started.", author: "Mark Twain" },
  { text: "Focus on being productive instead of busy.", author: "Tim Ferriss" },
  { text: "It's not that I'm so smart, it's just that I stay with problems longer.", author: "Albert Einstein" },
  { text: "The successful warrior is the average man, with laser-like focus.", author: "Bruce Lee" },
  { text: "Concentrate all your thoughts upon the work at hand.", author: "Alexander Graham Bell" },
  { text: "Where focus goes, energy flows.", author: "Tony Robbins" },
  { text: "Starve your distractions, feed your focus.", author: "Unknown" },
  { text: "Do what you have to do until you can do what you want to do.", author: "Oprah Winfrey" },
  { text: "The only way to do great work is to love what you do.", author: "Steve Jobs" },
  { text: "Your focus determines your reality.", author: "Qui-Gon Jinn" }
];

// =============================================================================
// DOM ELEMENTS
// =============================================================================

const elements = {
  blockedDomain: document.getElementById('blockedDomain'),
  timerDisplay: document.getElementById('timerDisplay'),
  quoteText: document.getElementById('quoteText'),
  goBackBtn: document.getElementById('goBackBtn'),
  openPopupBtn: document.getElementById('openPopupBtn')
};

// Timer interval reference
let timerInterval = null;

// =============================================================================
// INITIALIZATION
// =============================================================================

document.addEventListener('DOMContentLoaded', () => {
  displayBlockedUrl();
  displayRandomQuote();
  startTimerUpdate();
  setupEventListeners();
});

// =============================================================================
// FUNCTIONS
// =============================================================================

/**
 * Extract and display the blocked URL from query params
 * WHY: Shows user exactly what was blocked
 */
function displayBlockedUrl() {
  const params = new URLSearchParams(window.location.search);
  const blockedUrl = params.get('url');
  
  if (blockedUrl) {
    try {
      const url = new URL(blockedUrl);
      elements.blockedDomain.textContent = url.hostname;
    } catch {
      elements.blockedDomain.textContent = blockedUrl;
    }
  } else {
    elements.blockedDomain.textContent = 'Unknown site';
  }
}

/**
 * Display a random motivational quote
 * WHY: Adds encouragement, makes block page feel less punishing
 */
function displayRandomQuote() {
  const randomIndex = Math.floor(Math.random() * QUOTES.length);
  const quote = QUOTES[randomIndex];
  
  elements.quoteText.innerHTML = `"${quote.text}"`;
  
  // Find and update the author element
  const quoteAuthor = document.querySelector('.quote-author');
  if (quoteAuthor) {
    quoteAuthor.textContent = `— ${quote.author}`;
  }
}

/**
 * Update the timer display
 */
function updateTimerDisplay(endTime) {
  if (!endTime || endTime <= Date.now()) {
    elements.timerDisplay.textContent = 'No timer active';
    elements.timerDisplay.classList.add('no-timer');
    return;
  }
  
  elements.timerDisplay.classList.remove('no-timer');
  
  const remaining = Math.max(0, endTime - Date.now());
  const minutes = Math.floor(remaining / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000);
  
  elements.timerDisplay.textContent = 
    `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

/**
 * Start interval to update timer every second
 */
function startTimerUpdate() {
  // Initial update
  chrome.storage.local.get(STORAGE_KEYS.TIMER_END_TIME, (data) => {
    updateTimerDisplay(data[STORAGE_KEYS.TIMER_END_TIME]);
  });
  
  // Update every second
  timerInterval = setInterval(() => {
    chrome.storage.local.get(STORAGE_KEYS.TIMER_END_TIME, (data) => {
      updateTimerDisplay(data[STORAGE_KEYS.TIMER_END_TIME]);
    });
  }, 1000);
}

/**
 * Set up event listeners for buttons
 */
function setupEventListeners() {
  // Go back button
  elements.goBackBtn.addEventListener('click', () => {
    // Try to go back in history, or close the tab
    if (window.history.length > 1) {
      window.history.back();
    } else {
      // If no history, navigate to a safe page
      window.location.href = 'https://www.google.com';
    }
  });
  
  // Open popup button - inform user how to open extension
  elements.openPopupBtn.addEventListener('click', () => {
    // Can't programmatically open popup, so show instructions
    alert(
      'Click the puzzle piece icon (🧩) in your browser toolbar, ' +
      'then click "Focus Mode" to open the extension popup.\n\n' +
      'From there, you can disable Focus Mode or add this site to your whitelist.'
    );
  });
}

// Cleanup interval when page is closed
window.addEventListener('beforeunload', () => {
  if (timerInterval) {
    clearInterval(timerInterval);
  }
});
