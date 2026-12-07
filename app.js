/**
 * Zaylo - Core Application Utilities
 * Theme management, toasts, modals, and shared helpers
 * Version: 1.0.0
 */

// ============================================
// PWA Viewport Height Fix
// ============================================
const setAppHeight = () => {
  // Prefer visualViewport (accurate when mobile keyboard is open/closed)
  const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty('--app-height', `${height}px`);
};
window.addEventListener('resize', setAppHeight);
window.addEventListener('orientationchange', () => { setTimeout(setAppHeight, 100); });

// visualViewport fires resize events when the on-screen keyboard opens/closes,
// which window.resize does NOT do on iOS Safari. This keeps modals and inputs
// visible above the keyboard instead of being hidden behind it.
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', setAppHeight);
  window.visualViewport.addEventListener('scroll', setAppHeight);
}
setAppHeight();

// Prevent splash flash on internal routing
window.addEventListener('load', () => {
    sessionStorage.setItem('zaylo-session-active', 'true');
});

// ============================================
// Performance: Pause Decorative Animations When Hidden
// ============================================
document.addEventListener('visibilitychange', () => {
  const app = document.querySelector('.app');
  if (app) {
    app.classList.toggle('page-hidden', document.hidden);
  }
});

// ============================================
// Global Error Handler - Production Safety Net
// ============================================

window.addEventListener('error', (event) => {
  if (typeof originalConsole !== 'undefined') {
    originalConsole.error('[Zaylo] Uncaught error:', event.message, event.filename, event.lineno);
  }
});

window.addEventListener('unhandledrejection', (event) => {
  if (typeof originalConsole !== 'undefined') {
    originalConsole.error('[Zaylo] Unhandled promise rejection:', event.reason);
  }
  // Prevent browser default rejection logging noise
  event.preventDefault();
});

// ============================================
// Production Debug Logging System
// Enable debug mode: localStorage.setItem('DEBUG', 'true'); location.reload();
// Disable debug mode: localStorage.removeItem('DEBUG'); location.reload();
// ============================================

const DEBUG = localStorage.getItem('DEBUG') === 'true';

// Store original console methods
const originalConsole = {
  log: console.log.bind(console),
  debug: console.debug.bind(console),
  warn: console.warn.bind(console),
  info: console.info.bind(console),
  error: console.error.bind(console)
};

// In production mode, suppress verbose logging unless DEBUG is enabled
if (!DEBUG) {
  // Suppress regular logs and debug output
  console.log = () => { };
  console.debug = () => { };

  // Keep warnings for important issues, but filter out MQTT noise
  console.warn = (...args) => {
    const msg = args[0]?.toString() || '';
    // Always show critical warnings
    if (msg.includes('⚠') || msg.includes('CRITICAL') || msg.includes('ERROR')) {
      originalConsole.warn(...args);
    }
  };

  // Always show errors - they're critical
  // console.error remains unchanged

  // Info is for important production events
  console.info = originalConsole.info;
}

// Expose debug mode flag and restore function globally
window.DEBUG = DEBUG;
window.enableDebug = () => {
  localStorage.setItem('DEBUG', 'true');
  location.reload();
};
window.disableDebug = () => {
  localStorage.removeItem('DEBUG');
  location.reload();
};

window.resetApp = () => {
  if (confirm('REALLY CLEAR EVERYTHING? All saved devices and theme settings will be lost.')) {
    localStorage.clear();
    location.reload();
  }
};

// Log startup mode (this will show even if DEBUG is false because we use original)
originalConsole.info(`[Zaylo] v1.0.0 | Debug: ${DEBUG ? 'ON' : 'OFF'} | Use enableDebug()/disableDebug() to toggle`);

// ============================================
// Theme Management
// ============================================

const Theme = {
  STORAGE_KEY: 'zaylo-theme',

  init() {
    const saved = localStorage.getItem(this.STORAGE_KEY);
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (prefersDark ? 'dark' : 'light');
    this.set(theme, false);

    // Listen for system theme changes
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (!localStorage.getItem(this.STORAGE_KEY)) {
        this.set(e.matches ? 'dark' : 'light', false);
      }
    });
  },

  get() {
    return document.documentElement.getAttribute('data-theme') || 'dark';
  },

  set(theme, save = true) {
    document.documentElement.setAttribute('data-theme', theme);
    if (save) {
      localStorage.setItem(this.STORAGE_KEY, theme);
    }
    // Update theme-color meta tags for browser chrome
    // Both media-qualified tags must be updated so the active one reflects the user's choice
    const darkMeta = document.querySelector('meta[name="theme-color"][media*="dark"]');
    const lightMeta = document.querySelector('meta[name="theme-color"][media*="light"]');
    const color = theme === 'light' ? '#f3f3f5' : theme === 'oled' ? '#000000' : '#0b0b0d';
    if (darkMeta) darkMeta.content = color;
    if (lightMeta) lightMeta.content = color;
    // Dispatch event for components that need to react
    window.dispatchEvent(new CustomEvent('themechange', { detail: { theme } }));
  },

  toggle(originEvent) {
    const current = this.get();
    // Toggle between dark and light. If currently OLED, go to light.
    const next = (current === 'dark' || current === 'oled') ? 'light' : 'dark';
    this.transitionTo(next, originEvent);
    return next;
  },

  /**
   * Switch theme with a circular reveal that grows from the tapped control
   * (View Transitions). Falls back to an instant switch when unsupported or
   * when the user prefers reduced motion.
   */
  transitionTo(theme, originEvent) {
    const root = document.documentElement;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Hidden pages never render, so a view transition would hold the change back.
    if (!document.startViewTransition || reduce || document.visibilityState !== 'visible') {
      this.set(theme);
      return;
    }
    const target = originEvent && originEvent.currentTarget instanceof Element ? originEvent.currentTarget : null;
    let x = null;
    let y = null;
    if (target) {
      const r = target.getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top + r.height / 2;
    } else if (this._lastPointer && performance.now() - this._lastPointer.t < 1500) {
      ({ x, y } = this._lastPointer);
    }
    if (x !== null) {
      root.style.setProperty('--z-vt-x', `${Math.round(x)}px`);
      root.style.setProperty('--z-vt-y', `${Math.round(y)}px`);
    }
    root.classList.add('z-theme-switching');
    const done = () => root.classList.remove('z-theme-switching');
    // Hidden/background tabs can stall a transition; never leave the class behind.
    const safety = setTimeout(done, 1200);
    const vt = document.startViewTransition(() => this.set(theme));
    // A skipped transition (another one started, page hidden) still applies
    // the theme; its promises reject, which is expected — don't surface them.
    vt.ready.catch(() => {});
    vt.updateCallbackDone.catch(() => this.set(theme));
    vt.finished.catch(() => {}).finally(() => { clearTimeout(safety); done(); });
  },

  isOled() {
    return this.get() === 'oled';
  }
};

