// ============================================================
// Noise Floor Archive — Main Application Controller
//
// Coordinates Cloudflare Turnstile verification, Supabase pin
// loading (with Cluj-Napoca demo fallback), the self-hosted
// OSM map, closest-road lookup, and minimalist audio playback.
// ============================================================

(function (global) {
    'use strict';

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function formatDate(iso) {
        if (!iso) {
            return '';
        }
        var d = new Date(iso);
        if (isNaN(d.getTime())) {
            return String(iso);
        }
        var y = d.getFullYear();
        var m = String(d.getMonth() + 1).padStart(2, '0');
        var day = String(d.getDate()).padStart(2, '0');
        var hh = String(d.getHours()).padStart(2, '0');
        var mm = String(d.getMinutes()).padStart(2, '0');
        return y + '-' + m + '-' + day + ' ' + hh + ':' + mm;
    }

    function init() {
        var config = global.NoiseFloorConfig;
        if (!config) {
            return;
        }

        // DOM references
        var elSourceStatus = document.getElementById('nfa-source-status');
        var elAccessBadge = document.getElementById('nfa-access-badge');
        var elResetView = document.getElementById('nfa-reset-view');
        var elReloadPins = document.getElementById('nfa-reload-pins');
        var elMap = document.getElementById('nfa-map');
        var elCoords = document.getElementById('nfa-coords');
        var elOverlay = document.getElementById('nfa-overlay');
        var elOverlayTitle = document.getElementById('nfa-overlay-title');
        var elOverlayBody = document.getElementById('nfa-overlay-body');
        var elOverlayAction = document.getElementById('nfa-overlay-action');
        var elOverlayGateMount = document.getElementById('nfa-overlay-turnstile');

        var elPlayerEmpty = document.getElementById('nfa-player-empty');
        var elPlayerActive = document.getElementById('nfa-player-active');
        var elPlayFirst = document.getElementById('nfa-play-first');
        var elPinNum = document.getElementById('nfa-pin-num');
        var elPinRoad = document.getElementById('nfa-pin-road');
        var elPinDate = document.getElementById('nfa-pin-date');
        var elPinDateSep = document.getElementById('nfa-pin-date-sep');
        var elPinCoords = document.getElementById('nfa-pin-coords');
        var elCenterPin = document.getElementById('nfa-center-pin');
        var elPlayBtn = document.getElementById('nfa-play-btn');
        var elMuteBtn = document.getElementById('nfa-mute-btn');
        var elPrevBtn = document.getElementById('nfa-prev-btn');
        var elNextBtn = document.getElementById('nfa-next-btn');
        var elScrub = document.getElementById('nfa-scrub');
        var elScrubFill = document.getElementById('nfa-scrub-fill');
        var elScrubHead = document.getElementById('nfa-scrub-head');
        var elTime = document.getElementById('nfa-time');
        var elPlayerNotice = document.getElementById('nfa-player-notice');

        var elTurnstileMount = document.getElementById('nfa-turnstile-mount');

        // App state
        var allPins = [];
        var selectedPinId = null;
        var dataSource = 'loading';
        var pinsLoadedOnce = false;

        // Modules
        var supabase = global.NoiseFloorSupabase.create(config.supabase);
        var turnstile = global.NoiseFloorTurnstile.create(config.turnstile, {
            verifyToken: config.turnstile && config.turnstile.useSupabaseAnonymousAuth
                ? function (token) { return supabase.signInAnonymously(token); }
                : null,
            hasSession: function () { return supabase.hasSession(); },
            onReset: function () { supabase.clearSession(); }
        });

        var mapCtrl = global.NoiseFloorMap.create(elMap, config.map, {
            onPinSelect: function (pin) {
                selectPin(pin.id, { focusMap: false, autoPlay: true });
            },
            onCoordsChange: function (text) {
                if (elCoords) {
                    elCoords.textContent = text;
                }
            }
        });

        var audioCtrl = global.NoiseFloorAudio.create({
            onStateChange: function (audioState) {
                renderAudioState(audioState);
            }
        });

        // ---------- Overlay helpers ----------

        function showOverlay(opts) {
            if (!elOverlay) {
                return;
            }
            elOverlayTitle.textContent = opts.title || '';
            elOverlayBody.textContent = opts.body || '';

            if (opts.actionLabel && typeof opts.onAction === 'function') {
                elOverlayAction.textContent = opts.actionLabel;
                elOverlayAction.hidden = false;
                elOverlayAction.onclick = opts.onAction;
            } else {
                elOverlayAction.hidden = true;
                elOverlayAction.onclick = null;
            }

            if (elOverlayGateMount) {
                elOverlayGateMount.hidden = !opts.showTurnstile;
            }

            elOverlay.hidden = false;
        }

        function hideOverlay() {
            if (elOverlay) {
                elOverlay.hidden = true;
            }
        }

        // ---------- Status & Turnstile UI ----------

        function renderSourceStatus() {
            if (!elSourceStatus) {
                return;
            }
            var countStr = String(allPins.length).padStart(2, '0') + ' recordings';

            if (dataSource === 'loading') {
                elSourceStatus.innerHTML = '<span class="nfa-dot nfa-dot--muted"></span><span>loading archive...</span>';
            } else if (dataSource === 'supabase') {
                elSourceStatus.innerHTML = '<span class="nfa-dot nfa-dot--live"></span><span>' + countStr + ' &middot; supabase</span>';
            } else {
                elSourceStatus.innerHTML = '<span class="nfa-dot nfa-dot--live"></span><span>archive unavailable</span>';
            }
        }

        function renderTurnstileState(tState) {
            var badgeText = 'access: unconfigured';
            var dotClass = 'nfa-dot--muted';

            if (tState.status === 'verified') {
                badgeText = 'access: verified';
                dotClass = 'nfa-dot--live';
            } else if (tState.status === 'loading' || tState.status === 'verifying') {
                badgeText = 'access: checking...';
                dotClass = 'nfa-dot--muted';
            } else if (tState.status === 'ready') {
                badgeText = 'access: verifying...';
                dotClass = 'nfa-dot--muted';
            } else if (tState.status === 'expired') {
                badgeText = 'access: expired';
                dotClass = 'nfa-dot--live';
            } else if (tState.status === 'error') {
                badgeText = 'access: check error';
                dotClass = 'nfa-dot--live';
            }

            if (elAccessBadge) {
                elAccessBadge.innerHTML = '<span class="nfa-dot ' + dotClass + '"></span><span>' + escapeHtml(badgeText) + '</span>';
            }

            if (turnstile.requiresMapGate() && tState.isVerified && !pinsLoadedOnce) {
                hideOverlay();
                loadPins();
            }
        }

        // ---------- Pin selection & Audio inspector ----------

        function findPinById(id) {
            for (var i = 0; i < allPins.length; i++) {
                if (allPins[i].id === id) {
                    return allPins[i];
                }
            }
            return null;
        }

        function attachClosestRoads(pins) {
            for (var i = 0; i < pins.length; i++) {
                pins[i].roadName = mapCtrl.findClosestRoad(pins[i].latitude, pins[i].longitude);
            }
        }

        function selectPin(pinId, opts) {
            var options = opts || {};
            var pin = findPinById(pinId);
            if (!pin) {
                return;
            }

            selectedPinId = pin.id;

            if (options.focusMap) {
                mapCtrl.focusPin(pin);
            }

            renderSelectedPinDetails(pin);
            audioCtrl.loadPin(pin, Boolean(options.autoPlay));
            mapCtrl.setSelectedState(selectedPinId, audioCtrl.getState().isPlaying);
        }

        function renderSelectedPinDetails(pin) {
            if (!pin) {
                elPlayerEmpty.hidden = false;
                elPlayerActive.hidden = true;
                return;
            }

            elPlayerEmpty.hidden = true;
            elPlayerActive.hidden = false;

            elPinNum.textContent = '[' + pin.indexLabel + ']';
            elPinRoad.textContent = pin.roadName || mapCtrl.findClosestRoad(pin.latitude, pin.longitude);

            var formattedDate = formatDate(pin.recordedAt);
            if (formattedDate) {
                elPinDate.textContent = formattedDate;
                elPinDate.hidden = false;
                elPinDateSep.hidden = false;
            } else {
                elPinDate.textContent = '';
                elPinDate.hidden = true;
                elPinDateSep.hidden = true;
            }

            elPinCoords.textContent = global.NoiseFloorMap.formatCoords(pin.latitude, pin.longitude);
        }

        function renderAudioState(state) {
            if (!state.pin) {
                return;
            }

            var pct = (state.progress * 100).toFixed(2) + '%';
            elScrubFill.style.width = pct;
            elScrubHead.style.left = pct;
            elScrub.setAttribute('aria-valuenow', String(Math.round(state.progress * 100)));
            elTime.textContent = state.timeLabel;

            if (state.isLoading) {
                elPlayBtn.textContent = 'loading...';
                elPlayBtn.classList.remove('is-playing');
            } else if (state.isPlaying) {
                elPlayBtn.textContent = '\u25a0 pause';
                elPlayBtn.classList.add('is-playing');
                elPlayBtn.setAttribute('aria-label', 'Pause recording');
            } else {
                elPlayBtn.textContent = '\u25b6 play';
                elPlayBtn.classList.remove('is-playing');
                elPlayBtn.setAttribute('aria-label', 'Play recording');
            }

            elMuteBtn.textContent = state.isMuted ? 'unmute' : 'mute';
            elMuteBtn.setAttribute('aria-pressed', String(state.isMuted));

            if (state.errorText) {
                elPlayerNotice.textContent = state.errorText;
                elPlayerNotice.hidden = false;
            } else {
                elPlayerNotice.hidden = true;
            }

            mapCtrl.setSelectedState(selectedPinId, state.isPlaying);
        }

        function stepPin(direction) {
            if (!allPins.length) {
                return;
            }
            var idx = -1;
            for (var i = 0; i < allPins.length; i++) {
                if (allPins[i].id === selectedPinId) {
                    idx = i;
                    break;
                }
            }
            var nextIdx = idx === -1
                ? 0
                : (idx + direction + allPins.length) % allPins.length;

            selectPin(allPins[nextIdx].id, { focusMap: true, autoPlay: true });
        }

        // ---------- Scrub bar pointer + keyboard support ----------

        function ratioFromClientX(clientX) {
            var rect = elScrub.getBoundingClientRect();
            if (!rect.width) {
                return 0;
            }
            return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        }

        if (elScrub) {
            var dragging = false;

            elScrub.addEventListener('pointerdown', function (e) {
                dragging = true;
                if (elScrub.setPointerCapture) {
                    try { elScrub.setPointerCapture(e.pointerId); } catch (_) {}
                }
                audioCtrl.seekToRatio(ratioFromClientX(e.clientX));
            });

            elScrub.addEventListener('pointermove', function (e) {
                if (!dragging) {
                    return;
                }
                audioCtrl.seekToRatio(ratioFromClientX(e.clientX));
            });

            elScrub.addEventListener('pointerup', function () {
                dragging = false;
            });

            elScrub.addEventListener('pointercancel', function () {
                dragging = false;
            });

            elScrub.addEventListener('keydown', function (e) {
                if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    audioCtrl.seekBySeconds(2);
                } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    audioCtrl.seekBySeconds(-2);
                } else if (e.key === 'Home') {
                    e.preventDefault();
                    audioCtrl.seekToRatio(0);
                } else if (e.key === 'End') {
                    e.preventDefault();
                    audioCtrl.seekToRatio(1);
                } else if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    audioCtrl.togglePlay();
                }
            });
        }

        // ---------- Controls binding ----------

        if (elPlayBtn) {
            elPlayBtn.addEventListener('click', function () { audioCtrl.togglePlay(); });
        }
        if (elMuteBtn) {
            elMuteBtn.addEventListener('click', function () { audioCtrl.toggleMute(); });
        }
        if (elPrevBtn) {
            elPrevBtn.addEventListener('click', function () { stepPin(-1); });
        }
        if (elNextBtn) {
            elNextBtn.addEventListener('click', function () { stepPin(1); });
        }
        if (elPlayFirst) {
            elPlayFirst.addEventListener('click', function () {
                if (allPins.length) {
                    selectPin(allPins[0].id, { focusMap: true, autoPlay: true });
                }
            });
        }
        if (elCenterPin) {
            elCenterPin.addEventListener('click', function () {
                var pin = findPinById(selectedPinId);
                if (pin) {
                    mapCtrl.focusPin(pin);
                }
            });
        }
        if (elResetView) {
            elResetView.addEventListener('click', function () { mapCtrl.resetView(); });
        }
        if (elReloadPins) {
            elReloadPins.addEventListener('click', function () { loadPins(); });
        }

        // ---------- Loading pins from Supabase ----------

        function applyLoadedPins(pins, source) {
            pinsLoadedOnce = true;
            dataSource = source;
            allPins = pins || [];
            attachClosestRoads(allPins);
            renderSourceStatus();
            mapCtrl.setPins(allPins);

            if (mapCtrl.isReady()) {
                hideOverlay();
            }

            if (allPins.length) {
                var currentStillExists = selectedPinId && findPinById(selectedPinId);
                if (!currentStillExists) {
                    selectPin(allPins[0].id, { focusMap: false, autoPlay: false });
                }
            } else {
                selectedPinId = null;
                audioCtrl.stop();
                renderSelectedPinDetails(null);
                if (elPlayerEmpty) {
                    var msg = elPlayerEmpty.querySelector('span');
                    if (msg) {
                        msg.textContent = 'no approved recordings in the archive yet.';
                    }
                    if (elPlayFirst) {
                        elPlayFirst.hidden = true;
                    }
                }
            }
        }

        function loadPins() {
            if (!mapCtrl.isReady()) {
                showOverlay({
                    title: 'map data unavailable',
                    body: 'Could not load the local Cluj-Napoca map file (assets/map/cluj-napoca.js).'
                });
            } else {
                showOverlay({
                    title: 'loading soundscape archive...',
                    body: 'Fetching location pins for Cluj-Napoca from Supabase.'
                });
            }

            dataSource = 'loading';
            renderSourceStatus();

            supabase.fetchPins().then(function (result) {
                applyLoadedPins(result.pins, result.source);
            }).catch(function (err) {
                console.error('[NoiseFloorArchive] failed to load pins:', err);
                dataSource = 'error';
                renderSourceStatus();

                showOverlay({
                    title: 'could not load pins from supabase',
                    body: (err && err.message) ? err.message : 'Check your Supabase URL, publishable key, grants, and RLS policies.',
                    actionLabel: 'retry',
                    onAction: loadPins
                });
            });
        }

        // ---------- Bootstrap Turnstile & Map ----------

        turnstile.onChange(renderTurnstileState);

        if (turnstile.requiresMapGate()) {
            showOverlay({
                title: 'verify legitimate access',
                body: 'Complete the Cloudflare Turnstile check to load the Cluj-Napoca soundscape archive.',
                showTurnstile: true
            });
            turnstile.mount(elOverlayGateMount);
        } else {
            if (turnstile.isConfigured()) {
                turnstile.mount(elTurnstileMount);
            } else {
                renderTurnstileState(turnstile.getState());
            }
            loadPins();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window);
