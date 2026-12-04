/**
 * Zaylo - Firebase Authentication Module
 * Handles user authentication with Firebase
 */

// Firebase configuration (from user's config)
const firebaseConfig = {
    apiKey: "AIzaSyDHbA6qr9oyjQpry_Q61CBNhbp4sur6ppg",
    authDomain: "lumibot-1bd34.firebaseapp.com",
    projectId: "lumibot-1bd34",
    storageBucket: "lumibot-1bd34.firebasestorage.app",
    messagingSenderId: "382264523843",
    appId: "1:382264523843:web:0ee865245009f20209e8f6",
    measurementId: "G-HPH12B7J7P"
};

// Auth module
const Auth = {
    app: null,
    auth: null,
    user: null,
    initialized: false,
    _initPromise: null,  // Track ongoing init to prevent race conditions
    authStateResolved: false,  // True once initial auth state is determined
    _authReadyWaiters: new Set(), // All concurrent callers waiting for initial auth state

    _markAuthReady() {
        if (!this.authStateResolved) {
            this.authStateResolved = true;
        }
        this._authReadyWaiters.forEach(resolve => {
            try { resolve(); } catch (e) { /* a waiter cannot block the others */ }
        });
        this._authReadyWaiters.clear();
    },

    /**
     * Initialize Firebase
     */
    async init() {
        // If already initialized, return immediately
        if (this.initialized) return;

        // If init is in progress, wait for it
        if (this._initPromise) {
            return this._initPromise;
        }

        // Create and track the init promise
        this._initPromise = this._doInit();
        try {
            await this._initPromise;
        } catch (error) {
            console.error('[Auth] Init failed with error:', error);
            this.initialized = false;
            throw error;
        } finally {
            this._initPromise = null;
        }
    },

    /**
     * Internal init implementation
     */
    async _doInit() {
        // CRITICAL: Check protocol to prevent crash on file://
        if (window.location.protocol === 'file:') {
            console.warn('[Auth] Running on file:// protocol - Firebase skipped to prevent errors.');
            console.warn('[Auth] Please use "start_server.bat" for full functionality.');
            // Mock auth state resolved to allow app to load in offline mode
            this.initialized = true; // Mark as initialized (offline mode)
            this._markAuthReady();
            return;
        }

        try {
            console.log('[Auth] Initializing Firebase (compat SDK)...');

            // CRITICAL FIX: Use the compat API that is already loaded via <script> tags
            // in the HTML pages (firebase-app-compat.js, firebase-auth-compat.js).
            // Previously this used dynamic import() to load ES modules, which conflicts
            // with the compat scripts and causes double-initialization / ghost loading.
            if (typeof firebase === 'undefined') {
                throw new Error('Firebase compat SDK not loaded');
            }

            // Initialize Firebase app (compat API) - only if not already initialized
            if (!firebase.apps.length) {
                this.app = firebase.initializeApp(firebaseConfig);
            } else {
                this.app = firebase.app();
            }
            this.auth = firebase.auth();

            // Initialize Analytics if supported and loaded
            if (typeof firebase.analytics === 'function') {
                try {
                    this.analytics = firebase.analytics();
                    console.log('[Auth] Firebase Analytics initialized');
                } catch (e) {
                    console.warn('[Auth] Firebase Analytics initialization failed (adblocker/settings):', e.message);
                }
            }

            console.log('[Auth] Firebase app initialized (compat)');

            // Store compat methods as bound wrappers for consistent API
            this._signInWithEmailAndPassword = (auth, email, password) => auth.signInWithEmailAndPassword(email, password);
            this._signInWithPopup = (auth, provider) => auth.signInWithPopup(provider);
            this._GoogleAuthProvider = firebase.auth.GoogleAuthProvider;
            this._signOut = (auth) => auth.signOut();
            this._createUserWithEmailAndPassword = (auth, email, password) => auth.createUserWithEmailAndPassword(email, password);
            this._sendPasswordResetEmail = (auth, email) => auth.sendPasswordResetEmail(email);

            console.log('[Auth] Auth methods ready (compat)');

            // Listen for auth state changes
            this.auth.onAuthStateChanged((user) => {
                this.user = user;

                // Mark auth state as resolved on first callback
                if (!this.authStateResolved) {
                    console.log('[Auth] Auth state resolved');
                    this._markAuthReady();
                }

                this._onAuthStateChange(user);
            });

            this.initialized = true;
            console.log('[Auth] Firebase initialized successfully (compat)');

        } catch (error) {
            console.error('[Auth] Firebase init error:', error);
            console.error('[Auth] Error details:', {
                name: error.name,
                message: error.message,
                stack: error.stack
            });
            this.initialized = false;
            throw error;
        }
    },

    /**
     * Sign in with email and password
     */
    async signInWithEmail(email, password) {
        if (!this.initialized) await this.init();

        // Safety check - ensure Firebase is properly initialized
        if (!this._signInWithEmailAndPassword) {
            console.error('[Auth] Firebase not initialized properly - signInWithEmailAndPassword not available');
            return { success: false, error: 'Authentication service unavailable. Please refresh and try again.' };
        }

        try {
            const result = await this._signInWithEmailAndPassword(this.auth, email, password);
            console.log('[Auth] Signed in:', result.user.email);
            return { success: true, user: result.user };
        } catch (error) {
            console.error('[Auth] Sign in error:', error);
            return { success: false, error: this._parseError(error) };
        }
    },

    /**
     * Sign in with Google
     */
    async signInWithGoogle() {
        if (!this.initialized) await this.init();

        // Safety check - ensure Firebase is properly initialized
        if (!this._signInWithPopup || !this._GoogleAuthProvider) {
            console.error('[Auth] Firebase not initialized properly - Google sign-in not available');
            return { success: false, error: 'Authentication service unavailable. Please refresh and try again.' };
        }

        try {
            const provider = new this._GoogleAuthProvider();
            const result = await this._signInWithPopup(this.auth, provider);
            console.log('[Auth] Google sign in:', result.user.email);
            return { success: true, user: result.user };
        } catch (error) {
            console.error('[Auth] Google sign in error:', error);
            return { success: false, error: this._parseError(error) };
        }
    },

    /**
     * Create new account with email
     */
    async createAccount(email, password) {
        if (!this.initialized) await this.init();

        // Safety check - ensure Firebase is properly initialized
        if (!this._createUserWithEmailAndPassword) {
            console.error('[Auth] Firebase not initialized properly - createAccount not available');
            return { success: false, error: 'Authentication service unavailable. Please refresh and try again.' };
        }

        try {
            const result = await this._createUserWithEmailAndPassword(this.auth, email, password);
            console.log('[Auth] Account created:', result.user.email);
            return { success: true, user: result.user };
        } catch (error) {
            console.error('[Auth] Create account error:', error);
            return { success: false, error: this._parseError(error) };
        }
    },

    /**
     * Send password reset email
     */
    async sendPasswordReset(email) {
        if (!this.initialized) await this.init();

        if (window.location.protocol === 'file:') {
            console.log('[Auth] Mocking password reset email for local testing:', email);
            return new Promise(resolve => setTimeout(() => resolve({ success: true }), 1000));
        }

        if (!this._sendPasswordResetEmail) {
            console.error('[Auth] Firebase not initialized properly - sendPasswordResetEmail not available');
            return { success: false, error: 'Authentication service unavailable. Please refresh and try again.' };
        }

        try {
            await this._sendPasswordResetEmail(this.auth, email);
            console.log('[Auth] Password reset email sent:', email);
            return { success: true };
        } catch (error) {
            console.error('[Auth] Password reset error:', error);
            return { success: false, error: this._parseError(error) };
        }
    },

    /**
     * Sign out
     */
    async signOut() {
        if (!this.initialized) await this.init();

        // Safety check - ensure Firebase is properly initialized
        if (!this._signOut) {
            console.error('[Auth] Firebase not initialized properly - signOut not available');
            return { success: false, error: 'Authentication service unavailable. Please refresh and try again.' };
        }

        try {
            // CRITICAL: Clear home caching so next user doesn't see ghost data
            try {
                localStorage.removeItem('zaylo-activeHomeId');
                localStorage.removeItem('zaylo-homeName');
                if (typeof HomeService !== 'undefined') HomeService.clearCache();
            } catch(e) {}

            await this._signOut(this.auth);
            console.log('[Auth] Signed out');
            return { success: true };
        } catch (error) {
            console.error('[Auth] Sign out error:', error);
            return { success: false, error: this._parseError(error) };
        }
    },

    /**
     * Check if user is authenticated
     */
    isAuthenticated() {
        return this.user !== null;
    },

    /**
     * Get current user
     */
    getUser() {
        return this.user;
    },

    /**
     * Hard startup barrier for protected pages. Resolves only after Firebase
     * has delivered its first auth-state callback, then returns the confirmed
     * user (or null). The auth-state handler owns redirects; callers must stop
     * page initialization immediately when this returns null.
     */
    async requireUser() {
        await this.waitForAuthReady();
        return this.getUser() || null;
    },

    /**
     * Wait for auth state to be determined (non-polling)
     * Returns immediately if auth state is already known
     * @returns {Promise<void>}
     */
    async waitForAuthReady() {
        // Already resolved - return immediately
        if (this.authStateResolved) {
            return;
        }

        // Not initialized yet - init first
        if (!this.initialized) {
            await this.init();
        }

        // If still not resolved, wait for the callback
        if (!this.authStateResolved) {
            return new Promise(resolve => this._authReadyWaiters.add(resolve));
        }
    },

    /**
     * Handle auth state changes
     */
    _onAuthStateChange(user) {
        const path = window.location.pathname;
        const href = window.location.href;
        // Robust check for auth page (handles both file:// and http://)
        const isAuthPage = path.includes('auth.html') || href.includes('auth.html');

        if (user) {
            // User is signed in
            console.log('[Auth] User authenticated:', user.email);

            // If on auth page, redirect to app
            if (isAuthPage) {
                console.log('[Auth] Redirecting to App...');
                this._redirectToApp();
            }
        } else {
            // User is signed out
            console.log('[Auth] User not authenticated');

            // If NOT on auth page, redirect to auth
            if (!isAuthPage) {
                console.log('[Auth] Redirecting to Auth...');
                this._redirectToAuth();
            }
        }
    },

    /**
     * Redirect to main app
     */
    _redirectToApp() {
        let target = 'index.html';
        try {
            const saved = sessionStorage.getItem('zaylo-auth-return-to');
            if (saved) {
                const parsed = new URL(saved, window.location.origin);
                if (parsed.origin === window.location.origin && !parsed.pathname.includes('auth.html')) {
                    target = `${parsed.pathname}${parsed.search}${parsed.hash}`;
                }
                sessionStorage.removeItem('zaylo-auth-return-to');
            }
        } catch (e) { /* use dashboard fallback */ }
        // Animate out the card before redirect
        const card = document.querySelector('.auth-card');
        if (card) {
            card.style.animation = 'scaleIn 0.4s var(--spring) reverse forwards';
            setTimeout(() => {
                window.location.href = target;
            }, 400);
        } else {
            window.location.href = target;
        }
    },

    /**
     * Redirect to auth page
     */
    _redirectToAuth() {
        try {
            const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            sessionStorage.setItem('zaylo-auth-return-to', returnTo);
        } catch (e) { /* session storage unavailable */ }
        window.location.href = 'auth.html';
    },

    /**
     * Parse Firebase error to user-friendly message
     */
    _parseError(error) {
        const errorMessages = {
            'auth/invalid-email': 'Please enter a valid email address.',
            'auth/user-disabled': 'This account has been disabled.',
            'auth/user-not-found': 'No account found with this email.',
            'auth/wrong-password': 'Incorrect password. Please try again.',
            'auth/invalid-credential': 'Invalid email or password.',
            'auth/email-already-in-use': 'An account with this email already exists.',
            'auth/weak-password': 'Password should be at least 6 characters.',
            'auth/network-request-failed': 'Network error. Please check your connection.',
            'auth/too-many-requests': 'Too many attempts. Please try again later.',
            'auth/popup-closed-by-user': 'Sign-in popup was closed.',
            'auth/cancelled-popup-request': 'Sign-in was cancelled.',
            'auth/popup-blocked': 'Sign-in popup was blocked. Please allow popups.'
        };

        return errorMessages[error.code] || error.message || 'An error occurred. Please try again.';
    }
};

// ============================================
// Auto-initialize Firebase on page load
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
    try {
        await Auth.init();
        console.log('[Auth] Firebase initialized successfully');
    } catch (error) {
        console.error('[Auth] Failed to initialize Firebase:', error);
    }
});

// Export for modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Auth };
}