// ============================================
// Icons — one stroke icon set for the whole app
// ============================================
// Every page loads app.js, so UI code can call ZIcons.svg('name'). Emoji used
// as icons in older templates are swapped for these at render time (see the
// normaliser below) so the product never mixes emoji with line icons.
const ZIcons = {
  paths: {
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
    'x-circle': '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/>',
    zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
    loader: '<path d="M21 12a9 9 0 1 1-6.22-8.56"/>',
    star: '<path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>',
    bed: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
    shuffle: '<path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.97a4 4 0 0 0 3.3-1.7l5.45-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.97a4 4 0 0 1 3.3 1.7l.5.8"/><path d="M22 18h-5.92a4 4 0 0 1-3.3-1.7l-.5-.8"/>',
    'trend-down': '<path d="m22 17-8.5-8.5-5 5L2 7"/><path d="M16 17h6v-6"/>',
    'trend-up': '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
    home: '<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
    'map-pin': '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    map: '<path d="M14.1 6.1 9.9 3.9a2 2 0 0 0-1.8 0L3.6 6.2A1 1 0 0 0 3 7.1v12.3a1 1 0 0 0 1.4.9l3.7-1.9a2 2 0 0 1 1.8 0l4.2 2.2a2 2 0 0 0 1.8 0l4.5-2.3a1 1 0 0 0 .6-.9V5.1a1 1 0 0 0-1.4-.9l-3.7 1.9a2 2 0 0 1-1.8 0Z"/><path d="M15 6v15"/><path d="M9 3v15"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.86a10 10 0 0 1 14 0"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
    radio: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
    puzzle: '<path d="M15.39 4.39a1 1 0 0 0 1.68-.47 2.5 2.5 0 1 1 3.01 3.01 1 1 0 0 0-.47 1.68l1.68 1.68a2.4 2.4 0 0 1 0 3.42l-1.6 1.6a1 1 0 0 1-1.68-.47 2.5 2.5 0 1 0-3.01 3.01 1 1 0 0 1 .47 1.68l-1.6 1.6a2.4 2.4 0 0 1-3.42 0l-1.68-1.68a1 1 0 0 0-1.68.47 2.5 2.5 0 1 1-3.01-3.01 1 1 0 0 0 .47-1.68L1.4 13.7a2.4 2.4 0 0 1 0-3.42l1.6-1.6a1 1 0 0 1 1.68.47 2.5 2.5 0 1 0 3.01-3.01 1 1 0 0 1-.47-1.68l1.6-1.6a2.4 2.4 0 0 1 3.42 0z"/>',
    thermometer: '<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>',
    bug: '<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3 3 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6 13H2"/><path d="M22 13h-4"/>',
    cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
    plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    cog: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    ruler: '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/><path d="m17.5 15.5 2-2"/>',
    memory: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    dot: '<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    sunrise: '<path d="M12 2v8"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/>',
    eye: '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
    'eye-off': '<path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="m2 2 20 20"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 8.7 5 8.7-5"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
    gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>'
  },

  svg(name, size = 18, extraClass = '') {
    const body = this.paths[name] || this.paths.info;
    return `<svg class="z-icon ${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  },

  EMOJI: {
    '🏃': 'activity', '🧘': 'user', '⚡': 'zap', '🌙': 'moon', '💤': 'moon', '✨': 'sparkles',
    '✅': 'check-circle', '✔️': 'check', '✔': 'check', '✓': 'check', '❌': 'x-circle', '✕': 'x', '✗': 'x', '✖️': 'x',
    '⚠️': 'alert', '⚠': 'alert', '🚨': 'alert', '🌀': 'loader', '🌟': 'star', '⭐': 'star', '🛏️': 'bed', '🛏': 'bed',
    '🔀': 'shuffle', '📉': 'trend-down', '📈': 'trend-up', '📅': 'calendar', '🎯': 'target', '🦉': 'moon',
    '🔄': 'refresh', '🏠': 'home', '🏡': 'home', '📍': 'map-pin', '🗺️': 'map', '🗺': 'map', '🔍': 'search',
    '📶': 'wifi', '🌐': 'globe', '📡': 'radio', '🧩': 'puzzle', '🔥': 'thermometer', '🐞': 'bug',
    '☁️': 'cloud', '🔌': 'plug', '⚙️': 'cog', '📐': 'ruler', 'ℹ️': 'info', 'ℹ': 'info', '🔴': 'dot', '🟢': 'dot',
    '💡': 'zap', '🔋': 'zap', '⏰': 'clock', '⏱️': 'clock', '🕐': 'clock', '⏳': 'loader',
    '👁️': 'eye', '👁': 'eye', '🙈': 'eye-off', '🌅': 'sunrise', '🌄': 'sunrise', '🌇': 'sunrise', '🐦': 'sunrise',
    '☀️': 'sun', '☀': 'sun', '🌡️': 'thermometer', '🌡': 'thermometer', '🔧': 'wrench', '📌': 'map-pin',
    '🤫': 'moon', '😴': 'moon', '🐢': 'gauge', '🏎️': 'zap', '🏎': 'zap', '📦': 'package', '📥': 'download',
    '🖐️': 'hand', '🖐': 'hand', '👤': 'user'
  },
  _re: null,

  get emojiPattern() {
    if (!this._re) {
      const keys = Object.keys(this.EMOJI).sort((a, b) => b.length - a.length)
        .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      this._re = new RegExp(`(${keys.join('|')})\\uFE0F?\\s?`, 'gu');
    }
    return this._re;
  },

  /** Replace emoji inside one text node with inline SVG icons. */
  _swapTextNode(node) {
    const text = node.nodeValue;
    const re = this.emojiPattern;
    re.lastIndex = 0;
    if (!re.test(text)) return;
    const parent = node.parentNode;
    if (!parent || /^(OPTION|TITLE|SCRIPT|STYLE|TEXTAREA)$/.test(parent.nodeName)) {
      if (parent && parent.nodeName === 'OPTION') node.nodeValue = text.replace(re, '');
      return;
    }
    const frag = document.createDocumentFragment();
    let last = 0;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const key = m[1];
      const span = document.createElement('span');
      span.className = `z-emoji-icon z-ei-${this.EMOJI[key]}` + (key === '🔴' ? ' is-off' : key === '🟢' ? ' is-on' : '');
      span.innerHTML = this.svg(this.EMOJI[key], 16);
      frag.appendChild(span);
      if (/\s$/.test(m[0])) frag.appendChild(document.createTextNode(' '));
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    parent.replaceChild(frag, node);
  },

  normalize(root) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) { this._swapTextNode(root); return; }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const hits = [];
    const re = this.emojiPattern;
    while (walker.nextNode()) {
      re.lastIndex = 0;
      if (re.test(walker.currentNode.nodeValue)) hits.push(walker.currentNode);
    }
    hits.forEach(n => this._swapTextNode(n));
  }
};
window.ZIcons = ZIcons;

(function startIconNormaliser() {
  const run = () => {
    ZIcons.normalize(document.body);
    new MutationObserver(records => {
      for (const r of records) {
        if (r.type === 'characterData') ZIcons.normalize(r.target);
        else r.addedNodes.forEach(n => ZIcons.normalize(n));
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  if (document.body) run();
  else document.addEventListener('DOMContentLoaded', run, { once: true });
})();

// Range sliders share one look (zaylo-ui.css); --z-fill paints the filled part
// of the track. Keep it in sync for user input and for values set from code.
(function syncRangeFill() {
  const update = (el) => {
    if (!el || el.type !== 'range') return;
    const min = el.min === '' ? 0 : Number(el.min);
    const max = el.max === '' ? 100 : Number(el.max);
    const pct = max > min ? ((Number(el.value) - min) / (max - min)) * 100 : 0;
    el.style.setProperty('--z-fill', `${Math.max(0, Math.min(100, pct))}%`);
  };
  document.addEventListener('input', e => update(e.target), true);
  document.addEventListener('change', e => update(e.target), true);
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (desc && desc.set && desc.configurable) {
    Object.defineProperty(HTMLInputElement.prototype, 'value', {
      ...desc,
      set(v) { desc.set.call(this, v); if (this.type === 'range') update(this); }
    });
  }
  const scan = (root) => {
    if (root && root.querySelectorAll) root.querySelectorAll('input[type="range"]').forEach(update);
    if (root && root.matches && root.matches('input[type="range"]')) update(root);
  };
  const start = () => {
    scan(document);
    new MutationObserver(rs => rs.forEach(r => r.addedNodes.forEach(scan)))
      .observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
})();

// ============================================
// Accessibility semantics for custom controls
// ============================================
// Several controls are styled divs/buttons whose state lives in an `active`
// class. Mirror that state into ARIA so screen readers (VoiceOver/TalkBack)
// announce them correctly, and make div-switches keyboard operable.
(function a11ySemantics() {
  const PRESSABLE = '.mode-btn, .blind-quick-btn, .preset-btn, .widget-layout-choice, .gp-seg button, .sp-seg-btn, .type-btn';
  const sync = (el) => {
    if (!(el instanceof Element)) return;
    if (el.matches('.toggle-mini')) {
      if (!el.hasAttribute('role')) el.setAttribute('role', 'switch');
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      el.setAttribute('aria-checked', el.classList.contains('active') ? 'true' : 'false');
      if (!el.hasAttribute('aria-label')) {
        const row = el.closest('.quick-row, .settings-row, .setting-item, [class*="row"]');
        const label = row && row.querySelector('.quick-label, .settings-row-label, .setting-label, [class*="label"], [class*="title"]');
        if (label && label.textContent.trim()) el.setAttribute('aria-label', label.textContent.trim());
      }
    } else if (el.matches(PRESSABLE)) {
      el.setAttribute('aria-pressed', el.classList.contains('active') ? 'true' : 'false');
    } else if (el.matches('.dock-btn, .sleep-tab, .gp-tab, .rescue-tab')) {
      if (el.classList.contains('active')) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    } else if (el.matches('.power-btn')) {
      const card = el.closest('.device-card');
      const name = card && card.querySelector('.device-name');
      const on = el.classList.contains('active');
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
      el.setAttribute('aria-label', `${on ? 'Turn off' : 'Turn on'} ${name ? name.textContent.trim() : 'light'}`);
    }
  };
  const SELECTOR = `.toggle-mini, ${PRESSABLE}, .dock-btn, .sleep-tab, .gp-tab, .rescue-tab, .power-btn`;
  const scan = (root) => {
    if (!(root instanceof Element)) return;
    if (root.matches(SELECTOR)) sync(root);
    root.querySelectorAll(SELECTOR).forEach(sync);
  };
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!(t instanceof Element) || !t.matches('.toggle-mini, [role="switch"]:not(button):not(input)')) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      t.click();
    }
  });
  const start = () => {
    scan(document.body);
    new MutationObserver(records => {
      for (const r of records) {
        if (r.type === 'attributes') sync(r.target);
        else r.addedNodes.forEach(scan);
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
})();

// ============================================
// Device pages: explain an offline device in words, not just a red dot
// ============================================
(function deviceOfflineNotice() {
  const start = () => {
    const badge = document.getElementById('statusBadge');
    const content = document.querySelector('.device-page .tab-content');
    if (!badge || !content) return;

    const note = document.createElement('div');
    note.className = 'z-offline-note';
    note.setAttribute('role', 'status');
    note.hidden = true;
    note.innerHTML = `
      <span class="z-offline-ico" aria-hidden="true">${ZIcons.svg('wifi', 18)}</span>
      <span class="z-offline-copy">
        <strong class="z-offline-title"></strong>
        <span>Check it has power and Wi-Fi. It reconnects on its own as soon as it can.</span>
      </span>
      <button type="button" class="z-offline-retry">Try again</button>`;
    content.prepend(note);
    note.querySelector('.z-offline-retry').addEventListener('click', () => location.reload());

    let timer = null;
    const render = () => {
      const offline = badge.classList.contains('offline');
      clearTimeout(timer);
      if (!offline) {
        note.hidden = true;
        document.documentElement.classList.remove('z-device-offline');
        return;
      }
      // Brief drops during reconnects shouldn't flash a warning.
      timer = setTimeout(() => {
        const title = document.getElementById('deviceTitle');
        const name = title && title.textContent.trim() && !/X{3,}/.test(title.textContent) ? title.textContent.trim() : 'This device';
        note.querySelector('.z-offline-title').textContent = `${name} is offline`;
        note.hidden = false;
        document.documentElement.classList.add('z-device-offline');
      }, 2500);
    };
    render();
    new MutationObserver(render).observe(badge, { attributes: true, attributeFilter: ['class'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();

// ============================================
// Update prompt
// ============================================
// The service worker serves the app from the phone instantly and refreshes
// it in the background. When a new release takes over, offer a one-tap
// refresh instead of silently running the previous version until relaunch.
(function updatePrompt() {
  if (!('serviceWorker' in navigator)) return;
  let hadController = !!navigator.serviceWorker.controller;
  const pageVersion = (() => {
    const s = document.querySelector('script[src*="app.js?v="]');
    const m = s && s.getAttribute('src').match(/[?&]v=([^&]+)/);
    return m ? m[1] : null;
  })();
  const show = () => {
    if (document.querySelector('.z-update-pill')) return;
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'z-update-pill';
    pill.innerHTML = `${ZIcons.svg('refresh', 16)}<span>Update ready — tap to refresh</span>`;
    pill.addEventListener('click', () => location.reload());
    document.body.appendChild(pill);
  };
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'zaylo-version' && pageVersion && e.data.version !== pageVersion) show();
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; } // first install, nothing to refresh
    const sw = navigator.serviceWorker.controller;
    if (sw && pageVersion) sw.postMessage({ type: 'zaylo-version?' });
    else show();
  });
})();

// Remember where the last tap landed so theme reveals grow from the finger.
document.addEventListener('pointerdown', (e) => {
  Theme._lastPointer = { x: e.clientX, y: e.clientY, t: performance.now() };
}, { capture: true, passive: true });

// ============================================
// Haptic Feedback Utility
// ============================================

const Haptic = {
  _audioCtx: null,

  _getAudioContext() {
    if (!this._audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        this._audioCtx = new AudioContext();
      }
    }
    return this._audioCtx;
  },

  _playAudioTaptic(frequency, duration, volume = 1.0) {
    try {
      const ctx = this._getAudioContext();
      if (!ctx) return;

      if (ctx.state === 'suspended') {
        ctx.resume();
      }

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.connect(gain);
      gain.connect(ctx.destination);

      // Low frequency sine wave produces high-fidelity physical speaker cone vibration
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, ctx.currentTime);

      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + duration);
    } catch (e) {
      console.warn('[Haptic] Web Audio feedback failed:', e);
    }
  },

  vibrate(pattern) {
    // Browsers refuse (and log an error) before the first tap; skip quietly.
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    if (navigator.vibrate) {
      navigator.vibrate(pattern);
    } else {
      // iOS Web Audio Taptic Engine Fallback
      if (Array.isArray(pattern)) {
        let delay = 0;
        pattern.forEach((dur, idx) => {
          if (idx % 2 === 0) {
            setTimeout(() => {
              this._playAudioTaptic(80, dur / 1000, 1.0);
            }, delay);
          }
          delay += dur;
        });
      } else {
        this._playAudioTaptic(80, pattern / 1000, 1.0);
      }
    }
  },

  light() {
    this.vibrate(10);
  },

  medium() {
    this.vibrate(25);
  },

  heavy() {
    this.vibrate(50);
  },

  selection() {
    this.vibrate(5);
  },

  success() {
    this.vibrate([10, 30, 10]);
  },

  error() {
    this.vibrate([50, 30, 50]);
  },

  notification(type) {
    if (type === 'success') {
      this.success();
    } else if (type === 'error' || type === 'warning') {
      this.error();
    } else {
      this.medium();
    }
  }
};

// ============================================
// Network Status Detection
// ============================================

const Network = {
  _listeners: [],
  _bannerTimeout: null,

  init() {
    window.addEventListener('online', () => this._handleChange(true));
    window.addEventListener('offline', () => this._handleChange(false));
  },

  isOnline() {
    return navigator.onLine;
  },

  _handleChange(online) {
    const banner = document.getElementById('networkBanner');
    if (banner) {
      clearTimeout(this._bannerTimeout);

      // Build rich content with icon
      if (online) {
        banner.innerHTML = `
          <span class="network-banner-icon">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
          </span>
          <span class="network-banner-text">Back online</span>`;
        banner.className = 'network-banner visible online';
        Haptic.success();
        this._bannerTimeout = setTimeout(() => {
          banner.classList.add('dismissing');
          setTimeout(() => {
            banner.className = 'network-banner';
            banner.classList.remove('dismissing');
          }, 400);
        }, 3000);
      } else {
        banner.innerHTML = `
          <span class="network-banner-icon">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/><path d="M5 12.55a10 10 0 0 1 5.17-2.39"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
          </span>
          <span class="network-banner-text">No internet connection</span>`;
        banner.className = 'network-banner visible offline';
        Haptic.error();
      }
    }

    this._listeners.forEach(fn => fn(online));
  },

  on(callback) {
    this._listeners.push(callback);
  },

  off(callback) {
    this._listeners = this._listeners.filter(fn => fn !== callback);
  }
};

// ============================================
// Toast Notifications
// ============================================

const Toast = {
  container: null,

  init() {
    if (this.container) return;
    this.container = document.createElement('div');
    this.container.className = 'toast-container';
    this.container.setAttribute('role', 'status');
    this.container.setAttribute('aria-live', 'polite');
    this.container.setAttribute('aria-atomic', 'false');
    document.body.appendChild(this.container);
  },

  show(message, type = 'info', duration = 3000) {
    this.init();

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = {
      success: ZIcons.svg('check', 14),
      error: ZIcons.svg('x', 14),
      warning: ZIcons.svg('alert', 14),
      info: ZIcons.svg('info', 14)
    };

    toast.innerHTML = `
      <span class="toast-icon">${icons[type] || icons.info}</span>
      <span class="toast-message">${Utils.escapeHtml(message)}</span>
      <div class="toast-progress" style="animation: toastProgress ${duration}ms linear forwards;"></div>
    `;

    this.container.appendChild(toast);

    // Force reflow for animation
    toast.offsetHeight;
    toast.classList.add('toast-enter');

    // Auto dismiss
    const dismissTimer = setTimeout(() => {
      toast.classList.remove('toast-enter');
      toast.classList.add('toast-exit');
      setTimeout(() => toast.remove(), 350);
    }, duration);

    // Click to dismiss early
    toast.addEventListener('click', () => {
      clearTimeout(dismissTimer);
      toast.classList.remove('toast-enter');
      toast.classList.add('toast-exit');
      setTimeout(() => toast.remove(), 350);
    });

    return toast;
  },

  success(message, duration) { return this.show(message, 'success', duration); },
  error(message, duration) { return this.show(message, 'error', duration); },
  warning(message, duration) { return this.show(message, 'warning', duration); },
  info(message, duration) { return this.show(message, 'info', duration); }
};

// ============================================
// Modal System
// ============================================

const Modal = {
  activeModal: null,
  closeCallback: null,
  _stack: [],
  _transitionLock: false,  // Prevents race conditions when chaining modals
  _transitionTimer: null,

  create(options = {}) {
    const {
      title = '',
      content = '',
      showHandle = true,
      showClose = true,
      actions = [],
      onClose = null
    } = options;

    // Create backdrop
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    // Create modal
    const modal = document.createElement('div');
    modal.className = 'modal';
    const modalId = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `modal-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const titleId = `${modalId}-title`;
    const previouslyFocused = document.activeElement;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('tabindex', '-1');
    if (title) modal.setAttribute('aria-labelledby', titleId);
    else modal.setAttribute('aria-label', 'Dialog');

    let html = '';

    if (showHandle) {
      html += '<div class="modal-handle"></div>';
    }

    if (title || showClose) {
      html += `
        <div class="modal-header">
          <h3 class="modal-title" id="${titleId}">${title}</h3>
          ${showClose ? `<button class="modal-close" aria-label="Close">${ZIcons.svg('x', 18)}</button>` : ''}
        </div>
      `;
    }

    html += `<div class="modal-content">${content}</div>`;

    if (actions.length > 0) {
      html += '<div class="modal-actions">';
      actions.forEach((action, index) => {
        const btnClass = action.primary ? 'btn btn-primary' : 'btn btn-secondary';
        html += `<button class="${btnClass}" data-action="${index}">${action.label}</button>`;
      });
      html += '</div>';
    }

    modal.innerHTML = html;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    this._stack.forEach(entry => {
      entry.backdrop.inert = true;
      entry.backdrop.setAttribute('aria-hidden', 'true');
    });
    this._stack.push({ id: modalId, backdrop, modal, previouslyFocused });
    document.querySelectorAll('body > *:not(.modal-backdrop)').forEach(element => {
      element.inert = true;
      element.setAttribute('aria-hidden', 'true');
      element.dataset.zayloModalInert = 'true';
    });

    // Animate in with double-rAF for reliable CSS transition trigger
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        backdrop.classList.add('active');
        const focusTarget = modal.querySelector('[autofocus], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])');
        (focusTarget || modal).focus({ preventScroll: true });
      });
    });

    // ---- Back Button (popstate) Support ----
    // Push a history entry so the phone's back button closes the modal
    // instead of navigating away from the page.
    let closedByPopstate = false;
    history.pushState({ ...(history.state || {}), zayloModal: modalId }, '');

    const popstateHandler = (e) => {
      const top = Modal._stack[Modal._stack.length - 1];
      if (!top || top.id !== modalId) return;
      // Programmatic close of a nested modal returns to the underlying modal's
      // token; that underlying dialog must remain open.
      if (e.state && e.state.zayloModal === modalId) return;
      if (Modal._transitionLock) return;
      closedByPopstate = true;
      close();
    };
    window.addEventListener('popstate', popstateHandler);

    // ESC key handler defined here for cleanup
    const escHandler = (e) => {
      const top = Modal._stack[Modal._stack.length - 1];
      if (!top || top.id !== modalId) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'Tab') {
        const focusable = Array.from(modal.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(element => element.offsetParent !== null);
        if (!focusable.length) {
          e.preventDefault();
          modal.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault(); last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus();
        }
      }
    };
    document.addEventListener('keydown', escHandler);

    // Close function
    const close = () => {
      // Prevent double-close
      if (backdrop._closing) return;
      backdrop._closing = true;

      const stackIndex = Modal._stack.findIndex(entry => entry.id === modalId);
      if (stackIndex >= 0) Modal._stack.splice(stackIndex, 1);

      document.removeEventListener('keydown', escHandler); // FIX: Always cleanup ESC listener
      window.removeEventListener('popstate', popstateHandler); // Cleanup back button listener

      // If close was NOT triggered by the back button, we need to pop the history
      // entry we pushed, to keep the history stack clean.
      if (!closedByPopstate) {
        history.back();
      }

      backdrop.classList.remove('active');

      // Fix iOS/mobile body scrolling bug when keyboard dismisses
      // We blur any inputs inside the modal to guarantee keyboard dismissal,
      // and unconditionally reset scroll offsets to correct viewport layout shifts.
      const modalInputs = modal.querySelectorAll('input, textarea');
      modalInputs.forEach(input => input.blur());
      window.scrollTo(0, 0);
      document.body.scrollTop = 0;
      setTimeout(() => {
        window.scrollTo(0, 0);
        document.body.scrollTop = 0;
      }, 80);

      setTimeout(() => {
        backdrop.remove();
        if (this.activeModal === backdrop) {
          const top = this._stack[this._stack.length - 1];
          this.activeModal = top ? top.backdrop : null;
          this.closeCallback = top ? top.close : null;
        }
        if (this._stack.length === 0) {
          document.querySelectorAll('body > [data-zaylo-modal-inert="true"]').forEach(element => {
            element.inert = false;
            element.removeAttribute('aria-hidden');
            delete element.dataset.zayloModalInert;
          });
          if (previouslyFocused && previouslyFocused.isConnected && previouslyFocused.focus) {
            previouslyFocused.focus({ preventScroll: true });
          }
        } else {
          const top = this._stack[this._stack.length - 1];
          top.backdrop.inert = false;
          top.backdrop.removeAttribute('aria-hidden');
          top.modal.focus({ preventScroll: true });
        }
        if (onClose) onClose();
      }, 300);
    };

    // Store for external close
    this.activeModal = backdrop;
    this.closeCallback = close;
    this._stack[this._stack.length - 1].close = close;

    // Close button - ensure proper event handling
    const closeBtn = modal.querySelector('.modal-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        close();
      });
    }

    // Backdrop click
    backdrop.addEventListener('click', (e) => {
      const top = Modal._stack[Modal._stack.length - 1];
      if (e.target === backdrop && top && top.id === modalId) close();
    });

    // Swipe-to-dismiss - extend to entire top area
    let startY = 0;
    let currentY = 0;
    let isDragging = false;

    const handle = modal.querySelector('.modal-handle');
    const header = modal.querySelector('.modal-header');

    // Create a drag zone that covers the handle and header area
    const dragElements = [handle, header].filter(Boolean);

    // Also make the top 80px of modal draggable for easier interaction
    const startDrag = (e) => {
      // CRITICAL FIX: Do NOT start drag if touching interactive elements
      // This allows clicks on buttons, inputs, and the close button to work correctly
      if (e.target.closest('.modal-close') || e.target.closest('button') || e.target.closest('input') || e.target.closest('a') || e.target.closest('.modal-option-btn') || e.target.closest('.toggle-mini')) {
        return;
      }

      const touch = e.type === 'touchstart' ? e.touches[0] : e;
      const modalRect = modal.getBoundingClientRect();
      const touchY = touch.clientY - modalRect.top;

      // Only start drag if touching the top 80px or drag elements
      if (touchY > 80 && !dragElements.some(el => el && el.contains(e.target))) {
        return;
      }

      startY = touch.clientY;
      isDragging = true;
      modal.style.transition = 'none';
      e.preventDefault();
    };

    const moveDrag = (e) => {
      if (!isDragging) return;
      const touch = e.type === 'touchmove' ? e.touches[0] : e;
      currentY = touch.clientY;
      const diff = currentY - startY;
      if (diff > 0) {
        modal.style.transform = `translateY(${diff}px)`;
        backdrop.style.backgroundColor = `rgba(0, 0, 0, ${Math.max(0, 0.6 - diff / 500)})`;
      }
    };

    const endDrag = () => {
      if (!isDragging) return;
      isDragging = false;
      modal.style.transition = '';
      backdrop.style.transition = '';

      const diff = currentY - startY;
      if (diff > 80) { // Reduced threshold from 100 to 80
        close();
      } else {
        modal.style.transform = '';
        backdrop.style.backgroundColor = '';
      }
    };

    // Attach drag events to the modal itself
    modal.addEventListener('touchstart', startDrag, { passive: false });
    modal.addEventListener('touchmove', moveDrag, { passive: false }); // FIX: Must not be passive to use preventDefault
    modal.addEventListener('touchend', endDrag);

    // Store handler for cleanup
    this.activeModal = backdrop;
    this.closeCallback = close;

    // Action buttons
    actions.forEach((action, index) => {
      const btn = modal.querySelector(`[data-action="${index}"]`);
      if (btn) {
        btn.addEventListener('click', async () => {
          if (btn.disabled) return;
          if (action.onClick) {
            try {
              const actionButtons = Array.from(modal.querySelectorAll('.modal-actions button'));
              actionButtons.forEach(button => { button.disabled = true; });
              btn.setAttribute('aria-busy', 'true');
              const result = action.onClick(modal);
              if (result && typeof result.then === 'function') {
                const asyncResult = await result;
                if (asyncResult !== false) close();
                else actionButtons.forEach(button => { button.disabled = false; });
              } else {
                if (result !== false) close();
                else actionButtons.forEach(button => { button.disabled = false; });
              }
            } catch (error) {
              console.error('Modal action error:', error);
              modal.querySelectorAll('.modal-actions button').forEach(button => { button.disabled = false; });
            } finally {
              btn.removeAttribute('aria-busy');
            }
          } else {
            close();
          }
        });
      }
    });

    return { backdrop, modal, close };
  },

  // Close active modal
  close() {
    if (this.closeCallback) {
      this.closeCallback();
    }
  },

  /**
   * Close the current modal and open a new one after the close animation finishes.
   * Prevents the popstate race condition that causes chained modals to close immediately.
   * @param {Function} openNextFn - Function that creates/shows the next modal
   */
  chain(openNextFn) {
    // Set transition lock to prevent popstate from firing during the transition
    this._transitionLock = true;
    clearTimeout(this._transitionTimer);

    if (this.closeCallback) {
      this.closeCallback();
    }

    // Wait for the close animation to complete, then open the next modal
    this._transitionTimer = setTimeout(() => {
      this._transitionLock = false;
      if (openNextFn) openNextFn();
    }, 350);
  },

  // Convenience method for confirmation dialogs
  confirm(title, message, onConfirm) {
    const safeMessage = Utils.escapeHtml(String(message ?? ''));
    return this.create({
      title,
      content: `<p style="color: var(--text-secondary); margin-bottom: var(--spacing-md); white-space: pre-line;">${safeMessage}</p>`,
      actions: [
        { label: 'Cancel', primary: false },
        { label: 'Confirm', primary: true, onClick: onConfirm }
      ]
    });
  },

  // Convenience method for alert dialogs
  alert(title, message, onAccept = null) {
    return this.create({
      title,
      content: typeof message === 'string' && message.includes('<') ? 
               `<div style="margin-bottom: var(--spacing-md);">${message}</div>` : 
               `<p style="color: var(--text-secondary); margin-bottom: var(--spacing-md); white-space: pre-line;">${message}</p>`,
      actions: [
        { label: 'OK', primary: true, onClick: onAccept }
      ]
    });
  },

  // iOS-style value picker
  picker(options = {}) {
    const {
      title = 'Select Value',
      values = [],
      currentValue = null,
      formatValue = (v) => v,
      onSelect = null
    } = options;

    let selectedIndex = values.findIndex(v => v === currentValue);
    if (selectedIndex === -1) selectedIndex = 0;

    const itemHeight = 44;
    const visibleItems = 5;
    const spacerHeight = itemHeight * 2;

    const content = `
      <div class="picker">
        <div class="picker-highlight"></div>
        <div class="picker-scroll" data-picker-scroll>
          <div class="picker-spacer"></div>
          ${values.map((v, i) => `
            <div class="picker-item" data-index="${i}" data-value="${v}">
              ${formatValue(v)}
            </div>
          `).join('')}
          <div class="picker-spacer"></div>
        </div>
      </div>
    `;

    const { backdrop, modal, close } = this.create({
      title,
      content,
      actions: [
        { label: 'Cancel', primary: false },
        {
          label: 'Save',
          primary: true,
          onClick: () => {
            if (onSelect) onSelect(values[selectedIndex]);
          }
        }
      ]
    });

    const scroll = modal.querySelector('[data-picker-scroll]');
    const items = modal.querySelectorAll('.picker-item');

    // Scroll to initial value (350ms delay ensures modal animation is complete)
    setTimeout(() => {
      scroll.scrollTop = selectedIndex * itemHeight;
    }, 350);

    // Update selection on scroll
    const updateSelection = () => {
      const scrollTop = scroll.scrollTop;
      const newIndex = Math.round(scrollTop / itemHeight);

      if (newIndex !== selectedIndex && newIndex >= 0 && newIndex < values.length) {
        selectedIndex = newIndex;
        items.forEach((item, i) => {
          item.classList.toggle('selected', i === selectedIndex);
        });
      }
    };

    scroll.addEventListener('scroll', updateSelection);

    // Snap to nearest on scroll end
    let scrollTimeout;
    scroll.addEventListener('scroll', () => {
      clearTimeout(scrollTimeout);
      scrollTimeout = setTimeout(() => {
        scroll.scrollTo({
          top: selectedIndex * itemHeight,
          behavior: 'smooth'
        });
      }, 100);
    });

    // Initial selection
    items.forEach((item, i) => {
      item.classList.toggle('selected', i === selectedIndex);
    });

    return { backdrop, modal, close };
  },

  // Time picker (hour:minute)
  timePicker(options = {}) {
    const {
      title = 'Select Time',
      hour = 12,
      minute = 0,
      onSelect = null
    } = options;

    let selectedHour = hour;
    let selectedMinute = minute;

    const hours = Array.from({ length: 24 }, (_, i) => i);
    const minutes = Array.from({ length: 60 }, (_, i) => i);

    const formatNum = (n) => n.toString().padStart(2, '0');

    const content = `
      <div class="flex gap-md">
        <div class="picker" style="flex: 1;">
          <div class="picker-highlight"></div>
          <div class="picker-scroll" data-picker-hours>
            <div class="picker-spacer"></div>
            ${hours.map(h => `
              <div class="picker-item" data-value="${h}">${formatNum(h)}</div>
            `).join('')}
            <div class="picker-spacer"></div>
          </div>
        </div>
        <div style="font-size: 24px; font-weight: bold; display: flex; align-items: center;">:</div>
        <div class="picker" style="flex: 1;">
          <div class="picker-highlight"></div>
          <div class="picker-scroll" data-picker-minutes>
            <div class="picker-spacer"></div>
            ${minutes.map(m => `
              <div class="picker-item" data-value="${m}">${formatNum(m)}</div>
            `).join('')}
            <div class="picker-spacer"></div>
          </div>
        </div>
      </div>
    `;

    const { backdrop, modal, close } = this.create({
      title,
      content,
      actions: [
        { label: 'Cancel', primary: false },
        {
          label: 'Save',
          primary: true,
          onClick: () => {
            if (onSelect) onSelect(selectedHour, selectedMinute);
          }
        }
      ]
    });

    const hourScroll = modal.querySelector('[data-picker-hours]');
    const minuteScroll = modal.querySelector('[data-picker-minutes]');
    const itemHeight = 44;

    // Initialize scroll positions (350ms delay ensures modal animation is complete)
    setTimeout(() => {
      hourScroll.scrollTop = hour * itemHeight;
      minuteScroll.scrollTop = minute * itemHeight;
    }, 350);

    // Hour/minute scroll handler with proper initial index
    const setupScroll = (scroll, values, initialValue, onUpdate) => {
      let currentIndex = values.indexOf(initialValue);
      if (currentIndex === -1) currentIndex = 0;

      // Set initial selected class so the current value is visually highlighted
      scroll.querySelectorAll('.picker-item').forEach((item, i) => {
        item.classList.toggle('selected', i === currentIndex);
      });

      const update = () => {
        const newIndex = Math.round(scroll.scrollTop / itemHeight);
        if (newIndex !== currentIndex && newIndex >= 0 && newIndex < values.length) {
          currentIndex = newIndex;
          onUpdate(values[currentIndex]);

          scroll.querySelectorAll('.picker-item').forEach((item, i) => {
            item.classList.toggle('selected', i === currentIndex);
          });
        }
      };

      scroll.addEventListener('scroll', update);

      let timeout;
      scroll.addEventListener('scroll', () => {
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          scroll.scrollTo({ top: currentIndex * itemHeight, behavior: 'smooth' });
        }, 100);
      });
    };

    setupScroll(hourScroll, hours, hour, (h) => selectedHour = h);
    setupScroll(minuteScroll, minutes, minute, (m) => selectedMinute = m);

    return { backdrop, modal, close };
  },

  // Text input modal
  input(options = {}) {
    const {
      title = 'Enter Value',
      placeholder = '',
      value = '',
      onSubmit = null
    } = options;

    const content = `
      <div class="input-group">
        <input type="text" class="modal-input" placeholder="${Utils.escapeHtml(placeholder)}" value="${Utils.escapeHtml(value)}" data-modal-input>
      </div>
    `;

    const { backdrop, modal, close } = this.create({
      title,
      content,
      actions: [
        { label: 'Cancel', primary: false },
        {
          label: 'Save',
          primary: true,
          onClick: () => {
            const input = modal.querySelector('[data-modal-input]');
            if (onSubmit) onSubmit(input.value);
          }
        }
      ]
    });

    // Focus input - disabled to prevent iOS/Android keyboard scroll jumps
    setTimeout(() => {
      const input = modal.querySelector('[data-modal-input]');
      if (input) {
        // input.focus();
        // input.select();

        // Reset scroll when input blurs (keyboard dismissed natively by Done button)
        input.addEventListener('blur', () => {
          setTimeout(() => {
            window.scrollTo(0, 0);
            document.body.scrollTop = 0;
          }, 80);
        });
      }
    }, 300);

    return { backdrop, modal, close };
  }
};

