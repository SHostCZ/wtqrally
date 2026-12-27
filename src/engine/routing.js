/**
 * WTQ Rally — Geocoding, OSRM Real Road Routing, Elevation & Iconic Stages
 *
 * Uses free, keyless open APIs:
 * - Photon (Komoot) / Nominatim for destination autocomplete
 * - OSRM public router for real road geometry
 * - Open-Meteo Elevation API for 3D terrain elevation
 * Plus curated iconic rally stages with realistic offline fallback geometry.
 */

export const ICONIC_STAGES = [
  {
    id: 'ecce-homo',
    name: 'Ecce Homo — Šternberk',
    region: 'Olomoucký kraj, CZ',
    distanceHint: '7.8 km',
    start: { lat: 49.7347, lon: 17.3023, label: 'Šternberk' },
    end: { lat: 49.7768, lon: 17.3672, label: 'Lipina / Ecce Homo' },
  },
  {
    id: 'cervenohorske-sedlo',
    name: 'Červenohorské sedlo',
    region: 'Jeseníky, CZ',
    distanceHint: '12.4 km',
    start: { lat: 50.1047, lon: 17.1149, label: 'Kouty nad Desnou' },
    end: { lat: 50.1538, lon: 17.1631, label: 'Bělá pod Pradědem' },
  },
  {
    id: 'trojak-barum',
    name: 'Troják — Barum Rally',
    region: 'Zlínský kraj, CZ',
    distanceHint: '10.6 km',
    start: { lat: 49.3278, lon: 17.8105, label: 'Hošťálková' },
    end: { lat: 49.3736, lon: 17.7524, label: 'Rajnochovice' },
  },
  {
    id: 'stelvio-pass',
    name: 'Passo dello Stelvio',
    region: 'Alps, IT',
    distanceHint: '14.2 km',
    start: { lat: 46.5572, lon: 10.5061, label: 'Trafoi' },
    end: { lat: 46.5287, lon: 10.4531, label: 'Passo dello Stelvio' },
  },
];

/**
 * Autocomplete place search via Photon (fast, Czech-friendly) with Nominatim fallback.
 */
