// ============================================================
// Noise Floor Archive — Supabase Data & Auth Infrastructure
//
// Matches the `public.pins` schema:
//   id (bigint), created_at (timestamptz), title (text),
//   latitude (double precision), longitude (double precision),
//   audio_url (text), approved (boolean)
//
// Bot protection (zero Edge Functions):
//   - Public visitors (`anon`) can only SELECT approved pins.
//   - Passing Cloudflare Turnstile exchanges the token via
//     Supabase Auth's built-in Anonymous Sign-In (`/auth/v1/signup`),
//     where Supabase verifies the Turnstile token server-side and
//     returns an `authenticated` JWT required for Storage + DB writes.
// ============================================================

(function (global) {
    'use strict';

    function trimTrailingSlash(url) {
        return String(url || '').replace(/\/+$/, '');
    }

    function encodePathSegments(path) {
        return String(path || '')
            .replace(/^\/+/, '')
            .split('/')
            .map(encodeURIComponent)
            .join('/');
    }

    function sanitizeFilename(name) {
        var clean = String(name || 'recording.webm')
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '-')
            .replace(/^-+|-+$/g, '');
        return clean || 'recording.webm';
    }

    function isJwt(token) {
        return String(token || '').split('.').length === 3;
    }

    function createSupabaseClient(config) {
        var cfg = config || {};
        var baseUrl = trimTrailingSlash(cfg.url);
        var anonKey = (cfg.anonKey || '').trim();
        var pinsTable = cfg.pinsTable || 'pins';
        var audioBucket = cfg.audioBucket || 'recordings';
        var approvedOnly = cfg.approvedOnly !== false;

        // In-memory authenticated session returned by Supabase Anonymous Sign-In
        var session = {
            accessToken: null,
            expiresAt: 0,
            user: null
        };

        function isConfigured() {
            return Boolean(baseUrl && anonKey);
        }

        function getSessionToken() {
            if (!session.accessToken) {
                return null;
            }
            if (session.expiresAt && Date.now() >= session.expiresAt - 15000) {
                clearSession();
                return null;
            }
            return session.accessToken;
        }

        function hasSession() {
            return Boolean(getSessionToken());
        }

        function clearSession() {
            session.accessToken = null;
            session.expiresAt = 0;
            session.user = null;
        }

        function buildHeaders(extra, bearerToken) {
            var headers = { 'apikey': anonKey };
            if (bearerToken) {
                headers['Authorization'] = 'Bearer ' + bearerToken;
            } else if (isJwt(anonKey)) {
                headers['Authorization'] = 'Bearer ' + anonKey;
            }
            if (extra) {
                for (var k in extra) {
                    if (Object.prototype.hasOwnProperty.call(extra, k)) {
                        headers[k] = extra[k];
                    }
                }
            }
            return headers;
        }

        function buildPublicObjectUrl(objectPath) {
            return baseUrl + '/storage/v1/object/public/' +
                encodeURIComponent(audioBucket) + '/' +
                encodePathSegments(objectPath);
        }

        function resolveAudioUrl(row) {
            var raw = row.audio_url ? String(row.audio_url).trim() : '';
            if (!raw) {
                return null;
            }
            if (/^(https?:|blob:|\/)/i.test(raw)) {
                return raw;
            }
            if (isConfigured()) {
                return buildPublicObjectUrl(raw);
            }
            return raw;
        }

        function normalizePin(row, idx) {
            var lat = Number(row.latitude !== undefined ? row.latitude : row.lat);
            var lng = Number(row.longitude !== undefined ? row.longitude : row.lng);

            if (!isFinite(lat) || !isFinite(lng)) {
                return null;
            }

            return {
                id: String(row.id !== undefined && row.id !== null ? row.id : ('pin-' + (idx + 1))),
                indexLabel: String(idx + 1).padStart(2, '0'),
                latitude: lat,
                longitude: lng,
                audioUrl: resolveAudioUrl(row),
                durationSeconds: Number(row.duration_seconds) || 0,
                recordedAt: row.created_at || null
            };
        }

        // Exchange a Cloudflare Turnstile token for an `authenticated` Supabase
        // anonymous session. Supabase Auth verifies `captcha_token` server-side
        // using the Turnstile Secret Key saved in Supabase Dashboard -> Attack Protection.
        function signInAnonymously(turnstileToken) {
            if (!isConfigured()) {
                return Promise.reject(new Error('Supabase is not configured.'));
            }
            if (!turnstileToken) {
                return Promise.reject(new Error('Cloudflare Turnstile token is required.'));
            }

            var endpoint = baseUrl + '/auth/v1/signup';
            return fetch(endpoint, {
                method: 'POST',
                headers: buildHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                    data: {},
                    gotrue_meta_security: {
                        captcha_token: turnstileToken
                    }
                })
            }).then(function (res) {
                return res.json().catch(function () { return {}; }).then(function (data) {
                    if (!res.ok || !data.access_token) {
                        clearSession();
                        var msg = data.msg || data.error_description || data.error || ('Anonymous verification failed (' + res.status + ')');
                        throw new Error(msg);
                    }
                    session.accessToken = data.access_token;
                    session.expiresAt = Date.now() + ((Number(data.expires_in) || 3600) * 1000);
                    session.user = data.user || null;
                    return {
                        accessToken: session.accessToken,
                        user: session.user
                    };
                });
            });
        }

        // Fetch approved pins from `public.pins` (public read)
        function fetchPins() {
            if (!isConfigured()) {
                return Promise.reject(new Error('Supabase URL or publishable key is missing in js/noise-floor/config.js.'));
            }

            var params = [
                'select=id,created_at,title,latitude,longitude,audio_url',
                'order=created_at.desc'
            ];

            if (approvedOnly) {
                params.push('approved=eq.true');
            }

            var endpoint = baseUrl + '/rest/v1/' + encodeURIComponent(pinsTable) + '?' + params.join('&');
            var headers = buildHeaders({ 'Accept': 'application/json' });

            return fetch(endpoint, {
                method: 'GET',
                headers: headers
            }).then(function (res) {
                if (!res.ok) {
                    return res.text().then(function (txt) {
                        throw new Error('Supabase request failed (' + res.status + '): ' + (txt || res.statusText));
                    });
                }
                return res.json();
            }).then(function (rows) {
                if (!Array.isArray(rows)) {
                    throw new Error('Unexpected response format from Supabase.');
                }
                var pins = rows.map(normalizePin).filter(Boolean);
                return {
                    source: 'supabase',
                    pins: pins
                };
            });
        }

        // Upload an audio File/Blob to the `recordings` bucket as an authenticated
        // (Turnstile-verified) visitor.
        function uploadRecording(file, customName) {
            if (!isConfigured()) {
                return Promise.reject(new Error('Supabase is not configured.'));
            }
            var jwt = getSessionToken();
            if (!jwt) {
                return Promise.reject(new Error('Complete Cloudflare Turnstile verification before uploading.'));
            }
            if (!file) {
                return Promise.reject(new Error('No audio file provided.'));
            }

            var stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
            var objectPath = stamp + '-' + sanitizeFilename(customName || file.name);
            var endpoint = baseUrl + '/storage/v1/object/' +
                encodeURIComponent(audioBucket) + '/' +
                encodePathSegments(objectPath);

            return fetch(endpoint, {
                method: 'POST',
                headers: buildHeaders({
                    'Content-Type': file.type || 'application/octet-stream',
                    'x-upsert': 'false'
                }, jwt),
                body: file
            }).then(function (res) {
                if (!res.ok) {
                    return res.text().then(function (txt) {
                        throw new Error('Audio upload failed (' + res.status + '): ' + (txt || res.statusText));
                    });
                }
                return {
                    path: objectPath,
                    publicUrl: buildPublicObjectUrl(objectPath)
                };
            });
        }

        // Submit a new unapproved pin (`approved: false`) using the Turnstile-verified
        // Supabase authenticated session.
        function submitPin(payload) {
            if (!isConfigured()) {
                return Promise.reject(new Error('Supabase is not configured.'));
            }
            var jwt = getSessionToken();
            if (!jwt) {
                return Promise.reject(new Error('Complete Cloudflare Turnstile verification before submitting.'));
            }

            var roadTitle = (payload.title || payload.roadName || 'Cluj-Napoca').trim();
            var audioStep = payload.audioUrl
                ? Promise.resolve({ publicUrl: payload.audioUrl })
                : uploadRecording(payload.audioFile);

            return audioStep.then(function (uploaded) {
                var endpoint = baseUrl + '/rest/v1/' + encodeURIComponent(pinsTable);
                var row = {
                    title: roadTitle,
                    latitude: Number(payload.latitude),
                    longitude: Number(payload.longitude),
                    audio_url: uploaded.publicUrl,
                    approved: false
                };

                return fetch(endpoint, {
                    method: 'POST',
                    headers: buildHeaders({
                        'Content-Type': 'application/json',
                        // `return=minimal` avoids PostgREST trying to SELECT back
                        // the newly inserted unapproved row under `approved = true` RLS.
                        'Prefer': 'return=minimal'
                    }, jwt),
                    body: JSON.stringify(row)
                }).then(function (res) {
                    if (!res.ok) {
                        return res.text().then(function (txt) {
                            throw new Error('Pin insert failed (' + res.status + '): ' + (txt || res.statusText));
                        });
                    }
                    return {
                        ok: true,
                        audioUrl: uploaded.publicUrl,
                        approved: false
                    };
                });
            });
        }

        return {
            isConfigured: isConfigured,
            signInAnonymously: signInAnonymously,
            getSessionToken: getSessionToken,
            hasSession: hasSession,
            clearSession: clearSession,
            fetchPins: fetchPins,
            uploadRecording: uploadRecording,
            submitPin: submitPin
        };
    }

    global.NoiseFloorSupabase = {
        create: createSupabaseClient
    };
})(window);