// ============================================
// Context Menu System
// ============================================

const ContextMenu = {
  activeMenu: null,

  show(options = {}) {
    const {
      x,
      y,
      items = [],
      onClose = null
    } = options;

    this.close(); // Close any existing

    // Create backdrop
    const backdrop = document.createElement('div');
    backdrop.className = 'context-backdrop';
    backdrop.style.position = 'fixed';
    backdrop.style.inset = '0';
    backdrop.style.zIndex = '99998';

    // Create menu
    const menu = document.createElement('div');
    menu.className = 'context-menu glass-card elevated';
    menu.style.position = 'fixed';
    menu.style.zIndex = '99999';
    menu.style.minWidth = '160px';
    menu.style.padding = '8px 0';
    menu.style.opacity = '0';
    menu.style.transform = 'scale(0.95)';
    menu.style.transformOrigin = 'top left';
    menu.style.transition = 'opacity 0.15s ease, transform 0.15s cubic-bezier(0.2, 0.9, 0.1, 1)';

    // Build items
    items.forEach(item => {
      if (item.divider) {
        const div = document.createElement('div');
        div.style.height = '1px';
        div.style.background = 'var(--border-glass)';
        div.style.margin = '4px 0';
        menu.appendChild(div);
        return;
      }

      const btn = document.createElement('button');
      btn.className = 'context-item ripple';
      btn.style.display = 'flex';
      btn.style.alignItems = 'center';
      btn.style.gap = '12px';
      btn.style.width = '100%';
      btn.style.padding = '12px 16px';
      btn.style.border = 'none';
      btn.style.background = 'transparent';
      btn.style.color = item.danger ? 'var(--danger)' : 'var(--text-primary)';
      btn.style.fontSize = '15px';
      btn.style.fontWeight = '500';
      btn.style.textAlign = 'left';
      btn.style.cursor = 'pointer';

      btn.innerHTML = `
        ${item.icon ? `<span style="font-size: 18px; width: 24px; text-align: center;">${item.icon}</span>` : ''}
        <span>${item.label}</span>
      `;

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.close();
        if (item.onClick) item.onClick();
      });

      menu.appendChild(btn);
    });

    document.body.appendChild(backdrop);
    document.body.appendChild(menu);

    // Position menu and ensure it doesn't go off screen
    const rect = menu.getBoundingClientRect();
    let posX = x;
    let posY = y;

    if (posX + rect.width > window.innerWidth - 16) {
      posX = window.innerWidth - rect.width - 16;
      menu.style.transformOrigin = 'top right';
    }

    if (posY + rect.height > window.innerHeight - 16) {
      posY = window.innerHeight - rect.height - 16;
      menu.style.transformOrigin = posY < y ? 'bottom left' : 'top left';
    }

    menu.style.left = `${posX}px`;
    menu.style.top = `${posY}px`;

    // Animate in
    requestAnimationFrame(() => {
      menu.style.opacity = '1';
      menu.style.transform = 'scale(1)';
    });

    // Close on click outside
    const closeHandler = () => {
      this.close();
      if (onClose) onClose();
    };

    backdrop.addEventListener('click', closeHandler);
    window.addEventListener('resize', closeHandler, { once: true });
    window.addEventListener('scroll', closeHandler, { once: true, capture: true });

    this.activeMenu = { menu, backdrop, closeHandler };
  },

  close() {
    if (this.activeMenu) {
      const { menu, backdrop, closeHandler } = this.activeMenu;

      menu.style.opacity = '0';
      menu.style.transform = 'scale(0.95)';

      backdrop.removeEventListener('click', closeHandler);
      window.removeEventListener('resize', closeHandler);
      window.removeEventListener('scroll', closeHandler, { capture: true });

      setTimeout(() => {
        menu.remove();
        backdrop.remove();
      }, 150);

      this.activeMenu = null;
    }
  }
};

