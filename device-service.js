/**
 * Zaylo - Firebase Device Service
 * Handles device storage in Firebase Firestore linked to homes (multi-user)
 * 
 * Firestore Structure:
 * homes/{homeId}/devices/{deviceId}
 *   - id: string (4-char device ID)
 *   - name: string
 *   - type: string (optional, 'lumibot' or 'blind')
 *   - addedAt: timestamp
 *
 * NOTE: saveDeviceOrder / getDeviceOrder remain on users/{userId}
 * because device order is a per-user preference, not shared.
 */

const DeviceService = {
    db: null,
    _initialized: false,
    _initPromise: null,
    // Resolved document refs keyed by `${homeId}/${cleanId}`. Avoids re-scanning
    // the whole devices collection on every update (the scan only exists to find
    // legacy docs whose raw ID differs from the normalized one).
    _docRefCache: new Map(),

    /**
     * Initialize Firestore connection
     * Must be called after Auth.init()
     */
    async init() {
        if (this._initialized) return;
        if (this._initPromise) return this._initPromise;

        this._initPromise = this._doInit();
        try {
            await this._initPromise;
            if (!this._initialized || !this.db) {
                throw new Error('Firestore did not initialize');
            }
        } finally {
            // A transient SDK/auth load failure must be retryable later in the
            // same page session.
            this._initPromise = null;
        }
    },

    async _doInit() {
        try {
            // Wait for Auth to be initialized first
            if (!Auth.initialized) {
                if (window.DEBUG) console.log('[DeviceService] Waiting for Auth to initialize...');
                await Auth.init();
            }

            // CRITICAL FIX: Use the compat API (firebase.firestore()) that is already
            // loaded via <script> tags in the HTML pages (firebase-firestore-compat.js).
            if (typeof firebase === 'undefined' || typeof firebase.firestore !== 'function') {
                throw new Error('Firebase Firestore compat SDK not loaded');
            }

            // Get Firestore instance from existing Firebase app
            if (!Auth.app) {
                throw new Error('Auth not initialized');
            }

            this.db = firebase.firestore();
            this._initialized = true;
            if (window.DEBUG) console.log('[DeviceService] Firestore initialized (compat)');

        } catch (error) {
            console.error('[DeviceService] Init error:', error);
            throw error;
        }
    },

    /**
     * Get devices collection reference for a home
     * @param {string} homeId - Home ID
     */
    _getDevicesCollection(homeId) {
        return this.db.collection('homes').doc(homeId).collection('devices');
    },

    /**
     * Subscribe to real-time updates for a SINGLE device
     * @param {string} homeId - Home ID
     * @param {string} deviceId - Device ID to watch
     * @param {function} onUpdate - Callback with device object
     * @returns {function} Unsubscribe function
     */
    async subscribeToDevice(homeId, deviceId, onUpdate) {
        if (!this._initialized) await this.init();
        if (!homeId || !deviceId) return () => { };

        const targetCleanId = deviceId.toUpperCase().replace(/[^A-F0-9]/g, '');

        try {
            // Resolve legacy mixed-format ids once, then subscribe to exactly one
            // document. A collection listener scaled every single-device page
            // with the total number of devices in the home.
            const deviceRef = await this._resolveDeviceRef(homeId, targetCleanId);
            return deviceRef.onSnapshot((snapshot) => {
                if (!snapshot.exists) {
                    onUpdate(null);
                    return;
                }
                onUpdate({ ...snapshot.data(), id: targetCleanId });
            }, (error) => {
                console.error('[DeviceService] Device subscription error:', error);
            });
        } catch (error) {
            console.error('[DeviceService] Device subscribe setup error:', error);
            return () => { };
        }
    },

    /**
     * Subscribe to real-time device updates for a home
     * @param {string} homeId - Home ID
     * @param {function} onUpdate - Callback with devices array
     * @returns {function} Unsubscribe function
     */
    async subscribeToDevices(homeId, onUpdate) {
        if (!this._initialized) await this.init();
        if (!homeId) return () => { };

        try {
            const devicesCol = this._getDevicesCollection(homeId);

            return devicesCol.onSnapshot((snapshot) => {
                const devices = [];
                snapshot.forEach(doc => {
                    const rawId = doc.id;
                    const cleanId = rawId.toUpperCase().replace(/[^A-F0-9]/g, '');

                    // Filter out devices with unrecognized ID formats from the UI,
                    // but NEVER delete them from the database — the format may change
                    // with future firmware updates (e.g. lowercase hex, hyphens, shorter IDs).
                    if (rawId.includes('?') || cleanId === '' || !/^[A-F0-9]+$/i.test(cleanId) || cleanId.length < 4) {
                        console.warn(`[DeviceService] ⚠️ Skipping unrecognized device ID (not deleting): "${rawId}"`);
                        return; // Skip adding to local list
                    }

                    devices.push({ id: cleanId, ...doc.data() });
                });

                // Client-side sort to avoid Firebase index/permission errors
                devices.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

                onUpdate(devices);
            }, (error) => {
                console.error('[DeviceService] Subscription error:', error);
            });
        } catch (error) {
            console.error('[DeviceService] Subscribe setup error:', error);
            return () => { };
        }
    },

    /**
     * Get all devices for a home
     * @param {string} homeId - Home ID
     * @returns {Array} array of device objects
     */
    async getDevices(homeId) {
        if (!this._initialized) await this.init();
        if (!homeId) {
            console.warn('[DeviceService] No home ID provided');
            return [];
        }

        try {
            const devicesCol = this._getDevicesCollection(homeId);
            const snapshot = await devicesCol.get();

            const devices = [];
            snapshot.forEach(doc => {
                const cleanId = doc.id.toUpperCase().replace(/[^A-F0-9]/g, '');
                if (cleanId) {
                    devices.push({ id: cleanId, ...doc.data() });
                } else {
                    console.warn(`[DeviceService] Skipping invalid/corrupt device ID in Firebase: "${doc.id}"`);
                }
            });

            // Client-side sort
            devices.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

            if (window.DEBUG) console.log(`[DeviceService] Loaded ${devices.length} devices for home`);
            return devices;

        } catch (error) {
            console.error('[DeviceService] Error loading devices:', error);
            return [];
        }
    },

    /**
     * Get a single device from a home
     * @param {string} homeId - Home ID
     * @param {string} deviceId - Device ID to get
     * @returns {object|null} Device object or null if not found
     */
    async getDevice(homeId, deviceId) {
        if (!this._initialized) await this.init();
        if (!homeId || !deviceId) {
            console.warn('[DeviceService] getDevice: No home ID or device ID provided', { homeId: !!homeId, deviceId: !!deviceId });
            return null;
        }

        const targetCleanId = deviceId.toUpperCase().replace(/[^A-F0-9]/g, '');

        if (window.DEBUG) {
            console.log('[DeviceService] getDevice called:');
            console.log('[DeviceService]   homeId:', homeId);
            console.log('[DeviceService]   deviceId:', targetCleanId);
        }

        try {
            const deviceRef = await this._resolveDeviceRef(homeId, targetCleanId);
            const snapshot = await deviceRef.get();

            if (snapshot.exists) {
                return { ...snapshot.data(), id: targetCleanId };
            } else {
                if (window.DEBUG) console.log('[DeviceService] ⚠️ Device NOT found in Firebase:', targetCleanId);
                return null;
            }
        } catch (error) {
            console.error('[DeviceService] ❌ Error loading device:', error);
            return null;
        }
    },

    /**
     * Add a device to a home's collection
     * @param {string} homeId - Home ID
     * @param {object} device - Device object with id and name
     * @returns {boolean} Success status
     */
    async addDevice(homeId, device) {
        if (!this._initialized) await this.init();
        if (!homeId || !device || !device.id) {
            console.error('[DeviceService] Invalid parameters for addDevice');
            return false;
        }

        const id = device.id.toUpperCase().replace(/[^A-F0-9]/g, '');

        try {
            const deviceRef = this._getDevicesCollection(homeId).doc(id);

            // Strict sanitization
            const defaultName = device.type === 'blind' ? `Blinds-${id}` : `Zaylo-${id}`;
            const rawName = device.name || defaultName;
            const cleanName = rawName.replace(/[^a-zA-Z0-9\s\-_]/g, '').trim() || defaultName;

            const deviceData = {
                id: id,
                name: cleanName
            };

            // Preserve device type (e.g., 'blind')
            if (device.type) deviceData.type = device.type;

            // Optional Servo Calibration Data (from Setup Wizard)
            if (device.angleOn !== undefined) deviceData.angleOn = device.angleOn;
            if (device.angleOff !== undefined) deviceData.angleOff = device.angleOff;

            // Re-provisioning is an update, not a replacement. Preserve sleep
            // history, automations, calibration/config written by newer
            // firmware, and the original installation timestamp.
            await this.db.runTransaction(async transaction => {
                const existing = await transaction.get(deviceRef);
                if (!existing.exists) deviceData.addedAt = Date.now();
                transaction.set(deviceRef, deviceData, { merge: true });
            });
            // A reprovision writes the canonical id. Replace any cached legacy
            // reference so direct reads in this session observe the new doc.
            this._docRefCache.set(`${homeId}/${id}`, deviceRef);

            if (window.DEBUG) console.log(`[DeviceService] Added device ${id} to home ${homeId}`);
            return true;

        } catch (error) {
            console.error('[DeviceService] Error adding device:', error);
            return false;
        }
    },

    // ── Pending registrations ───────────────────────────────────────────
    // addDevice() can fail transiently right after setup (offline, auth not
    // ready, Firestore hiccup). The dashboard's Firebase merge only preserves
    // local-only devices for 5 minutes, so a silently-lost registration makes
    // the blind VANISH from the dashboard later. Failed adds are queued here
    // and retried on the next app load via flushPendingRegistrations().
    _PENDING_REG_KEY: 'zaylo-pending-device-reg',

    _currentUserId() {
        try {
            if (typeof Auth !== 'undefined') {
                const user = typeof Auth.getUser === 'function' ? Auth.getUser() : Auth.user;
                return user && user.uid ? String(user.uid) : null;
            }
        } catch (e) { /* auth is not available on every test/offline page */ }
        return null;
    },

    _readQueue(key) {
        try {
            const parsed = JSON.parse(localStorage.getItem(key) || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    },

    _writeQueue(key, entries) {
        try {
            if (entries.length) localStorage.setItem(key, JSON.stringify(entries));
            else localStorage.removeItem(key);
            return true;
        } catch (e) {
            console.warn('[DeviceService] Could not persist retry queue:', e.message || e);
            return false;
        }
    },

    queuePendingRegistration(device, homeId = (typeof window !== 'undefined' ? window.activeHomeId : null)) {
        if (!device || !device.id) return;
        const uid = this._currentUserId();
        const normalizedHomeId = homeId ? String(homeId) : null;
        const id = String(device.id).toUpperCase();
        const list = this._readQueue(this._PENDING_REG_KEY);
        const next = list.filter(entry => {
            const queuedDevice = entry && entry.device;
            return !(queuedDevice && queuedDevice.id === id &&
                entry.uid === uid && entry.homeId === normalizedHomeId);
        });
        next.push({ uid, homeId: normalizedHomeId, device: { ...device, id } });
        const stored = this._writeQueue(this._PENDING_REG_KEY, next.slice(-100));
        console.warn(`[DeviceService] Registration of ${id} queued for its original account/home`);
        return stored;
    },

    /**
     * addDevice that NEVER silently loses the registration: a failure (or a
     * missing homeId — auth/home not ready yet) queues the device for retry.
     * @returns {boolean} true when written to Firestore now
     */
    async addDeviceReliably(homeId, device) {
        if (!homeId) {
            this.queuePendingRegistration(device, null);
            return false;
        }
        const ok = await this.addDevice(homeId, device); // returns false, never throws
        if (!ok) this.queuePendingRegistration(device, homeId);
        return ok;
    },

    /** Retry any registrations that failed at setup time. Call once the home is known. */
    async flushPendingRegistrations(homeId) {
        if (!homeId) return;
        const list = this._readQueue(this._PENDING_REG_KEY);
        if (!Array.isArray(list) || !list.length) return;

        const uid = this._currentUserId();
        const remaining = [];
        for (const entry of list) {
            // Old unscoped queue entries are deliberately retained instead of
            // being guessed into whichever account/home happens to be active.
            if (!entry || !entry.device || !entry.device.id ||
                entry.uid !== uid || entry.homeId !== String(homeId)) {
                remaining.push(entry);
                continue;
            }
            const ok = await this.addDevice(homeId, entry.device);
            if (ok) {
                console.log(`[DeviceService] Recovered queued registration for ${entry.device.id}`);
            } else {
                remaining.push(entry);
            }
        }
        this._writeQueue(this._PENDING_REG_KEY, remaining);
    },

    // Cloud state writes that have already been confirmed by a device must not
    // disappear merely because Firestore is temporarily unavailable.
    _PENDING_UPDATE_KEY: 'zaylo-pending-device-updates-v1',

    queuePendingUpdate(homeId, deviceId, updates) {
        const uid = this._currentUserId();
        if (!uid || !homeId || !deviceId || !updates || typeof updates !== 'object') return false;
        const id = String(deviceId).toUpperCase().replace(/[^A-F0-9]/g, '');
        const list = this._readQueue(this._PENDING_UPDATE_KEY);
        const existing = list.find(entry => entry.uid === uid && entry.homeId === String(homeId) && entry.deviceId === id);
        if (existing) {
            existing.updates = { ...(existing.updates || {}), ...updates };
            existing.updatedAt = Date.now();
        } else {
            list.push({ uid, homeId: String(homeId), deviceId: id, updates: { ...updates }, updatedAt: Date.now() });
        }
        return this._writeQueue(this._PENDING_UPDATE_KEY, list.slice(-100));
    },

    async updateDeviceReliably(homeId, deviceId, updates) {
        const ok = await this.updateDevice(homeId, deviceId, updates);
        if (!ok && !this.queuePendingUpdate(homeId, deviceId, updates)) {
            const error = new Error('Cloud sync failed and could not be queued');
            error.cloudQueueFailed = true;
            throw error;
        }
        return ok;
    },

    async flushPendingUpdates(homeId) {
        if (!homeId) return;
        const uid = this._currentUserId();
        const list = this._readQueue(this._PENDING_UPDATE_KEY);
        if (!list.length) return;
        const remaining = [];
        for (const entry of list) {
            if (!entry || entry.uid !== uid || entry.homeId !== String(homeId)) {
                remaining.push(entry);
                continue;
            }
            const ok = await this.updateDevice(homeId, entry.deviceId, entry.updates);
            if (!ok) remaining.push(entry);
        }
        this._writeQueue(this._PENDING_UPDATE_KEY, remaining);
    },

    /**
     * Remove a device from a home's collection
     * @param {string} homeId - Home ID
     * @param {string} deviceId - Device ID to remove
     * @returns {boolean} Success status
     */
    async removeDevice(homeId, deviceId) {
        if (!this._initialized) await this.init();
        if (!homeId || !deviceId) {
            console.error('[DeviceService] Invalid parameters for removeDevice');
            return false;
        }

        const targetCleanId = deviceId.toUpperCase().replace(/[^A-F0-9]/g, '');
        this._docRefCache.delete(`${homeId}/${targetCleanId}`);

        try {
            if (window.DEBUG) console.log(`[DeviceService] Removing device matching clean ID ${targetCleanId} from home ${homeId}...`);
            const devicesCol = this._getDevicesCollection(homeId);
            const snapshot = await devicesCol.get();
            
            let deleteCount = 0;
            const deletePromises = [];
            
            snapshot.forEach(doc => {
                const docId = doc.id;
                const docCleanId = docId.toUpperCase().replace(/[^A-F0-9]/g, '');
                
                if (docCleanId === targetCleanId) {
                    if (window.DEBUG) console.log(`[DeviceService] Found matching document "${docId}" for clean ID "${targetCleanId}". Deleting...`);
                    deletePromises.push(doc.ref.delete());
                    deleteCount++;
                }
            });
            
            if (deleteCount > 0) {
                await Promise.all(deletePromises);
                if (window.DEBUG) console.log(`[DeviceService] ✅ Successfully removed ${deleteCount} document(s) from Firebase`);
                return true;
            } else {
                // Try fallback deletion for exact uppercase ID if no scan matches
                const fallbackRef = devicesCol.doc(deviceId.toUpperCase().trim());
                await fallbackRef.delete();
                if (window.DEBUG) console.log(`[DeviceService] Clean ID scan found no matches. Tried fallback deletion for: ${deviceId}`);
                return true;
            }

        } catch (error) {
            console.error('[DeviceService] ❌ Error removing device:', error);
            return false;
        }
    },

    /**
     * Resolve (and cache) the document ref for a device. Fast path: the doc id
     * already IS the clean id — one direct read, no collection scan. The legacy
     * scan (docs created with messy raw ids) runs at most ONCE per device per
     * session; previously it ran on EVERY update, costing a full collection
     * read per write.
     * @returns {object} Firestore DocumentReference (created-on-write if new)
     */
    async _resolveDeviceRef(homeId, targetCleanId) {
        const cacheKey = `${homeId}/${targetCleanId}`;
        const cached = this._docRefCache.get(cacheKey);
        if (cached) return cached;

        const devicesCol = this._getDevicesCollection(homeId);
        const direct = devicesCol.doc(targetCleanId);
        const directSnap = await direct.get();
        if (directSnap.exists) {
            this._docRefCache.set(cacheKey, direct);
            return direct;
        }

        // Legacy fallback: a doc whose raw id normalizes to the same clean id.
        const snapshot = await devicesCol.get();
        let matched = null;
        snapshot.forEach(doc => {
            const docCleanId = doc.id.toUpperCase().replace(/[^A-F0-9]/g, '');
            if (docCleanId === targetCleanId) matched = doc.ref;
        });

        const resolved = matched || direct; // direct ref creates the doc on write
        this._docRefCache.set(cacheKey, resolved);
        return resolved;
    },

    /**
     * Update a device's properties
     * @param {string} homeId - Home ID
     * @param {string} deviceId - Device ID to update
     * @param {object} updates - Object with properties to update
     * @returns {boolean} Success status
     */
    async updateDevice(homeId, deviceId, updates) {
        if (!this._initialized) await this.init();
        if (!homeId || !deviceId || !updates) {
            console.error('[DeviceService] Invalid parameters for updateDevice');
            return false;
        }

        const targetCleanId = deviceId.toUpperCase().replace(/[^A-F0-9]/g, '');

        try {
            const deviceRef = await this._resolveDeviceRef(homeId, targetCleanId);
            // update() intentionally fails if a stale page targets a deleted
            // device; set(..., merge) previously resurrected removed devices.
            await deviceRef.update(updates);
            if (window.DEBUG) console.log(`[DeviceService] ✅ Successfully updated device ${targetCleanId} in Firebase`);
            return true;
        } catch (error) {
            console.error('[DeviceService] ❌ Error updating device:', error);
            return false;
        }
    },

    /**
     * Check if a device exists in a home
     * @param {string} homeId - Home ID
     * @param {string} deviceId - Device ID to check
     * @returns {boolean} Whether device exists
     */
    async deviceExists(homeId, deviceId) {
        if (!this._initialized) await this.init();
        if (!homeId || !deviceId) return false;

        try {
            const device = await this.getDevice(homeId, deviceId);
            return device !== null;
        } catch (error) {
            console.error('[DeviceService] Error checking device existence:', error);
            return false;
        }
    },

    /**
     * Save device display order for a user (per-user preference, NOT per-home)
     * @param {string} userId - Firebase user ID
     * @param {Array<string>} orderedIds - Array of device IDs in display order
     * @returns {boolean} Success status
     */
    async saveDeviceOrder(userId, orderedIds) {
        if (!this._initialized) await this.init();
        if (!userId || !Array.isArray(orderedIds)) {
            console.error('[DeviceService] Invalid parameters for saveDeviceOrder');
            return false;
        }

        try {
            const userRef = this.db.collection('users').doc(userId);
            await userRef.set({ deviceOrder: orderedIds }, { merge: true });
            if (window.DEBUG) console.log(`[DeviceService] ✅ Device order saved (${orderedIds.length} devices)`);
            return true;
        } catch (error) {
            console.error('[DeviceService] ❌ Error saving device order:', error);
            return false;
        }
    },

    /**
     * Get saved device display order for a user (per-user preference)
     * @param {string} userId - Firebase user ID
     * @returns {Array<string>|null} Array of device IDs in order, or null
     */
    async getDeviceOrder(userId) {
        if (!this._initialized) await this.init();
        if (!userId) return null;

        try {
            const userRef = this.db.collection('users').doc(userId);
            const docSnap = await userRef.get();

            if (docSnap.exists) {
                const data = docSnap.data();
                return data.deviceOrder || null;
            }
            return null;
        } catch (error) {
            console.error('[DeviceService] Error loading device order:', error);
            return null;
        }
    },

    /**
     * @deprecated This function is no longer used.
     */
    async syncFromLocalStorage(userId) {
        console.warn('[DeviceService] ⚠️ syncFromLocalStorage is DEPRECATED - Firebase is source of truth');
    }
};

// Top-level `const` is a global lexical binding, NOT a window property.
// device.js and index.js gate Firestore device subscriptions on
// `window.DeviceService`, so the explicit export is required.
if (typeof window !== 'undefined') {
    window.DeviceService = DeviceService;
}

// Export for modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { DeviceService };
}
