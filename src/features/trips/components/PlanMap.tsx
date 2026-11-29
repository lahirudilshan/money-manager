import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '~/shared/components/ui';
import { loadWebView } from '~/shared/lib/webView';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { scriptSafeJson } from '../logic/tripPlan';

/** The map page loads only these: MapLibre from unpkg and OpenFreeMap's tiles. */
const ALLOWED_ORIGINS = ['https://localhost', 'https://unpkg.com', 'https://tiles.openfreemap.org', 'about:blank'];

export interface MapPin {
  lat: number;
  lng: number;
  name: string;
  /** Drawn on the pin — the visiting order, or "+" for an idea. */
  label: string;
  color: string;
  /** An idea, not a stop: hollow pin, no route line. */
  idea: boolean;
  /** 0-based day; pins of one day are joined by a line in visiting order. */
  day: number | null;
}

/**
 * A free, key-less map of a trip: MapLibre over OpenFreeMap's "liberty"
 * style — a clean street map in the spirit of Google's, with no API key, no
 * account and no billing. (OSM's raw tiles were busy; CARTO now wants a key;
 * Google's own tiles need one too.) Each day's stops are numbered and joined
 * by a line in its colour; ideas are hollow "+" pins. Directions always hand
 * off to the real Google Maps.
 */
