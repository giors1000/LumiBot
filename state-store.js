/**
 * StateStore - Centralized Reactive Store for Device States
 * Version: 2.0.0
 * 
 * Provides a single source of truth for device states arriving from MQTT.
 * Eliminates race conditions by ensuring all UI components read from the same cached state 
 * and are notified simultaneously when data changes.
 * 
 * v2.0: Adds sessionStorage persistence so state survives page refreshes
 *       without waiting for MQTT to re-deliver retained messages.
 */
const StateStore = (function () {
    const STORAGE_KEY = 'zaylo-state-store';
    let stateCache = {};
    const listeners = {};
    let persistTimer = null;

    // ── Persistence Layer ──────────────────────────────────────
    function _persistNow() {
        if (persistTimer) {
            clearTimeout(persistTimer);
            persistTimer = null;
        }
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stateCache));
        } catch (e) {
            // sessionStorage full or unavailable — silently degrade
        }
    }

    function _persist() {
        if (persistTimer) return;
        persistTimer = setTimeout(_persistNow, 500);
    }

    function _restore() {
        try {
            const saved = sessionStorage.getItem(STORAGE_KEY);
            if (saved) {
                const parsed = JSON.parse(saved);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error('Stored state cache is not an object');
                }
                stateCache = parsed;
                // A persisted snapshot is useful for an immediate render, but it
                // cannot prove that the device is online in this browser session.
                // Never carry liveness timestamps/status across a page reload.
                Object.values(stateCache).forEach(state => {
                    if (!state || typeof state !== 'object') return;
                    state._online = undefined;
                    state._cacheIncomplete = true;
                    delete state._lastLiveStateAt;
                });
                console.info('[StateStore] Restored', Object.keys(stateCache).length, 'device state(s) from session');
            }
        } catch (e) {
            stateCache = {};
        }
    }

    // Restore on module load
    _restore();

    return {
        /**
         * Update the state for a specific device.
         * Merges new properties with existing ones.
         * @param {string} deviceId 
         * @param {object} newState 
         */
        update: function (deviceId, newState, meta = {}) {
            if (!deviceId || !newState || typeof newState !== 'object' || Array.isArray(newState)) return;

            if (!stateCache[deviceId]) {
                stateCache[deviceId] = {};
            }

            const cur = stateCache[deviceId];
            const hasSleepUpdate = Object.prototype.hasOwnProperty.call(newState, 'sleepHistory') ||
                Object.prototype.hasOwnProperty.call(newState, 'sleepHistoryTombstones');
            const previousState = {
                ...cur,
                config: cur.config ? { ...cur.config } : undefined,
                rules: cur.rules ? { ...cur.rules } : undefined,
                sleepHistory: hasSleepUpdate && Array.isArray(cur.sleepHistory)
                    ? cur.sleepHistory.map(entry => ({ ...entry }))
                    : cur.sleepHistory,
                sleepHistoryTombstones: hasSleepUpdate && Array.isArray(cur.sleepHistoryTombstones)
                    ? cur.sleepHistoryTombstones.map(entry => ({ ...entry }))
                    : cur.sleepHistoryTombstones
            };

            // Preserve old nested objects before shallow merge
            const oldConfig = stateCache[deviceId].config ? { ...stateCache[deviceId].config } : null;
            const oldRules = stateCache[deviceId].rules ? { ...stateCache[deviceId].rules } : null;

            // Shallow merge the state (covers most Zaylo payloads)
            Object.assign(stateCache[deviceId], newState);

            // If there's a nested config or rules, merge them deeply to avoid overwriting pieces missing from partial updates
            if (oldConfig || newState.config) {
                stateCache[deviceId].config = { ...(oldConfig || {}), ...(newState.config || {}) };
            }
            if (oldRules || newState.rules) {
                stateCache[deviceId].rules = { ...(oldRules || {}), ...(newState.rules || {}) };
            }

            const event = {
                source: meta.source || 'local',
                messageType: meta.messageType || null,
                retained: meta.retained === true,
                receivedAt: Number(meta.receivedAt) || Date.now(),
                fields: Array.isArray(meta.fields) ? [...meta.fields] : Object.keys(newState),
                payload: meta.payload,
                previousState
            };

            // Only a live, non-retained state packet makes a cached snapshot
            // complete. Availability alone confirms connectivity, not state.
            if (event.source === 'mqtt' &&
                event.messageType === 'state' &&
                !event.retained) {
                stateCache[deviceId]._cacheIncomplete = false;
            }

            // Persist to sessionStorage
            _persist();

            // Notify all subscribers
            if (listeners[deviceId]) {
                listeners[deviceId].forEach(callback => {
                    try {
                        callback(stateCache[deviceId], event);
                    } catch (error) {
                        console.error('[StateStore] Subscriber failed:', error);
                    }
                });
            }

            // --- Trigger Automation Engine Reactively ---
            // Guard: Only schedule evaluation if the engine has active rules
            // (Zaylo Slide V6 firmware handles automations natively, so client-side is often a no-op)
            if (typeof AutomationEngine !== 'undefined' && AutomationEngine.evaluate) {
                const shouldEvaluate = typeof AutomationEngine.hasActiveRules === 'function'
                    ? AutomationEngine.hasActiveRules()
                    : true; // Fallback: always evaluate if method doesn't exist

                if (shouldEvaluate && !StateStore._evalTimer) {
                    StateStore._evalTimer = setTimeout(async () => {
                        try {
                            await AutomationEngine.evaluate();
                        } catch (error) {
                            console.error('[StateStore] Automation evaluation failed:', error);
                        } finally {
                            StateStore._evalTimer = null;
                        }
                    }, 100);
                }
            }
        },

        /**
         * Subscribe to state changes for a device.
         * @param {string} deviceId 
         * @param {function} callback - Called with the state object when it updates
         * @returns {function} Unsubscribe function
         */
        subscribe: function (deviceId, callback) {
            if (!deviceId || typeof callback !== 'function') return () => { };

            if (!listeners[deviceId]) {
                listeners[deviceId] = [];
            }
            listeners[deviceId].push(callback);

            let timerId = null;

            // Immediately fire callback if we already have state
            if (stateCache[deviceId]) {
                // Use setTimeout to ensure callback is always asynchronous, preventing UI lockups on registration
                timerId = setTimeout(() => {
                    try {
                        callback(stateCache[deviceId], {
                            source: 'restore',
                            messageType: 'cache',
                            retained: true,
                            receivedAt: Date.now(),
                            fields: Object.keys(stateCache[deviceId])
                        });
                    } catch (error) {
                        console.error('[StateStore] Subscriber failed:', error);
                    }
                }, 0);
            }

            // Return unsubscribe function
            return () => {
                if (timerId) clearTimeout(timerId);
                listeners[deviceId] = listeners[deviceId].filter(cb => cb !== callback);
            };
        },

        /**
         * Get the current state synchronously.
         * @param {string} deviceId 
         * @returns {object|null}
         */
        get: function (deviceId) {
            return stateCache[deviceId] || null;
        },

        flush: function () {
            _persistNow();
        },

        /**
         * Clear all state and listeners (for logout/reset)
         */
        clear: function () {
            if (persistTimer) {
                clearTimeout(persistTimer);
                persistTimer = null;
            }
            Object.keys(stateCache).forEach(k => delete stateCache[k]);
            Object.keys(listeners).forEach(k => delete listeners[k]);
            try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) {}
        }
    };
})();

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => StateStore.flush());
}

if (typeof window !== 'undefined') {
    window.StateStore = StateStore;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { StateStore };
}