// ============================================
// Local Storage Helpers
// ============================================

const Storage = {
  get(key, defaultValue = null) {
    try {
      const item = localStorage.getItem(key);
      return item ? JSON.parse(item) : defaultValue;
    } catch (e) {
      console.error('Storage.get error:', e);
      return defaultValue;
    }
  },

  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      if (typeof DeviceList !== 'undefined' && key === DeviceList.STORAGE_KEY) {
        DeviceList._invalidateCache();
      }
      return true;
    } catch (e) {
      console.error('Storage.set error:', e);
      return false;
    }
  },

  remove(key) {
    try {
      localStorage.removeItem(key);
      if (typeof DeviceList !== 'undefined' && key === DeviceList.STORAGE_KEY) {
        DeviceList._invalidateCache();
      }
      return true;
    } catch (e) {
      return false;
    }
  }
};

// ============================================
// Device List Management
// ============================================

const DeviceList = {
  STORAGE_KEY: (() => {
    try {
      const cached = localStorage.getItem('zaylo-activeHomeId');
      return cached ? 'zaylo-devices-' + cached : 'zaylo-devices-temp';
    } catch(e) { return 'zaylo-devices-temp'; }
  })(),
  _homeId: (() => {
    try { return localStorage.getItem('zaylo-activeHomeId') || null; } catch(e) { return null; }
  })(),
  _cache: null,
  _cacheKey: null,
  _cacheRaw: null,

  _invalidateCache() {
    this._cache = null;
    this._cacheKey = null;
    this._cacheRaw = null;
  },

  /**
   * Scope localStorage cache to a specific home.
   * MUST be called before any read/write operations when homeId is known.
   * Prevents data bleed when switching between homes.
   * @param {string} homeId
   */
  setHome(homeId) {
    if (homeId && homeId !== this._homeId) {
      this._homeId = homeId;
      this.STORAGE_KEY = 'zaylo-devices-' + homeId;
      this._invalidateCache();
      if (window.DEBUG) console.log(`[DeviceList] Storage scoped to home: ${homeId}`);
    }
  },

  getAll() {
    let raw = null;
    try {
      raw = localStorage.getItem(this.STORAGE_KEY);
    } catch (e) {
      return [];
    }
    if (this._cache && this._cacheKey === this.STORAGE_KEY && this._cacheRaw === raw) {
      return [...this._cache];
    }
    let value = [];
    if (raw) {
      try {
        value = JSON.parse(raw);
      } catch (e) {
        console.error('Storage.get error:', e);
        value = [];
      }
    }
    if (!Array.isArray(value)) {
      console.warn('[DeviceList] Ignoring malformed stored device list');
      return [];
    }
    const valid = value.filter(device => device && typeof device === 'object' &&
      typeof device.id === 'string' && device.id.trim().length > 0);
    this._cache = valid;
    this._cacheKey = this.STORAGE_KEY;
    this._cacheRaw = raw;
    return [...valid];
  },

  add(device) {
    if (!device || typeof device.id !== 'string') return false;
    const devices = this.getAll();
    // CRITICAL: Strict sanitization (fail-safe)
    const id = device.id.toUpperCase().replace(/[^A-F0-9]/g, '');
    // Check for duplicate
    if (devices.find(d => d.id === id)) {
      return false;
    }
    // Spread all incoming properties (type, angleOn, angleOff, etc.)
    // then override with sanitized id and ensure defaults
    const defaultName = (device.type === 'blind' || device.type === 'stepper')
      ? `Blinds-${id}` : `Zaylo-${id}`;
    devices.push({
      ...device,
      id: id,
      name: device.name || defaultName,
      addedAt: Date.now()
    });
    Storage.set(this.STORAGE_KEY, devices);
    return true;
  },

  remove(deviceId) {
    const devices = this.getAll();
    const id = deviceId.toUpperCase().trim();
    const filtered = devices.filter(d => d.id !== id);
    Storage.set(this.STORAGE_KEY, filtered);
    return filtered.length !== devices.length;
  },

  update(deviceId, updates) {
    const devices = this.getAll();
    const id = deviceId.toUpperCase().trim();
    const index = devices.findIndex(d => d.id === id);
    if (index === -1) return false;
    devices[index] = { ...devices[index], ...updates };
    Storage.set(this.STORAGE_KEY, devices);
    return true;
  },

  get(deviceId) {
    if (typeof deviceId !== 'string') return null;
    const id = deviceId.toUpperCase().trim();
    return this.getAll().find(d => d.id === id) || null;
  }
};
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key === DeviceList.STORAGE_KEY) {
      DeviceList._invalidateCache();
    }
  });
}