export function PlanMap({
  pins,
  paths,
  height,
  onSelect,
  onOpenAll,
}: {
  pins: readonly MapPin[];
  /** A day's real road route ([lng, lat] points), drawn instead of the straight line. */
  paths?: Readonly<Record<number, readonly [number, number][]>>;
  height: number;
  onSelect?: (index: number) => void;
  /** The "Open in Google Maps" button over the map. */
  onOpenAll?: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const WebView = useMemo(loadWebView, []);
  const [failed, setFailed] = useState(false);

  const html = useMemo(() => {
    const lines: Record<string, [number, number][]> = {};
    const lineColor: Record<string, string> = {};
    pins.forEach((p) => {
      if (p.idea || p.day === null) return;
      (lines[p.day] ??= []).push([p.lng, p.lat]);
      lineColor[p.day] = p.color;
    });
    const routes = Object.keys(lines)
      .filter((d) => lines[d].length > 1)
      .map((d) => {
        const road = paths?.[Number(d)];
        return road && road.length > 1
          ? { coords: road, color: lineColor[d], road: true }
          : { coords: lines[d], color: lineColor[d], road: false };
      });
    const data = pins.map((p) => ({ lat: p.lat, lng: p.lng, color: p.color, idea: p.idea, label: p.label }));
    return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" integrity="sha384-MinO0mNliZ3vwppuPOUnGa+iq619pfMhLVUXfC4LHwSCvF9H+6P/KO4Q7qBOYV5V" crossorigin="anonymous">
<script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js" integrity="sha384-SYKAG6cglRMN0RVvhNeBY0r3FYKNOJtznwA0v7B5Vp9tr31xAHsZC0DqkQ/pZDmj" crossorigin="anonymous"></script>
<style>
  html,body,#map{margin:0;height:100%;background:#f8f4f0;font-family:-apple-system,system-ui,sans-serif}
  .pin{width:28px;height:28px;border-radius:14px;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);
       display:flex;align-items:center;justify-content:center;color:#fff;font:800 12px -apple-system,system-ui;cursor:pointer}
  .pin.idea{background:#fff !important;border-width:2.5px;border-style:dashed;width:24px;height:24px;font-size:14px}
  .maplibregl-ctrl-attrib{font-size:9px}
</style></head><body><div id="map"></div><script>
  function post(m){ window.ReactNativeWebView && window.ReactNativeWebView.postMessage(m); }
  try {
    var pins = ${scriptSafeJson(data)};
    var routes = ${scriptSafeJson(routes)};
    var map = new maplibregl.Map({
      container: 'map',
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: [80.77, 7.87], zoom: 6.5,
      attributionControl: { compact: true },
      dragRotate: false, pitchWithRotate: false, touchPitch: false
    });
    map.touchZoomRotate.disableRotation();
    map.on('error', function (e) { if (!map.isStyleLoaded()) post('error'); });
    map.on('load', function () {
      // Start the credit folded into its (i) button; a tap still shows it.
      var attrib = document.querySelector('.maplibregl-ctrl-attrib');
      if (attrib) attrib.classList.remove('maplibregl-compact-show');
      routes.forEach(function (r, i) {
        map.addSource('r' + i, { type: 'geojson', data: { type: 'Feature', geometry: { type: 'LineString', coordinates: r.coords } } });
        map.addLayer({ id: 'r' + i + 'c', type: 'line', source: 'r' + i,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.9 } });
        map.addLayer({ id: 'r' + i, type: 'line', source: 'r' + i,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: r.road
            ? { 'line-color': r.color, 'line-width': 4 }
            : { 'line-color': r.color, 'line-width': 3, 'line-dasharray': [2, 1.5] } });
      });
    });
    var bounds = new maplibregl.LngLatBounds();
    // Ideas first, so the numbered stops draw on top of them.
    pins.map(function (p, i) { return [p, i]; })
      .sort(function (a, b) { return (b[0].idea ? 1 : 0) - (a[0].idea ? 1 : 0); })
      .forEach(function (pair) {
        var p = pair[0], i = pair[1];
        var el = document.createElement('div');
        el.className = 'pin' + (p.idea ? ' idea' : '');
        el.style.cssText = p.idea ? 'border-color:' + p.color + ';color:' + p.color : 'background:' + p.color;
        el.textContent = p.label;
        el.addEventListener('click', function (ev) { ev.stopPropagation(); post(String(i)); });
        new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map);
        bounds.extend([p.lng, p.lat]);
      });
    if (pins.length === 1) map.jumpTo({ center: [pins[0].lng, pins[0].lat], zoom: 13 });
    else if (pins.length > 1) map.fitBounds(bounds, { padding: 44, maxZoom: 14, duration: 0 });
  } catch (e) { post('error'); }
</script></body></html>`;
  }, [pins, paths]);

  return (
    <View
      style={{
        height,
        borderRadius: radius.lg,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: colors.surfaceSunken,
      }}
    >
      {WebView && !failed ? (
        <WebView
          originWhitelist={ALLOWED_ORIGINS}
          // The map never navigates: a tap on the attribution or anything
          // injected must not turn this view into a browser.
          onShouldStartLoadWithRequest={(req: { url: string }) =>
            req.url === 'about:blank' || req.url.startsWith('https://localhost') || req.url.startsWith('blob:')
          }
          source={{ html, baseUrl: 'https://localhost/' }}
          onMessage={(e: { nativeEvent: { data: string } }) => {
            const msg = e.nativeEvent.data;
            if (msg === 'error') return setFailed(true);
            const i = Number(msg);
            if (Number.isInteger(i)) onSelect?.(i);
          }}
          scrollEnabled={false}
          bounces={false}
          setSupportMultipleWindows={false}
          javaScriptEnabled
          accessibilityLabel={`Map with ${pins.length} places`}
          style={{ backgroundColor: 'transparent' }}
        />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16, gap: 6 }}>
          <Ionicons name="map-outline" size={26} color={colors.inkMuted} />
          <Text variant="caption" tone="secondary" style={{ textAlign: 'center' }}>
            {WebView ? 'The map could not load. Check your internet.' : 'The map needs the latest build of Dayly.'}
          </Text>
        </View>
      )}
      {onOpenAll ? (
        <Pressable
          onPress={onOpenAll}
          accessibilityRole="button"
          accessibilityLabel="Open all places in Google Maps"
          style={({ pressed }) => ({
            position: 'absolute',
            right: space.sm,
            top: space.sm,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: radius.pill,
            backgroundColor: '#FFFFFF',
            opacity: pressed ? 0.8 : 1,
            shadowColor: '#000',
            shadowOpacity: 0.18,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
          })}
        >
          <Ionicons name="expand-outline" size={14} color="#1F2937" />
          <Text variant="caption" color="#1F2937" style={{ fontWeight: '700' }}>
            Google Maps
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
