// ============================================================
// Noise Floor Archive — Audio Player Controller
//
// Streams field recordings from Supabase Storage via HTML5 <audio>.
// ============================================================

(function (global) {
    'use strict';

    function formatTime(sec) {
        if (!isFinite(sec) || sec < 0) {
            return '00:00';
        }
        var total = Math.floor(sec);
        var m = Math.floor(total / 60);
        var s = total % 60;
        return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }

    function createAudioPlayer(options) {
        var opts = options || {};
        var audio = new Audio();
        audio.preload = 'metadata';
        audio.crossOrigin = 'anonymous';

        var currentPin = null;
        var isPlaying = false;
        var isLoading = false;
        var errorText = '';

        function emitState() {
            if (typeof opts.onStateChange === 'function') {
                opts.onStateChange(getState());
            }
        }

        function getState() {
            var duration = isFinite(audio.duration) && audio.duration > 0
                ? audio.duration
                : (currentPin ? currentPin.durationSeconds : 0);
            var currentTime = isFinite(audio.currentTime) ? audio.currentTime : 0;
            var progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

            return {
                pin: currentPin,
                isPlaying: isPlaying,
                isLoading: isLoading,
                isMuted: audio.muted,
                currentTime: currentTime,
                duration: duration,
                progress: progress,
                timeLabel: formatTime(currentTime) + ' / ' + formatTime(duration),
                errorText: errorText
            };
        }

        audio.addEventListener('loadstart', function () {
            if (currentPin) {
                isLoading = true;
                errorText = '';
                emitState();
            }
        });

        audio.addEventListener('canplay', function () {
            isLoading = false;
            emitState();
        });

        audio.addEventListener('loadedmetadata', function () {
            emitState();
        });

        audio.addEventListener('play', function () {
            isPlaying = true;
            isLoading = false;
            errorText = '';
            emitState();
        });

        audio.addEventListener('pause', function () {
            isPlaying = false;
            emitState();
        });

        audio.addEventListener('ended', function () {
            isPlaying = false;
            emitState();
        });

        audio.addEventListener('timeupdate', function () {
            emitState();
        });

        audio.addEventListener('error', function () {
            isPlaying = false;
            isLoading = false;
            errorText = 'Could not load audio recording for this location.';
            emitState();
        });

        function loadPin(pin, autoPlay) {
            if (!pin) {
                stop();
                return;
            }

            var samePin = currentPin && currentPin.id === pin.id;
            if (samePin) {
                if (autoPlay && audio.paused) {
                    play();
                }
                return;
            }

            audio.pause();
            currentPin = pin;
            isPlaying = false;
            errorText = '';

            var src = pin.audioUrl;
            if (!src) {
                isLoading = false;
                errorText = 'No audio file attached to this pin.';
                audio.removeAttribute('src');
                emitState();
                return;
            }

            isLoading = true;
            audio.src = src;
            audio.currentTime = 0;
            audio.load();
            emitState();

            if (autoPlay) {
                play();
            }
        }

        function play() {
            if (!currentPin || !audio.src) {
                return;
            }
            var playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(function (err) {
                    isPlaying = false;
                    isLoading = false;
                    if (err && err.name === 'NotAllowedError') {
                        errorText = 'Press play to start audio playback.';
                    } else {
                        errorText = 'Audio playback was interrupted.';
                    }
                    emitState();
                });
            }
        }

        function pause() {
            audio.pause();
        }

        function togglePlay() {
            if (!currentPin) {
                return;
            }
            if (audio.paused) {
                play();
            } else {
                pause();
            }
        }

        function stop() {
            audio.pause();
            audio.removeAttribute('src');
            currentPin = null;
            isPlaying = false;
            isLoading = false;
            errorText = '';
            emitState();
        }

        function seekToRatio(ratio) {
            if (!currentPin || !isFinite(audio.duration) || audio.duration <= 0) {
                return;
            }
            var clamped = Math.min(1, Math.max(0, ratio));
            audio.currentTime = clamped * audio.duration;
            emitState();
        }

        function seekBySeconds(delta) {
            if (!currentPin || !isFinite(audio.duration) || audio.duration <= 0) {
                return;
            }
            var target = Math.min(audio.duration, Math.max(0, audio.currentTime + delta));
            audio.currentTime = target;
            emitState();
        }

        function toggleMute() {
            audio.muted = !audio.muted;
            emitState();
        }

        return {
            loadPin: loadPin,
            play: play,
            pause: pause,
            togglePlay: togglePlay,
            stop: stop,
            seekToRatio: seekToRatio,
            seekBySeconds: seekBySeconds,
            toggleMute: toggleMute,
            getState: getState,
            formatTime: formatTime
        };
    }

    global.NoiseFloorAudio = {
        create: createAudioPlayer,
        formatTime: formatTime
    };
})(window);
