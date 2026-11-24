import React, { useMemo } from 'react';
import { View } from 'react-native';
import { Text } from '~/shared/components/ui';
import { loadWebView } from '~/shared/lib/webView';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { PLACE_KINDS, scriptSafeJson, type PlanPlace } from '../logic/tripPlan';

/** The map page loads only these: Leaflet from unpkg and OpenStreetMap tiles. */
const ALLOWED_ORIGINS = ['https://localhost', 'https://unpkg.com', 'https://tile.openstreetmap.org', 'about:blank'];

export interface MapPin extends PlanPlace {
  suggested: boolean;
  /** Small number drawn on the pin — the day it is visited, if planned. */
  label?: string | null;
}

/**
 * A free, key-less map of a plan's places: Leaflet over OpenStreetMap tiles,
 * in a WebView. No Google Maps SDK, no API key, no billing — and each pin
 * hands off to the Google Maps app for directions (see the plan screen).
 *
 * Saved places are solid pins in their kind's colour; suggestions are hollow.
 * The tiles are OpenStreetMap's standard road map, light in both themes: a
 * map inverted for dark mode read like a satellite view. (CARTO's Voyager
 * style was tried and now answers "API key required"; Google's own tiles need
 * a key too.) Every pin and route opens the real Google Maps instead.
 */
export function PlanMap({
  pins,
  height,
  onSelect,
  focus,
}: {
  pins: readonly MapPin[];
  height: number;
  onSelect?: (index: number) => void;
  /** Index of the pin to centre on. */
  focus?: number | null;
}) {
  const { colors, radius } = useTheme();
  const WebView = useMemo(loadWebView, []);

  const html = useMemo(() => {
    const data = pins.map((p) => ({
      lat: p.lat,
      lng: p.lng,
      name: p.name,
      area: p.area ?? '',
      color: PLACE_KINDS[p.kind]?.color ?? '#475569',
      hollow: p.suggested,
      label: p.label ?? '',
    }));
    return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="anonymous">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin="anonymous"></script>
<style>
  html,body,#map{margin:0;height:100%;background:#f2efe9;font-family:-apple-system,system-ui,sans-serif}
  .pin{width:26px;height:26px;border-radius:13px;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);
       display:flex;align-items:center;justify-content:center;color:#fff;font:700 11px -apple-system,system-ui}
  .pin.hollow{background:#fff !important;border-width:3px}
  .leaflet-control-attribution{font-size:9px}
</style></head><body><div id="map"></div><script>
  var pins = ${scriptSafeJson(data)};
  var focus = ${focus ?? -1};
  var map = L.map('map', { zoomControl: false, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap'
  }).addTo(map);
  var bounds = [];
  pins.forEach(function (p, i) {
    var style = p.hollow ? 'border-color:' + p.color + ';color:' + p.color : 'background:' + p.color;
    var icon = L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13],
      html: '<div class="pin' + (p.hollow ? ' hollow' : '') + '" style="' + style + '">' + (p.label || (p.hollow ? '+' : '&bull;')) + '</div>' });
    L.marker([p.lat, p.lng], { icon: icon }).addTo(map).on('click', function () {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(String(i));
    });
    bounds.push([p.lat, p.lng]);
  });
  if (focus >= 0 && pins[focus]) map.setView([pins[focus].lat, pins[focus].lng], 14);
  else if (bounds.length === 1) map.setView(bounds[0], 13);
  else if (bounds.length > 1) map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
  else map.setView([7.87, 80.77], 7);
</script></body></html>`;
  }, [pins, focus]);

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
      {WebView ? (
      <WebView
        originWhitelist={ALLOWED_ORIGINS}
        // The map never navigates: a tap on the OSM attribution or anything
        // injected must not turn this view into a browser.
        onShouldStartLoadWithRequest={(req: { url: string }) => req.url === 'about:blank' || req.url.startsWith('https://localhost')}
        source={{ html, baseUrl: 'https://localhost/' }}
        onMessage={(e: { nativeEvent: { data: string } }) => {
          const i = Number(e.nativeEvent.data);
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
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <Text variant="caption" tone="secondary">
            The map needs the latest build of Dayly. Your places are still listed.
          </Text>
        </View>
      )}
    </View>
  );
}