// ============================================
// Utility Functions
// ============================================

const Utils = {
  // Format seconds to MM:SS or HH:MM:SS
  formatTime(seconds) {
    if (seconds < 0) seconds = 0;
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    let s = Math.floor(seconds % 60);
    // FIX: Show at least 1 second remaining if fractional time exists, without causing 00:60 rollover
    if (seconds > 0 && s === 0 && seconds % 60 > 0) s = 1;

    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  },

  // Format duration in minutes to human readable
  formatDuration(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  },

  // Format duration in SECONDS to human readable (for timeout settings)
  formatSecondsAsDuration(seconds) {
    if (seconds === undefined || seconds === null || isNaN(seconds) || seconds <= 0) return '--';
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    if (mins >= 60) {
      const hours = Math.floor(mins / 60);
      const remainingMins = mins % 60;
      if (remainingMins > 0) return `${hours}h ${remainingMins}m`;
      return `${hours}h`;
    }
    if (secs === 0) return `${mins}m`;
    return `${mins}m ${secs}s`;
  },

  // Get WiFi signal quality from RSSI
  getSignalQuality(rssi) {
    if (rssi >= -50) return 'excellent';
    if (rssi >= -60) return 'good';
    if (rssi >= -70) return 'fair';
    return 'poor';
  },

  // Debounce function
  debounce(fn, delay) {
    let timeout;
    return (...args) => {
      clearTimeout(timeout);
      timeout = setTimeout(() => fn(...args), delay);
    };
  },

  // Throttle function
  throttle(fn, limit) {
    let inThrottle;
    return (...args) => {
      if (!inThrottle) {
        fn(...args);
        inThrottle = true;
        setTimeout(() => inThrottle = false, limit);
      }
    };
  },

  // Generate unique ID
  uid() {
    return Date.now().toString(36) + Math.random().toString(36).substring(2);
  },

  // Check if on mobile
  isMobile() {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || (window.innerWidth <= 768);
  },

  // Escape HTML to prevent XSS attacks
  escapeHtml(str) {
    if (typeof str !== 'string') return str;
    const escapeMap = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };
    return str.replace(/[&<>"']/g, char => escapeMap[char]);
  },

  // Parse URL query params
  getQueryParams() {
    const params = {};
    new URLSearchParams(window.location.search).forEach((value, key) => {
      params[key] = value;
    });
    return params;
  }
};

/* ============================================
   Premium Ripple Effect System
   ============================================ */
const Ripple = {
  init() {
    // Mobile trigger
    document.addEventListener('touchstart', (e) => this.create(e), { passive: true });
    // Desktop trigger
    document.addEventListener('mousedown', (e) => this.create(e));
  },

  create(e) {
    // Select targets for ripple
    // We target common interactive elements + any element with .ripple class
    const target = e.target.closest('.btn, .device-card, .header-btn, .mode-btn, .power-btn, .blind-quick-btn, .preset-btn, .ripple, .dock-btn, .link-option');

    if (!target) return;

    // Don't ripple if disabled
    if (target.disabled || target.classList.contains('disabled')) return;

    // Ensure container has relative positioning and overflow hidden
    // We add this class dynamically if not present to avoid messing up existing layout if possible,
    // but styles.css defines .ripple-container { position: relative; overflow: hidden; }
    if (!target.classList.contains('ripple-container')) {
      target.classList.add('ripple-container');
    }

    // Get coordinates
    const rect = target.getBoundingClientRect();
    const event = e.touches ? e.touches[0] : e;

    // Safety check for coordinates
    if (!event) return;

    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    // Create ripple element
    const ripple = document.createElement('span');
    ripple.className = 'ripple-effect';

    // Position center of ripple at touch point
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;

    // Add to DOM
    target.appendChild(ripple);

    // Clean up after animation
    setTimeout(() => {
      ripple.remove();
    }, 600);
  }
};

/* ============================================
   Page Transition System
   ============================================ */
const PageTransition = {
  init() {
    // 1. Create overlay if it doesn't exist
    if (!document.querySelector('.page-transition-overlay')) {
      const overlay = document.createElement('div');
      overlay.className = 'page-transition-overlay';
      document.body.appendChild(overlay);
    }

    // 2. Intercept link clicks
    document.addEventListener('click', (e) => {
      // Find closest anchor
      const link = e.target.closest('a');
      if (!link) return;

      const href = link.getAttribute('href');

      // Ignore:
      // - No href
      // - Hash links (#)
      // - Protocol links (mailto:, tel:)
      // - New tab links (_blank)
      // - Same page links
      if (!href ||
        href.startsWith('#') ||
        href.startsWith('mailto:') ||
        href.startsWith('tel:') ||
        href.startsWith('javascript:') ||
        link.target === '_blank') {
        return;
      }

      // Check if it's actually a navigation to a new page
      const currentUrl = window.location.href.split('#')[0];
      const targetUrl = new URL(href, window.location.href).href.split('#')[0];

      if (currentUrl === targetUrl) return;

      e.preventDefault();
      this.navigate(href);
    });

    // 3. Handle browser back/forward cache (bfcache)
    // If user swipes back, we need to ensure overlay is hidden
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) {
        const overlay = document.querySelector('.page-transition-overlay');
        if (overlay) overlay.classList.remove('active');
        document.body.style.opacity = '1';
      }
    });
  },

  navigate(url) {
    const overlay = document.querySelector('.page-transition-overlay');
    if (overlay) {
      // Fade out
      overlay.classList.add('active');

      // Wait for animation then navigate
      setTimeout(() => {
        window.location.href = url;
      }, 180); // Matches reduced CSS transition
    } else {
      window.location.href = url;
    }
  }
};

