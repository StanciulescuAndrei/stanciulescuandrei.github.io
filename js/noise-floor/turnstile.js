// ============================================================
// Noise Floor Archive — Cloudflare Turnstile Integration
//
// Loads Cloudflare Turnstile explicitly and hands the resulting
// one-time token to Supabase Auth's built-in Anonymous Sign-In
// (`verifyToken` callback) so Supabase verifies it server-side
// and issues an `authenticated` session for future uploads.
// ============================================================

(function (global) {
    'use strict';

    var SCRIPT_ID = 'cf-turnstile-api';
    var SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

    function createTurnstileManager(config, hooks) {
        var cfg = config || {};
        var callbacks = hooks || {};
        var state = {
            configured: Boolean(cfg.siteKey && cfg.siteKey.trim()),
            status: 'idle', // idle | unconfigured | loading | ready | verifying | verified | expired | error
            token: null,
            verifiedAt: null,
            widgetId: null,
            errorMessage: ''
        };

        var listeners = [];
        var scriptPromise = null;

        function emit() {
            var snapshot = getState();
            for (var i = 0; i < listeners.length; i++) {
                try {
                    listeners[i](snapshot);
                } catch (err) {
                    console.error('[NoiseFloorTurnstile] listener error:', err);
                }
            }
        }

        function setState(patch) {
            for (var k in patch) {
                if (Object.prototype.hasOwnProperty.call(patch, k)) {
                    state[k] = patch[k];
                }
            }
            emit();
        }

        function getState() {
            return {
                configured: state.configured,
                status: state.status,
                token: state.token,
                verifiedAt: state.verifiedAt,
                isVerified: state.status === 'verified' && Boolean(state.token),
                errorMessage: state.errorMessage
            };
        }

        function onChange(fn) {
            if (typeof fn === 'function') {
                listeners.push(fn);
                fn(getState());
            }
            return function unsubscribe() {
                listeners = listeners.filter(function (item) { return item !== fn; });
            };
        }

        function loadScript() {
            if (global.turnstile && typeof global.turnstile.render === 'function') {
                return Promise.resolve(global.turnstile);
            }
            if (scriptPromise) {
                return scriptPromise;
            }

            scriptPromise = new Promise(function (resolve, reject) {
                var existing = document.getElementById(SCRIPT_ID);
                if (existing) {
                    existing.addEventListener('load', function () { resolve(global.turnstile); });
                    existing.addEventListener('error', function () { reject(new Error('Failed to load Cloudflare Turnstile script.')); });
                    return;
                }

                var script = document.createElement('script');
                script.id = SCRIPT_ID;
                script.src = SCRIPT_URL;
                script.async = true;
                script.defer = true;
                script.onload = function () {
                    if (global.turnstile && typeof global.turnstile.render === 'function') {
                        resolve(global.turnstile);
                    } else {
                        reject(new Error('Cloudflare Turnstile API unavailable after script load.'));
                    }
                };
                script.onerror = function () {
                    reject(new Error('Could not reach Cloudflare Turnstile. Check network connection or content blockers.'));
                };
                document.head.appendChild(script);
            });

            return scriptPromise;
        }

        function verifyWithBackend(token) {
            if (typeof callbacks.verifyToken === 'function') {
                return Promise.resolve(callbacks.verifyToken(token));
            }
            return Promise.resolve({ ok: true });
        }

        function mount(containerEl) {
            if (!containerEl) {
                return Promise.resolve(getState());
            }

            if (!state.configured) {
                setState({
                    status: 'unconfigured',
                    token: null,
                    errorMessage: ''
                });
                return Promise.resolve(getState());
            }

            setState({ status: 'loading', errorMessage: '' });

            return loadScript().then(function (turnstile) {
                containerEl.innerHTML = '';

                state.widgetId = turnstile.render(containerEl, {
                    sitekey: cfg.siteKey.trim(),
                    appearance: cfg.appearance || 'interaction-only',
                    theme: cfg.theme || 'light',
                    action: cfg.action || 'noise_floor_access',
                    callback: function (token) {
                        setState({ status: 'verifying', token: token, errorMessage: '' });
                        verifyWithBackend(token).then(function () {
                            setState({
                                status: 'verified',
                                token: token,
                                verifiedAt: Date.now(),
                                errorMessage: ''
                            });
                        }).catch(function (err) {
                            setState({
                                status: 'error',
                                token: null,
                                errorMessage: err && err.message ? err.message : 'Verification failed.'
                            });
                        });
                    },
                    'expired-callback': function () {
                        // If a Supabase session was already minted, keep verified state
                        // unless the session itself is gone.
                        if (typeof callbacks.hasSession === 'function' && callbacks.hasSession()) {
                            return;
                        }
                        setState({
                            status: 'expired',
                            token: null,
                            verifiedAt: null,
                            errorMessage: 'Verification token expired. Please verify again.'
                        });
                    },
                    'timeout-callback': function () {
                        setState({
                            status: 'expired',
                            token: null,
                            verifiedAt: null,
                            errorMessage: 'Verification timed out. Please retry.'
                        });
                    },
                    'error-callback': function (code) {
                        setState({
                            status: 'error',
                            token: null,
                            verifiedAt: null,
                            errorMessage: 'Turnstile verification error' + (code ? ' (' + code + ')' : '') + '.'
                        });
                    }
                });

                if (state.status === 'loading') {
                    setState({ status: 'ready' });
                }

                return getState();
            }).catch(function (err) {
                setState({
                    status: 'error',
                    token: null,
                    errorMessage: err && err.message ? err.message : 'Unable to initialize Turnstile.'
                });
                return getState();
            });
        }

        function reset() {
            if (typeof callbacks.onReset === 'function') {
                callbacks.onReset();
            }
            setState({
                status: state.configured ? 'ready' : 'unconfigured',
                token: null,
                verifiedAt: null,
                errorMessage: ''
            });
            if (state.widgetId !== null && global.turnstile && typeof global.turnstile.reset === 'function') {
                try {
                    global.turnstile.reset(state.widgetId);
                } catch (err) {
                    console.warn('[NoiseFloorTurnstile] reset failed:', err);
                }
            }
        }

        function getToken() {
            return state.status === 'verified' ? state.token : null;
        }

        return {
            mount: mount,
            reset: reset,
            getState: getState,
            getToken: getToken,
            onChange: onChange,
            isConfigured: function () { return state.configured; },
            requiresMapGate: function () { return Boolean(state.configured && cfg.gateMapLoad); }
        };
    }

    global.NoiseFloorTurnstile = {
        create: createTurnstileManager
    };
})(window);
