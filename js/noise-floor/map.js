// ============================================================
// Noise Floor Archive — Self-Hosted Cluj-Napoca Vector Map
//
// Zero external map servers, zero API keys, zero CDN dependencies.
// Renders the local OpenStreetMap vector extract stored in
// assets/map/cluj-napoca.js onto a HiDPI HTML5 <canvas> with an
// accessible HTML pin overlay, drag/touch pan, pinch-to-zoom,
// collision-avoided labels, and a dynamic metric scale bar.
// ============================================================

(function (global) {
    'use strict';

    var DEG2RAD = Math.PI / 180;
    var RAD2DEG = 180 / Math.PI;
    var EARTH_CIRCUMFERENCE = 40075016.686;

    function latLngToNorm(lat, lng) {
        var sinLat = Math.sin(lat * DEG2RAD);
        sinLat = Math.max(-0.9999, Math.min(0.9999, sinLat));
        var mx = (lng + 180) / 360;
        var my = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
        return [mx, my];
    }

    function normToLatLng(mx, my) {
        var lng = mx * 360 - 180;
        var n = Math.PI - 2 * Math.PI * my;
        var lat = RAD2DEG * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
        return [lat, lng];
    }

    function formatCoords(lat, lng) {
        return Number(lat).toFixed(4) + '\u00b0 N, ' + Number(lng).toFixed(4) + '\u00b0 E';
    }

    function decodeGeometry(flatInts, originLat, originLng, scale) {
        var n = flatInts.length / 2;
        var coords = new Float64Array(n * 2);
        var minX = Infinity;
        var minY = Infinity;
        var maxX = -Infinity;
        var maxY = -Infinity;

        for (var i = 0; i < n; i++) {
            var lat = originLat + flatInts[i * 2] / scale;
            var lng = originLng + flatInts[i * 2 + 1] / scale;
            var p = latLngToNorm(lat, lng);
            coords[i * 2] = p[0];
            coords[i * 2 + 1] = p[1];
            if (p[0] < minX) minX = p[0];
            if (p[0] > maxX) maxX = p[0];
            if (p[1] < minY) minY = p[1];
            if (p[1] > maxY) maxY = p[1];
        }

        return {
            c: coords,
            n: n,
            b: [minX, minY, maxX, maxY]
        };
    }

    function prepareVectorData(raw) {
        var oLat = raw.origin[0];
        var oLng = raw.origin[1];
        var sc = raw.scale;

        function mapList(list) {
            var out = new Array(list.length);
            for (var i = 0; i < list.length; i++) {
                out[i] = decodeGeometry(list[i], oLat, oLng, sc);
            }
            return out;
        }

        function mapRoadList(list, roadNames) {
            var out = new Array(list.length);
            for (var i = 0; i < list.length; i++) {
                var entry = list[i];
                var nameIdx = Array.isArray(entry[1]) ? entry[0] : -1;
                var coords = Array.isArray(entry[1]) ? entry[1] : entry;
                var geom = decodeGeometry(coords, oLat, oLng, sc);
                geom.name = (nameIdx >= 0 && roadNames && roadNames[nameIdx]) ? roadNames[nameIdx] : '';
                out[i] = geom;
            }
            return out;
        }

        var roadNames = raw.roadNames || [];
        var roads = {
            major: mapRoadList((raw.roads && raw.roads.major) || [], roadNames),
            secondary: mapRoadList((raw.roads && raw.roads.secondary) || [], roadNames),
            tertiary: mapRoadList((raw.roads && raw.roads.tertiary) || [], roadNames),
            minor: mapRoadList((raw.roads && raw.roads.minor) || [], roadNames)
        };
        var namedRoads = [];
        var tiers = ['major', 'secondary', 'tertiary', 'minor'];
        for (var t = 0; t < tiers.length; t++) {
            var tierList = roads[tiers[t]];
            for (var r = 0; r < tierList.length; r++) {
                if (tierList[r].name) {
                    namedRoads.push(tierList[r]);
                }
            }
        }

        var waterways = [];
        for (var w = 0; w < raw.waterways.length; w++) {
            var geom = decodeGeometry(raw.waterways[w].c, oLat, oLng, sc);
            geom.k = raw.waterways[w].k;
            waterways.push(geom);
        }

        var places = [];
        for (var p = 0; p < raw.places.length; p++) {
            var item = raw.places[p];
            var pt = latLngToNorm(oLat + item[2] / sc, oLng + item[3] / sc);
            places.push({
                name: item[0],
                major: item[1] === 1,
                mx: pt[0],
                my: pt[1]
            });
        }

        var streets = [];
        for (var s = 0; s < raw.streets.length; s++) {
            var st = raw.streets[s];
            var spt = latLngToNorm(oLat + st[1] / sc, oLng + st[2] / sc);
            streets.push({
                name: st[0],
                mx: spt[0],
                my: spt[1]
            });
        }

        return {
            parks: mapList(raw.parks || []),
            waterAreas: mapList(raw.waterAreas || []),
            waterways: waterways,
            railways: mapList(raw.railways || []),
            roads: roads,
            namedRoads: namedRoads,
            places: places,
            streets: streets
        };
    }

    function pointToSegDistSq(px, py, x1, y1, x2, y2) {
        var dx = x2 - x1;
        var dy = y2 - y1;
        if (dx === 0 && dy === 0) {
            var ex = px - x1;
            var ey = py - y1;
            return ex * ex + ey * ey;
        }
        var t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        var cx = x1 + t * dx;
        var cy = y1 + t * dy;
        var rx = px - cx;
        var ry = py - cy;
        return rx * rx + ry * ry;
    }

    function findClosestRoadInData(data, lat, lng) {
        if (!data || !data.namedRoads || !data.namedRoads.length) {
            return 'Cluj-Napoca';
        }
        var pt = latLngToNorm(lat, lng);
        var px = pt[0];
        var py = pt[1];
        var bestDistSq = Infinity;
        var bestName = '';

        var list = data.namedRoads;
        for (var i = 0; i < list.length; i++) {
            var g = list[i];
            var b = g.b;
            // Quick AABB lower-bound reject
            var bx = px < b[0] ? b[0] - px : (px > b[2] ? px - b[2] : 0);
            var by = py < b[1] ? b[1] - py : (py > b[3] ? py - b[3] : 0);
            if (bx * bx + by * by >= bestDistSq) {
                continue;
            }
            var c = g.c;
            for (var j = 0; j < g.n - 1; j++) {
                var dSq = pointToSegDistSq(
                    px, py,
                    c[j * 2], c[j * 2 + 1],
                    c[(j + 1) * 2], c[(j + 1) * 2 + 1]
                );
                if (dSq < bestDistSq) {
                    bestDistSq = dSq;
                    bestName = g.name;
                }
            }
        }

        return bestName || 'Cluj-Napoca';
    }

    function createMapController(containerEl, mapConfig, callbacks) {
        var cfg = mapConfig || {};
        var cb = callbacks || {};
        var rawData = global.NoiseFloorMapData;

        if (!containerEl || !rawData) {
            return {
                isReady: function () { return false; },
                setPins: function () {},
                setSelectedState: function () {},
                focusPin: function () {},
                resetView: function () {},
                invalidateSize: function () {},
                formatCoords: formatCoords,
                findClosestRoad: function () { return 'Cluj-Napoca'; }
            };
        }

        var data = prepareVectorData(rawData);

        var minZoom = cfg.minZoom || 12.2;
        var maxZoom = cfg.maxZoom || 17.0;
        var bounds = cfg.bounds || rawData.bounds || [[46.725, 23.515], [46.815, 23.675]];
        var defaultCenter = cfg.center || [46.7712, 23.5880];

        var bSW = latLngToNorm(bounds[0][0], bounds[0][1]);
        var bNE = latLngToNorm(bounds[1][0], bounds[1][1]);
        var minNormX = Math.min(bSW[0], bNE[0]);
        var maxNormX = Math.max(bSW[0], bNE[0]);
        var minNormY = Math.min(bSW[1], bNE[1]);
        var maxNormY = Math.max(bSW[1], bNE[1]);

        var initialNorm = latLngToNorm(defaultCenter[0], defaultCenter[1]);
        var view = {
            mx: initialNorm[0],
            my: initialNorm[1],
            zoom: global.innerWidth <= 640 ? (cfg.zoomMobile || 13.4) : (cfg.zoomDesktop || 14.2),
            width: 0,
            height: 0,
            dpr: Math.min(global.devicePixelRatio || 1, 2)
        };

        var pins = [];
        var pinButtons = {};
        var currentSelectedId = null;
        var currentPlaying = false;
        var wheelActive = false;
        var rafPending = false;

        // Build internal DOM structure
        containerEl.innerHTML = '';
        containerEl.setAttribute('tabindex', '0');

        var canvas = document.createElement('canvas');
        canvas.className = 'nfa-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        containerEl.appendChild(canvas);

        var ctx = canvas.getContext('2d');

        var pinLayer = document.createElement('div');
        pinLayer.className = 'nfa-pin-layer';
        containerEl.appendChild(pinLayer);

        // Zoom controls (+ / -)
        var zoomBox = document.createElement('div');
        zoomBox.className = 'nfa-zoom-controls';

        var zoomInBtn = document.createElement('button');
        zoomInBtn.type = 'button';
        zoomInBtn.className = 'nfa-zoom-btn';
        zoomInBtn.textContent = '+';
        zoomInBtn.setAttribute('aria-label', 'Zoom in');

        var zoomOutBtn = document.createElement('button');
        zoomOutBtn.type = 'button';
        zoomOutBtn.className = 'nfa-zoom-btn';
        zoomOutBtn.textContent = '\u2212';
        zoomOutBtn.setAttribute('aria-label', 'Zoom out');

        zoomBox.appendChild(zoomInBtn);
        zoomBox.appendChild(zoomOutBtn);
        containerEl.appendChild(zoomBox);

        // Bottom-right scale bar + OSM attribution
        var metaBar = document.createElement('div');
        metaBar.className = 'nfa-map-meta';

        var scaleEl = document.createElement('span');
        scaleEl.className = 'nfa-scale';
        scaleEl.innerHTML = '<span class="nfa-scale__bar"></span><span class="nfa-scale__label">500 m</span>';

        var attrEl = document.createElement('span');
        attrEl.className = 'nfa-attrib';
        attrEl.innerHTML = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> &middot; local extract';

        metaBar.appendChild(scaleEl);
        metaBar.appendChild(attrEl);
        containerEl.appendChild(metaBar);

        var scaleBarSpan = scaleEl.querySelector('.nfa-scale__bar');
        var scaleLabelSpan = scaleEl.querySelector('.nfa-scale__label');

        // ---------- Projection helpers ----------

        function worldSize() {
            return 256 * Math.pow(2, view.zoom);
        }

        function normToScreen(mx, my) {
            var ws = worldSize();
            return [
                (mx - view.mx) * ws + view.width * 0.5,
                (my - view.my) * ws + view.height * 0.5
            ];
        }

        function screenToNorm(sx, sy) {
            var ws = worldSize();
            return [
                view.mx + (sx - view.width * 0.5) / ws,
                view.my + (sy - view.height * 0.5) / ws
            ];
        }

        function clampView() {
            view.zoom = Math.max(minZoom, Math.min(maxZoom, view.zoom));
            view.mx = Math.max(minNormX, Math.min(maxNormX, view.mx));
            view.my = Math.max(minNormY, Math.min(maxNormY, view.my));
        }

        function zoomAroundScreenPoint(targetZoom, sx, sy) {
            var clamped = Math.max(minZoom, Math.min(maxZoom, targetZoom));
            if (Math.abs(clamped - view.zoom) < 0.0001) {
                return;
            }
            var before = screenToNorm(sx, sy);
            view.zoom = clamped;
            var ws = worldSize();
            view.mx = before[0] - (sx - view.width * 0.5) / ws;
            view.my = before[1] - (sy - view.height * 0.5) / ws;
            clampView();
            scheduleRender();
            emitCenterCoords();
        }

        function emitCenterCoords() {
            if (typeof cb.onCoordsChange === 'function') {
                var ll = normToLatLng(view.mx, view.my);
                cb.onCoordsChange(formatCoords(ll[0], ll[1]));
            }
        }

        // ---------- Canvas rendering ----------

        function resizeCanvas() {
            var rect = containerEl.getBoundingClientRect();
            var w = Math.max(1, Math.round(rect.width));
            var h = Math.max(1, Math.round(rect.height));
            var dpr = Math.min(global.devicePixelRatio || 1, 2);

            if (w !== view.width || h !== view.height || dpr !== view.dpr) {
                view.width = w;
                view.height = h;
                view.dpr = dpr;
                canvas.width = Math.round(w * dpr);
                canvas.height = Math.round(h * dpr);
                canvas.style.width = w + 'px';
                canvas.style.height = h + 'px';
            }
            scheduleRender();
        }

        function updateScaleBar() {
            var ll = normToLatLng(view.mx, view.my);
            var metersPerPx = (Math.cos(ll[0] * DEG2RAD) * EARTH_CIRCUMFERENCE) / worldSize();
            var maxBarPx = 88;
            var maxMeters = metersPerPx * maxBarPx;
            var steps = [50, 100, 200, 500, 1000, 2000, 5000];
            var chosen = steps[0];
            for (var i = 0; i < steps.length; i++) {
                if (steps[i] <= maxMeters) {
                    chosen = steps[i];
                }
            }
            var px = Math.max(24, Math.round(chosen / metersPerPx));
            scaleBarSpan.style.width = px + 'px';
            scaleLabelSpan.textContent = chosen >= 1000 ? (chosen / 1000) + ' km' : chosen + ' m';
        }

        function intersects(b, vMinX, vMinY, vMaxX, vMaxY) {
            return !(b[2] < vMinX || b[0] > vMaxX || b[3] < vMinY || b[1] > vMaxY);
        }

        function drawPolygons(list, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, fill, stroke, lineWidth) {
            ctx.beginPath();
            for (var i = 0; i < list.length; i++) {
                var g = list[i];
                if (!intersects(g.b, vMinX, vMinY, vMaxX, vMaxY)) continue;
                var c = g.c;
                ctx.moveTo((c[0] - view.mx) * ws + halfW, (c[1] - view.my) * ws + halfH);
                for (var j = 1; j < g.n; j++) {
                    ctx.lineTo((c[j * 2] - view.mx) * ws + halfW, (c[j * 2 + 1] - view.my) * ws + halfH);
                }
                ctx.closePath();
            }
            if (fill) {
                ctx.fillStyle = fill;
                ctx.fill();
            }
            if (stroke) {
                ctx.strokeStyle = stroke;
                ctx.lineWidth = lineWidth;
                ctx.stroke();
            }
        }

        function drawLines(list, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, stroke, lineWidth, dash) {
            ctx.beginPath();
            for (var i = 0; i < list.length; i++) {
                var g = list[i];
                if (!intersects(g.b, vMinX, vMinY, vMaxX, vMaxY)) continue;
                var c = g.c;
                ctx.moveTo((c[0] - view.mx) * ws + halfW, (c[1] - view.my) * ws + halfH);
                for (var j = 1; j < g.n; j++) {
                    ctx.lineTo((c[j * 2] - view.mx) * ws + halfW, (c[j * 2 + 1] - view.my) * ws + halfH);
                }
            }
            if (dash) {
                ctx.setLineDash(dash);
            }
            ctx.strokeStyle = stroke;
            ctx.lineWidth = lineWidth;
            ctx.stroke();
            if (dash) {
                ctx.setLineDash([]);
            }
        }

        function drawGraticule(vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH) {
            var topLeft = normToLatLng(vMinX, vMinY);
            var botRight = normToLatLng(vMaxX, vMaxY);
            var step = view.zoom >= 15 ? 0.005 : 0.01;

            var latStart = Math.floor(botRight[0] / step) * step;
            var latEnd = Math.ceil(topLeft[0] / step) * step;
            var lngStart = Math.floor(topLeft[1] / step) * step;
            var lngEnd = Math.ceil(botRight[1] / step) * step;

            ctx.beginPath();
            for (var lat = latStart; lat <= latEnd + 1e-6; lat += step) {
                var py = (latLngToNorm(lat, defaultCenter[1])[1] - view.my) * ws + halfH;
                ctx.moveTo(0, py);
                ctx.lineTo(view.width, py);
            }
            for (var lng = lngStart; lng <= lngEnd + 1e-6; lng += step) {
                var px = (latLngToNorm(defaultCenter[0], lng)[0] - view.mx) * ws + halfW;
                ctx.moveTo(px, 0);
                ctx.lineTo(px, view.height);
            }
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.05)';
            ctx.lineWidth = 1;
            ctx.stroke();
        }

        function drawLabels(vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH) {
            var placed = [];

            function canPlace(x, y, w, h, pad) {
                var x1 = x - w * 0.5 - pad;
                var y1 = y - h * 0.5 - pad;
                var x2 = x + w * 0.5 + pad;
                var y2 = y + h * 0.5 + pad;
                if (x1 < 6 || y1 < 6 || x2 > view.width - 6 || y2 > view.height - 26) {
                    return false;
                }
                for (var i = 0; i < placed.length; i++) {
                    var b = placed[i];
                    if (!(x2 < b[0] || x1 > b[2] || y2 < b[1] || y1 > b[3])) {
                        return false;
                    }
                }
                placed.push([x1, y1, x2, y2]);
                return true;
            }

            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineJoin = 'round';

            // Neighborhood & suburb labels
            for (var i = 0; i < data.places.length; i++) {
                var p = data.places[i];
                if (p.mx < vMinX || p.mx > vMaxX || p.my < vMinY || p.my > vMaxY) continue;
                if (!p.major && view.zoom < 13.6) continue;

                var sx = (p.mx - view.mx) * ws + halfW;
                var sy = (p.my - view.my) * ws + halfH;
                var text = p.name.toUpperCase();

                ctx.font = p.major
                    ? 'bold 11px "Courier New", Courier, monospace'
                    : 'bold 10px "Courier New", Courier, monospace';
                var tw = ctx.measureText(text).width;

                if (!canPlace(sx, sy, tw, 13, 10)) continue;

                ctx.lineWidth = 3.5;
                ctx.strokeStyle = 'rgba(242, 242, 238, 0.92)';
                ctx.strokeText(text, sx, sy);
                ctx.fillStyle = p.major ? '#111111' : '#444444';
                ctx.fillText(text, sx, sy);
            }

            // Major street & square names when zoomed in
            if (view.zoom >= 13.8) {
                ctx.font = '10px "Courier New", Courier, monospace';
                for (var s = 0; s < data.streets.length; s++) {
                    var st = data.streets[s];
                    if (st.mx < vMinX || st.mx > vMaxX || st.my < vMinY || st.my > vMaxY) continue;

                    var rx = (st.mx - view.mx) * ws + halfW;
                    var ry = (st.my - view.my) * ws + halfH;
                    var stw = ctx.measureText(st.name).width;

                    if (!canPlace(rx, ry, stw, 12, 8)) continue;

                    ctx.lineWidth = 3;
                    ctx.strokeStyle = 'rgba(242, 242, 238, 0.95)';
                    ctx.strokeText(st.name, rx, ry);
                    ctx.fillStyle = '#333333';
                    ctx.fillText(st.name, rx, ry);
                }
            }
        }

        function positionPins() {
            var ws = worldSize();
            var halfW = view.width * 0.5;
            var halfH = view.height * 0.5;

            for (var i = 0; i < pins.length; i++) {
                var pin = pins[i];
                var btn = pinButtons[pin.id];
                if (!btn) continue;

                var sx = (pin._mx - view.mx) * ws + halfW;
                var sy = (pin._my - view.my) * ws + halfH;

                var inFrame = sx >= -36 && sx <= view.width + 36 && sy >= -44 && sy <= view.height + 44;
                if (!inFrame) {
                    btn.hidden = true;
                } else {
                    btn.hidden = false;
                    btn.style.transform = 'translate(' + Math.round(sx) + 'px, ' + Math.round(sy) + 'px)';
                }
            }
        }

        function render() {
            rafPending = false;
            if (!ctx || view.width <= 1 || view.height <= 1) {
                return;
            }

            var ws = worldSize();
            var halfW = view.width * 0.5;
            var halfH = view.height * 0.5;
            var padX = halfW / ws;
            var padY = halfH / ws;
            var vMinX = view.mx - padX;
            var vMaxX = view.mx + padX;
            var vMinY = view.my - padY;
            var vMaxY = view.my + padY;

            var zScale = Math.pow(1.28, view.zoom - 13.5);

            ctx.save();
            ctx.scale(view.dpr, view.dpr);

            // Archival paper base
            ctx.fillStyle = '#f2f2ee';
            ctx.fillRect(0, 0, view.width, view.height);

            // Subtle lat/lng grid
            drawGraticule(vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH);

            // Parks
            drawPolygons(
                data.parks,
                vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH,
                '#e3e4d8', '#b0b2a4', 0.8
            );

            // Lakes & water bodies
            drawPolygons(
                data.waterAreas,
                vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH,
                '#cfd5da', '#7c8790', 0.9
            );

            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';

            // Waterways (Someșul Mic + streams/canals)
            var rivers = [];
            var streams = [];
            for (var w = 0; w < data.waterways.length; w++) {
                if (data.waterways[w].k === 1) rivers.push(data.waterways[w]);
                else streams.push(data.waterways[w]);
            }
            if (view.zoom >= 13.0) {
                drawLines(streams, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, '#98a3ac', Math.max(1.0, 1.3 * zScale));
            }
            drawLines(rivers, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, '#7e8b95', Math.max(2.2, 3.2 * zScale));

            // Minor / residential / pedestrian streets
            if (view.zoom >= 13.1) {
                var minorAlpha = view.zoom >= 14.5 ? '#b3b3a9' : '#c7c7bd';
                drawLines(data.roads.minor, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, minorAlpha, Math.max(0.7, 0.95 * zScale));
            }

            // Tertiary streets
            drawLines(data.roads.tertiary, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, '#909086', Math.max(0.95, 1.35 * zScale));

            // Railways (classic cartographic dashed line)
            drawLines(data.railways, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, '#444444', Math.max(1.1, 1.2 * zScale));
            drawLines(data.railways, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, '#f2f2ee', Math.max(0.7, 0.8 * zScale), [5, 5]);

            // Secondary arterials
            drawLines(data.roads.secondary, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, '#4a4a44', Math.max(1.25, 1.85 * zScale));

            // Primary / trunk / motorway arterials
            drawLines(data.roads.major, vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH, '#111111', Math.max(1.75, 2.55 * zScale));

            // Labels
            drawLabels(vMinX, vMinY, vMaxX, vMaxY, ws, halfW, halfH);

            ctx.restore();

            positionPins();
            updateScaleBar();
        }

        function scheduleRender() {
            if (!rafPending) {
                rafPending = true;
                if (typeof global.requestAnimationFrame === 'function') {
                    global.requestAnimationFrame(render);
                } else {
                    render();
                }
            }
        }

        // ---------- Accessible HTML pin overlay ----------

        function rebuildPinElements() {
            pinLayer.innerHTML = '';
            pinButtons = {};

            for (var i = 0; i < pins.length; i++) {
                (function (pin) {
                    var roadLabel = pin.roadName || findClosestRoadInData(data, pin.latitude, pin.longitude);
                    pin.roadName = roadLabel;

                    var btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'nfa-pin-marker';
                    btn.setAttribute('aria-label', 'Pin ' + pin.indexLabel + ': ' + roadLabel);
                    btn.dataset.pinId = pin.id;

                    var badge = document.createElement('span');
                    badge.className = 'nfa-pin';
                    badge.textContent = pin.indexLabel;

                    var tip = document.createElement('span');
                    tip.className = 'nfa-pin-tip';
                    tip.textContent = '[' + pin.indexLabel + '] ' + roadLabel;

                    btn.appendChild(badge);
                    btn.appendChild(tip);

                    // Stop pointerdown from initiating a map drag
                    btn.addEventListener('pointerdown', function (e) {
                        e.stopPropagation();
                    });

                    btn.addEventListener('click', function (e) {
                        e.stopPropagation();
                        if (typeof cb.onPinSelect === 'function') {
                            cb.onPinSelect(pin);
                        }
                    });

                    pinLayer.appendChild(btn);
                    pinButtons[pin.id] = btn;
                })(pins[i]);
            }

            syncPinClasses();
            positionPins();
        }

        function syncPinClasses() {
            for (var id in pinButtons) {
                if (!Object.prototype.hasOwnProperty.call(pinButtons, id)) continue;
                var btn = pinButtons[id];
                var badge = btn.querySelector('.nfa-pin');
                var isSel = id === currentSelectedId;
                btn.classList.toggle('is-selected', isSel);
                badge.classList.toggle('is-selected', isSel);
                badge.classList.toggle('is-playing', isSel && currentPlaying);
                btn.setAttribute('aria-pressed', String(isSel));
            }
        }

        // ---------- Pointer, Touch Pinch-Zoom, Wheel, Keyboard ----------

        var activePointers = {};
        var isDragging = false;
        var lastDragX = 0;
        var lastDragY = 0;
        var pinchStartDist = 0;
        var pinchStartZoom = view.zoom;

        function getPointerList() {
            var list = [];
            for (var id in activePointers) {
                if (Object.prototype.hasOwnProperty.call(activePointers, id)) {
                    list.push(activePointers[id]);
                }
            }
            return list;
        }

        containerEl.addEventListener('pointerdown', function (e) {
            if (e.target.closest && (e.target.closest('.nfa-zoom-controls') || e.target.closest('.nfa-map-meta') || e.target.closest('.nfa-pin-marker'))) {
                return;
            }
            wheelActive = true;
            activePointers[e.pointerId] = { x: e.clientX, y: e.clientY };
            if (containerEl.setPointerCapture) {
                try { containerEl.setPointerCapture(e.pointerId); } catch (_) {}
            }

            var pts = getPointerList();
            if (pts.length === 1) {
                isDragging = true;
                lastDragX = e.clientX;
                lastDragY = e.clientY;
                containerEl.classList.add('is-dragging');
            } else if (pts.length === 2) {
                isDragging = false;
                pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                pinchStartZoom = view.zoom;
            }
        });

        containerEl.addEventListener('pointermove', function (e) {
            var rect = containerEl.getBoundingClientRect();
            var sx = e.clientX - rect.left;
            var sy = e.clientY - rect.top;

            if (activePointers[e.pointerId]) {
                activePointers[e.pointerId] = { x: e.clientX, y: e.clientY };
            }

            var pts = getPointerList();
            if (pts.length === 2 && pinchStartDist > 0) {
                var dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                var midX = (pts[0].x + pts[1].x) * 0.5 - rect.left;
                var midY = (pts[0].y + pts[1].y) * 0.5 - rect.top;
                var targetZoom = pinchStartZoom + Math.log2(dist / pinchStartDist);
                zoomAroundScreenPoint(targetZoom, midX, midY);
                return;
            }

            if (isDragging && pts.length === 1) {
                var dx = e.clientX - lastDragX;
                var dy = e.clientY - lastDragY;
                lastDragX = e.clientX;
                lastDragY = e.clientY;

                var ws = worldSize();
                view.mx -= dx / ws;
                view.my -= dy / ws;
                clampView();
                scheduleRender();
            }

            if (typeof cb.onCoordsChange === 'function' && sx >= 0 && sy >= 0 && sx <= view.width && sy <= view.height) {
                var norm = screenToNorm(sx, sy);
                var ll = normToLatLng(norm[0], norm[1]);
                cb.onCoordsChange(formatCoords(ll[0], ll[1]));
            }
        });

        function endPointer(e) {
            delete activePointers[e.pointerId];
            var pts = getPointerList();
            if (pts.length === 1) {
                isDragging = true;
                lastDragX = pts[0].x;
                lastDragY = pts[0].y;
            } else if (pts.length === 0) {
                isDragging = false;
                pinchStartDist = 0;
                containerEl.classList.remove('is-dragging');
            }
        }

        containerEl.addEventListener('pointerup', endPointer);
        containerEl.addEventListener('pointercancel', endPointer);

        containerEl.addEventListener('dblclick', function (e) {
            if (e.target.closest && (e.target.closest('.nfa-zoom-controls') || e.target.closest('.nfa-pin-marker'))) {
                return;
            }
            var rect = containerEl.getBoundingClientRect();
            zoomAroundScreenPoint(view.zoom + 1, e.clientX - rect.left, e.clientY - rect.top);
        });

        containerEl.addEventListener('wheel', function (e) {
            if (!wheelActive && !e.ctrlKey && !e.metaKey) {
                return;
            }
            e.preventDefault();
            var rect = containerEl.getBoundingClientRect();
            var delta = e.deltaY < 0 ? 0.6 : -0.6;
            zoomAroundScreenPoint(view.zoom + delta, e.clientX - rect.left, e.clientY - rect.top);
        }, { passive: false });

        containerEl.addEventListener('mouseleave', function () {
            wheelActive = false;
        });

        containerEl.addEventListener('focus', function () {
            wheelActive = true;
        });

        containerEl.addEventListener('blur', function () {
            wheelActive = false;
        });

        containerEl.addEventListener('keydown', function (e) {
            if (e.target && e.target.classList && e.target.classList.contains('nfa-pin-marker')) {
                return;
            }
            var panPx = 64;
            var ws = worldSize();
            if (e.key === '+' || e.key === '=') {
                e.preventDefault();
                zoomAroundScreenPoint(view.zoom + 0.8, view.width * 0.5, view.height * 0.5);
            } else if (e.key === '-' || e.key === '_') {
                e.preventDefault();
                zoomAroundScreenPoint(view.zoom - 0.8, view.width * 0.5, view.height * 0.5);
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                view.mx -= panPx / ws;
                clampView();
                scheduleRender();
                emitCenterCoords();
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                view.mx += panPx / ws;
                clampView();
                scheduleRender();
                emitCenterCoords();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                view.my -= panPx / ws;
                clampView();
                scheduleRender();
                emitCenterCoords();
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                view.my += panPx / ws;
                clampView();
                scheduleRender();
                emitCenterCoords();
            }
        });

        zoomInBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            zoomAroundScreenPoint(view.zoom + 0.8, view.width * 0.5, view.height * 0.5);
        });

        zoomOutBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            zoomAroundScreenPoint(view.zoom - 0.8, view.width * 0.5, view.height * 0.5);
        });

        if (typeof ResizeObserver === 'function') {
            var ro = new ResizeObserver(resizeCanvas);
            ro.observe(containerEl);
        } else {
            global.addEventListener('resize', resizeCanvas);
        }

        resizeCanvas();
        emitCenterCoords();

        // ---------- Public Controller API ----------

        function setPins(list) {
            pins = (list || []).map(function (pin) {
                var norm = latLngToNorm(pin.latitude, pin.longitude);
                pin._mx = norm[0];
                pin._my = norm[1];
                return pin;
            });
            rebuildPinElements();
        }

        function setSelectedState(pinId, isPlaying) {
            currentSelectedId = pinId || null;
            currentPlaying = Boolean(isPlaying);
            syncPinClasses();
        }

        function focusPin(pin) {
            if (!pin) return;
            var norm = latLngToNorm(pin.latitude, pin.longitude);
            view.mx = norm[0];
            view.my = norm[1];
            view.zoom = Math.max(view.zoom, 15.0);
            clampView();
            scheduleRender();
            if (typeof cb.onCoordsChange === 'function') {
                cb.onCoordsChange(formatCoords(pin.latitude, pin.longitude));
            }
        }

        function resetView() {
            var norm = latLngToNorm(defaultCenter[0], defaultCenter[1]);
            view.mx = norm[0];
            view.my = norm[1];
            view.zoom = global.innerWidth <= 640 ? (cfg.zoomMobile || 13.4) : (cfg.zoomDesktop || 14.2);
            clampView();
            scheduleRender();
            emitCenterCoords();
        }

        return {
            isReady: function () { return true; },
            setPins: setPins,
            setSelectedState: setSelectedState,
            focusPin: focusPin,
            resetView: resetView,
            invalidateSize: resizeCanvas,
            formatCoords: formatCoords,
            findClosestRoad: function (lat, lng) {
                return findClosestRoadInData(data, lat, lng);
            }
        };
    }

    global.NoiseFloorMap = {
        create: createMapController,
        formatCoords: formatCoords
    };
})(window);