// ============================================
// Auto-Initialize Premium Features
// ============================================
document.addEventListener('DOMContentLoaded', () => {
  // Initialize Premium UI Systems
  setTimeout(() => {
    Ripple.init();
    PageTransition.init();

    // Ensure body is visible (handles case where CSS might hide it initially)
    document.body.style.opacity = '1';
  }, 10); // Minimal delay for DOM paint

  // Initialize network status monitoring
  Network.init();
});

// ============================================
// Double-Tap / Rapid-Click Prevention
// ============================================

function guardClick(btn, handler, cooldownMs = 400) {
  let blocked = false;
  btn.addEventListener('click', (e) => {
    if (blocked) { e.preventDefault(); return; }
    blocked = true;
    handler(e);
    setTimeout(() => { blocked = false; }, cooldownMs);
  });
}



// Expose premium components globally for non-modular browser environments
if (typeof window !== 'undefined') {
  window.Theme = Theme;
  window.Haptic = Haptic;
  window.Network = Network;
  if (typeof Toast !== 'undefined') window.Toast = Toast;
  if (typeof Modal !== 'undefined') window.Modal = Modal;
  if (typeof Storage !== 'undefined') window.Storage = Storage;
  if (typeof Utils !== 'undefined') window.Utils = Utils;
}

// Export for modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { Theme, Toast, Modal, Storage, DeviceList, Utils, Haptic, Network };
}