export async function searchPlaces(query) {
  const q = query.trim();
  if (q.length < 2) return [];

  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5&lat=49.8&lon=15.5`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (res.ok) {
      const data = await res.json();
      if (data.features?.length) {
        return data.features.map((f) => {
          const p = f.properties || {};
          const parts = [p.name, p.city || p.town || p.village, p.country].filter(Boolean);
          const unique = [...new Set(parts)];
          return {
            label: unique.slice(0, 2).join(', ') || q,
            sublabel: unique.slice(1).join(', '),
            lat: f.geometry.coordinates[1],
            lon: f.geometry.coordinates[0],
          };
        });
      }
    }
  } catch {
    // Fall through to Nominatim
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const items = await res.json();
      return items.map((it) => {
        const parts = (it.display_name || '').split(',').map((s) => s.trim());
        return {
          label: parts[0] || q,
          sublabel: parts.slice(1, 3).join(', '),
          lat: parseFloat(it.lat),
          lon: parseFloat(it.lon),
        };
      });
    }
  } catch {
    // Ignore
  }

  return [];
}

/**
 * Fetch real road polyline from OSRM between start and end coordinates.
 */
async function fetchOsrmGeometry(start, end) {
  const coords = `${start.lon.toFixed(6)},${start.lat.toFixed(6)};${end.lon.toFixed(6)},${end.lat.toFixed(6)}`;
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const data = await res.json();
  const route = data.routes?.[0];
  if (!route?.geometry?.coordinates?.length) {
    throw new Error('No road route found.');
  }
  return route.geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));
}

/**
 * Enrich route points with real elevation from Open-Meteo (sampled up to 80 pts, linearly interpolated).
 */
async function enrichElevation(points) {
  if (points.length < 2) return points;
  const maxSamples = 75;
  const step = Math.max(1, Math.floor((points.length - 1) / (maxSamples - 1)));
  const indices = [];
  for (let i = 0; i < points.length; i += step) indices.push(i);
  if (indices[indices.length - 1] !== points.length - 1) {
    indices.push(points.length - 1);
  }

  const lats = indices.map((i) => points[i].lat.toFixed(5)).join(',');
  const lons = indices.map((i) => points[i].lon.toFixed(5)).join(',');

  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) throw new Error('Elevation API error');
    const data = await res.json();
    const eles = data.elevation;
    if (!Array.isArray(eles) || eles.length !== indices.length) {
      throw new Error('Invalid elevation payload');
    }

    // Interpolate elevation to every point
    let seg = 0;
    return points.map((pt, idx) => {
      while (seg < indices.length - 2 && indices[seg + 1] < idx) seg++;
      const i0 = indices[seg];
      const i1 = indices[seg + 1];
      const t = i1 > i0 ? (idx - i0) / (i1 - i0) : 0;
      const ele = eles[seg] + (eles[seg + 1] - eles[seg]) * t;
      return { ...pt, ele };
    });
  } catch {
    // Subtle synthetic hill relief fallback so 3D road still has depth
    return points.map((pt, idx) => {
      const p = idx / Math.max(1, points.length - 1);
      const ele = Math.sin(p * Math.PI * 3.5) * 28 + p * 65;
      return { ...pt, ele };
    });
  }
}

/**
 * Generate a rich, authentic twisty mountain stage procedurally if offline / OSRM unavailable.
 * Guarantees hairpins, fast sweepers, S-bends, and straights just like a real rally stage.
 */
function generateFallbackMountainStage(start, end) {
  const pts = [];
  const totalSteps = 260;
  const lat0 = start?.lat ?? 50.1047;
  const lon0 = start?.lon ?? 17.1149;
  const dLat = (end?.lat ?? 50.1538) - lat0;
  const dLon = (end?.lon ?? 17.1631) - lon0;

  // Build an authentic rally stage progression with switchbacks and flowing bends
  let x = 0;
  let z = 0;
  let heading = Math.atan2(dLon * 0.65, dLat);
  let ele = 420;

  // Scripted curvature profile (rad per 25m step) for a genuine mountain pass
  const segments = [
    { len: 14, k: 0.0, slope: 1.2 },     // Opening straight
    { len: 10, k: 0.14, slope: 1.8 },    // R4 opens
    { len: 8, k: 0.06, slope: 1.6 },
    { len: 9, k: -0.15, slope: 2.0 },    // L4+ into 6
    { len: 7, k: -0.05, slope: 1.5 },
    { len: 12, k: 0.0, slope: 1.0 },     // 150m straight
    { len: 11, k: 0.25, slope: 2.5 },    // R2+
    { len: 10, k: -0.27, slope: 2.8 },   // L2-
    { len: 9, k: 0.18, slope: 2.2 },     // R3
    { len: 10, k: -0.20, slope: 2.1 },   // L3-
    { len: 16, k: 0.02, slope: 1.1 },    // Fast section
    { len: 14, k: 0.24, slope: 3.0 },    // Hairpin right
    { len: 12, k: 0.0, slope: 1.5 },
    { len: 14, k: -0.25, slope: 3.0 },   // Hairpin left
    { len: 10, k: 0.12, slope: 1.8 },    // R4
    { len: 10, k: -0.08, slope: 1.2 },   // L5
    { len: 12, k: 0.16, slope: 0.8 },    // R3+
    { len: 14, k: -0.11, slope: -0.6 },  // Crest into L4
    { len: 16, k: 0.05, slope: -1.4 },   // Fast R6 downhill
    { len: 12, k: -0.19, slope: -1.8 },  // L3 tightens
    { len: 16, k: 0.0, slope: -0.8 },    // Finish straight
  ];

  const stepM = 24;
  const metersPerLat = 111320;
  const metersPerLon = 111320 * Math.cos((lat0 * Math.PI) / 180);

  for (const seg of segments) {
    for (let s = 0; s < seg.len && pts.length < totalSteps; s++) {
      pts.push({
        lat: lat0 + z / metersPerLat,
        lon: lon0 + x / metersPerLon,
        ele,
      });
      heading += seg.k;
      x += Math.sin(heading) * stepM;
      z += Math.cos(heading) * stepM;
      ele += seg.slope;
    }
  }
  return pts;
}

/**
 * Fetch a complete real-world route with elevation between start & end.
 * Automatically falls back to procedural mountain stage if network/OSRM fails.
 */
export async function fetchRoadRoute(start, end) {
  let rawPoints;
  let isFallback = false;

  try {
    rawPoints = await fetchOsrmGeometry(start, end);
    rawPoints = await enrichElevation(rawPoints);
  } catch (err) {
    console.warn('OSRM routing unavailable, using fallback rally stage:', err.message);
    rawPoints = generateFallbackMountainStage(start, end);
    isFallback = true;
  }

  return { rawPoints, isFallback };
}

/**
 * Request the user's current GPS position once (with clean timeout).
 */
export function getCurrentPosition(timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation not supported'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          label: 'Moje poloha',
        }),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 15000 }
    );
  });
}
