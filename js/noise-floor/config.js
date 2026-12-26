// ============================================================
// Noise Floor Archive — Configuration
//
// The Cluj-Napoca map is 100% self-hosted from a local
// OpenStreetMap vector extract (assets/map/cluj-napoca.js)
// and requires NO map API key and NO external tile server.
//
// Bot protection uses Supabase's built-in Cloudflare Turnstile
// + Anonymous Sign-Ins (no Edge Functions needed).
// ============================================================

(function (global) {
    'use strict';

    global.NoiseFloorConfig = {
        supabase: {
            url: 'https://iqtsyqmcxpjotekqexdf.supabase.co',
            // Public publishable key (safe for browser use with Row Level Security)
            anonKey: 'sb_publishable_KzqClw1YPy-DtUfAEH9ZZQ_YGY8mR7b',
            // Database table storing approved location pins
            pinsTable: 'pins',
            // Supabase Storage bucket holding audio files
            audioBucket: 'recordings',
            // Only query pins marked as approved
            approvedOnly: true
        },

        turnstile: {
            // Paste your public Cloudflare Turnstile Site Key here.
            // Paste your private Turnstile Secret Key in Supabase Dashboard ->
            // Authentication -> Attack Protection -> Captcha protection.
            siteKey: '0x4AAAAAAHCv_E4XGExAuKT_',
            // Exchanges the Turnstile token for an `authenticated` Supabase session
            // via Supabase Auth's built-in Anonymous Sign-In + Captcha check.
            useSupabaseAnonymousAuth: true,
            // When true (and siteKey is configured), visitors must pass Turnstile
            // before pins are fetched from Supabase.
            gateMapLoad: false,
            appearance: 'interaction-only',
            theme: 'light',
            action: 'noise_floor_access'
        },

        map: {
            // Cluj-Napoca city center
            center: [46.7712, 23.5880],
            zoomDesktop: 14.2,
            zoomMobile: 13.4,
            minZoom: 12.2,
            maxZoom: 17.0,
            // Matches the self-hosted Cluj-Napoca OpenStreetMap extract
            bounds: [
                [46.7250, 23.5150],
                [46.8150, 23.6750]
            ]
        }
    };
})(window);
