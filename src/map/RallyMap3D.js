import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';

/**
 * Custom minimalist dark 3D vector style using OpenFreeMap's keyless worldwide
 * OpenMapTiles vector source (matching IMG_6624.png's obsidian motorsport palette).
 */
const DARK_RALLY_STYLE = {
  version: 8,
  name: 'WTQ Rally Dark 3D',
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    openmaptiles: {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet',
    },
  },
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': '#0b0d10' },
    },
    {
      id: 'landuse-park',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['in', 'class', 'wood', 'grass', 'park'],
      paint: { 'fill-color': '#0e1312', 'fill-opacity': 0.7 },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': '#0d1522' },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      paint: { 'line-color': '#101c2e', 'line-width': 1.2 },
    },
    // Subtle dashed paths & trails (exact look of IMG_6624.png)
    {
      id: 'road-path',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'path', 'track'],
      paint: {
        'line-color': '#232a36',
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.7, 16, 2.0],
        'line-dasharray': [2.5, 2.5],
      },
    },
    {
      id: 'road-minor',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'minor', 'service', 'tertiary'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#1d232e',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 3.2, 18, 10],
      },
    },
    {
      id: 'road-secondary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'secondary', 'primary'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#283140',
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.0, 13, 4.0, 18, 14],
      },
    },
    {
      id: 'road-motorway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['in', 'class', 'motorway', 'trunk'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#323e52',
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.0, 12, 4.5, 18, 16],
      },
    },
    // 3D extruded buildings for genuine 3D map depth
    {
      id: 'buildings-3d',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'fill-extrusion-color': '#141922',
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.78,
      },
    },
    {
      id: 'road-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 13,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
      },
      paint: {
        'text-color': '#5f6c80',
        'text-halo-color': '#0b0d10',
        'text-halo-width': 1.2,
      },
    },
    {
      id: 'place-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      filter: ['in', 'class', 'city', 'town', 'village'],
      layout: {
        'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 12, 14],
      },
      paint: {
        'text-color': '#7c8aa0',
        'text-halo-color': '#0b0d10',
        'text-halo-width': 1.5,
      },
    },
  ],
};

/**
 * Three.js Custom WebGL Layer that renders a real 3D Rally Car
 * directly on the MapLibre GL 3D map at exact [lon, lat] and heading!
 */
class Car3DLayer {
  constructor() {
    this.id = 'wtq-3d-car';
    this.type = 'custom';
    this.renderingMode = '3d';
    this.visible = false;
    this.lng = 15.5;
    this.lat = 49.8;
    this.bearingDeg = 0; // 0 = North, 90 = East (clockwise)
    this.isBraking = false;
  }

  onAdd(map, gl) {
    this.map = map;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();

    const ambient = new THREE.AmbientLight(0xffffff, 1.1);
    const dir = new THREE.DirectionalLight(0xffffff, 1.3);
    dir.position.set(40, 80, 100);
    this.scene.add(ambient, dir);

    this.carGroup = new THREE.Group();
    this._buildCarMesh();
    this.scene.add(this.carGroup);

    this.renderer = new THREE.WebGLRenderer({
      canvas: map.getCanvas(),
      context: gl,
      antialias: true,
    });
    this.renderer.autoClear = false;
  }

  _buildCarMesh() {
    // Car oriented facing +Y (North in MapLibre Mercator space), Z is UP!
    const paintMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.4 });
    const carbonMat = new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.5, metalness: 0.5 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.12, metalness: 0.9 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.3 });
    const hlMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
    this.brakeMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    // Body (X = width, Y = length forward, Z = height up)
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 4.5, 0.72), paintMat);
    body.position.set(0, 0, 0.65);
    this.carGroup.add(body);

    const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.35, 4.7, 0.18), carbonMat);
    splitter.position.set(0, 0, 0.25);
    this.carGroup.add(splitter);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.4, 0.05), accentMat);
    stripe.position.set(0, 0.05, 1.03);
    this.carGroup.add(stripe);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.78, 2.1, 0.65), glassMat);
    cabin.position.set(0, -0.22, 1.25);
    this.carGroup.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.66, 1.55, 0.1), paintMat);
    roof.position.set(0, -0.25, 1.6);
    this.carGroup.add(roof);

    // Rear WRC wing
    const wing = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.45, 0.12), carbonMat);
    wing.position.set(0, -2.1, 1.55);
    this.carGroup.add(wing);

    const endL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.45), accentMat);
    endL.position.set(-1.08, -2.1, 1.45);
    const endR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.45), accentMat);
    endR.position.set(1.08, -2.1, 1.45);
    this.carGroup.add(endL, endR);

    // Headlights (+Y front)
    const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.16), hlMat);
    hlL.position.set(-0.75, 2.26, 0.72);
    const hlR = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.16), hlMat);
    hlR.position.set(0.75, 2.26, 0.72);
    this.carGroup.add(hlL, hlR);

    // Tail / Brake bar (-Y rear)
    const tl = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.12, 0.18), this.brakeMat);
    tl.position.set(0, -2.26, 0.78);
    this.carGroup.add(tl);

    // Subtle blue GPS halo ring underneath (echoes IMG_6624.png)
    const haloGeo = new THREE.RingGeometry(2.8, 3.6, 36);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(0, 0, 0.12);
    this.carGroup.add(halo);
  }

  setPose(lng, lat, bearingDeg, isBraking = false) {
    this.lng = lng;
    this.lat = lat;
    this.bearingDeg = bearingDeg;
    this.isBraking = isBraking;
    this.visible = true;
    if (this.brakeMat) {
      this.brakeMat.color.setHex(isBraking ? 0xff2626 : 0xb91c1c);
    }
    this.map?.triggerRepaint();
  }

  render(gl, matrix) {
    if (!this.visible) return;

    const merc = maplibregl.MercatorCoordinate.fromLngLat([this.lng, this.lat], 0);
    const meterScale = merc.meterInMercatorCoordinateUnits();
    // Scale car slightly at lower zooms so it remains crisp and readable on mobile
    const zoom = this.map.getZoom();
    const visualBoost = Math.max(1.15, Math.pow(2, 16.4 - zoom) * 0.9);
    const s = meterScale * visualBoost;

    // Bearing: 0 = North (+Y in our car mesh, -Y in Mercator), clockwise positive
    const rotZ = new THREE.Matrix4().makeRotationZ((-this.bearingDeg * Math.PI) / 180);
    // Flip Y so +Y in car mesh points North (-Y in Mercator)
    const flipY = new THREE.Matrix4().makeScale(1, -1, 1);

    const modelMatrix = new THREE.Matrix4()
      .makeTranslation(merc.x, merc.y, merc.z)
      .multiply(new THREE.Matrix4().makeScale(s, s, s))
      .multiply(flipY)
      .multiply(rotZ);

    this.camera.projectionMatrix = new THREE.Matrix4()
      .fromArray(matrix)
      .multiply(modelMatrix);

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
}

/**
 * WTQ Rally — Unified Real 3D Map Navigation Engine (MapLibre GL JS + 3D Car)
 */
export class RallyMap3D {
  constructor(containerEl, { onMapTap, onUserDrag }) {
    this.containerEl = containerEl;
    this.onMapTap = onMapTap;
    this.onUserDrag = onUserDrag;

    this.ready = false;
    this.pendingRoute = null;
    this.startMarker = null;
    this.endMarker = null;
    this.is3DTilt = true;
    this.carLayer = new Car3DLayer();

    this.map = new maplibregl.Map({
      container: containerEl,
      style: DARK_RALLY_STYLE,
      center: [15.5, 49.8],
      zoom: 7,
      pitch: 45,
      bearing: 0,
      maxPitch: 70,
      antialias: true,
      attributionControl: false,
    });

    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    this.map.on('load', () => {
      this.ready = true;
      this._initRouteLayers();
      this.map.addLayer(this.carLayer);
      if (this.pendingRoute) {
        this.setRoute(this.pendingRoute);
        this.pendingRoute = null;
      }
    });

    this.map.on('click', (e) => {
      this.onMapTap?.(e.lngLat.lat, e.lngLat.lng);
    });

    this.map.on('dragstart', () => {
      this.onUserDrag?.();
    });
  }

  _initRouteLayers() {
    this.map.addSource('rally-route', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    // Dark outer casing for razor-sharp contrast against roads
    this.map.addLayer({
      id: 'rally-route-casing',
      type: 'line',
      source: 'rally-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#080a0d',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 15, 13, 18, 22],
      },
    });

    // Vivid color-coded curvature line (IMG_6624.png palette)
    this.map.addLayer({
      id: 'rally-route-color',
      type: 'line',
      source: 'rally-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 15, 8.5, 18, 14],
      },
    });
  }

  _makePinEl(type) {
    const el = document.createElement('div');
    el.className = type === 'start' ? 'map-pin map-pin-start' : 'map-pin map-pin-end';
    el.innerHTML = `<span>${type === 'start' ? 'A' : 'B'}</span>`;
    return el;
  }

  setPins(start, end, { draggable = true, onDragEnd } = {}) {
    if (start) {
      if (!this.startMarker) {
        this.startMarker = new maplibregl.Marker({
          element: this._makePinEl('start'),
          draggable,
        })
          .setLngLat([start.lon, start.lat])
          .addTo(this.map);
        this.startMarker.on('dragend', () => {
          const p = this.startMarker.getLngLat();
          onDragEnd?.('start', { lat: p.lat, lon: p.lng, label: `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}` });
        });
      } else {
        this.startMarker.setLngLat([start.lon, start.lat]);
        this.startMarker.setDraggable(draggable);
      }
    } else if (this.startMarker) {
      this.startMarker.remove();
      this.startMarker = null;
    }

    if (end) {
      if (!this.endMarker) {
        this.endMarker = new maplibregl.Marker({
          element: this._makePinEl('end'),
          draggable,
        })
          .setLngLat([end.lon, end.lat])
          .addTo(this.map);
        this.endMarker.on('dragend', () => {
          const p = this.endMarker.getLngLat();
          onDragEnd?.('end', { lat: p.lat, lon: p.lng, label: `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}` });
        });
      } else {
        this.endMarker.setLngLat([end.lon, end.lat]);
        this.endMarker.setDraggable(draggable);
      }
    } else if (this.endMarker) {
      this.endMarker.remove();
      this.endMarker = null;
    }
  }

  setPinsVisible(visible) {
    if (this.startMarker) this.startMarker.getElement().style.display = visible ? '' : 'none';
    if (this.endMarker) this.endMarker.getElement().style.display = visible ? '' : 'none';
  }

  /**
   * Render color-coded curvature route directly on the 3D vector map.
   */
  setRoute(route, fit = true) {
    if (!this.ready) {
      this.pendingRoute = route;
      return;
    }

    const src = this.map.getSource('rally-route');
    if (!src) return;

    if (!route?.samples?.length) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const samples = route.samples;
    const features = [];
    let segColor = samples[0].color;
    let coords = [[samples[0].lon, samples[0].lat]];

    for (let i = 1; i < samples.length; i++) {
      const s = samples[i];
      coords.push([s.lon, s.lat]);
      if (s.color !== segColor || i === samples.length - 1) {
        features.push({
          type: 'Feature',
          properties: { color: segColor },
          geometry: { type: 'LineString', coordinates: coords },
        });
        segColor = s.color;
        coords = [[s.lon, s.lat]];
      }
    }

    src.setData({ type: 'FeatureCollection', features });

    if (fit) {
      const bounds = new maplibregl.LngLatBounds();
      for (const s of samples) bounds.extend([s.lon, s.lat]);
      this.map.fitBounds(bounds, {
        padding: { top: 130, bottom: 200, left: 48, right: 48 },
        pitch: 45,
        maxZoom: 15,
        duration: 850,
      });
    }
  }

  /**
   * Update 3D car position & optionally follow with heading-up 3D navigation camera.
   */
  updateNavigationPose({ lon, lat, bearingDeg, isBraking = false, follow = true, zoom = 16.2 }) {
    this.carLayer.setPose(lon, lat, bearingDeg, isBraking);

    if (follow) {
      const h = this.containerEl.clientHeight || 700;
      this.map.easeTo({
        center: [lon, lat],
        bearing: bearingDeg,
        pitch: this.is3DTilt ? 62 : 0,
        zoom: Math.max(this.map.getZoom(), zoom - 1.2) > zoom + 1.5 ? this.map.getZoom() : zoom,
        padding: { top: 40, bottom: Math.round(h * 0.34), left: 0, right: 0 },
        duration: 380,
        easing: (t) => t,
      });
    }
  }

  snapNavigationCamera({ lon, lat, bearingDeg, zoom = 16.2 }) {
    const h = this.containerEl.clientHeight || 700;
    this.map.flyTo({
      center: [lon, lat],
      bearing: bearingDeg,
      pitch: this.is3DTilt ? 62 : 0,
      zoom,
      padding: { top: 40, bottom: Math.round(h * 0.34), left: 0, right: 0 },
      duration: 750,
    });
  }

  set3DTilt(enabled) {
    this.is3DTilt = enabled;
    this.map.easeTo({ pitch: enabled ? 62 : 0, duration: 400 });
  }

  flyTo(lat, lon, zoom = 14) {
    this.map.flyTo({ center: [lon, lat], zoom, pitch: 45, duration: 850 });
  }

  zoomIn() {
    this.map.zoomIn({ duration: 220 });
  }

  zoomOut() {
    this.map.zoomOut({ duration: 220 });
  }

  /**
   * Project upcoming pacenotes to screen coordinates so floating corner badges
   * stay razor-sharp above the real 3D tilted roads!
   */
  projectUpcomingBadges(route, currentDist, maxVisible = 7) {
    if (!route?.notes?.length || !this.ready) return [];

    const width = this.containerEl.clientWidth;
    const height = this.containerEl.clientHeight;
    const results = [];

    const candidates = route.notes.filter(
      (n) => n.apexDist >= currentDist - 10 && n.apexDist <= currentDist + 2200
    );

    for (const note of candidates) {
      if (results.length >= maxVisible) break;
      const sample = route.samples[note.apexIdx];
      if (!sample) continue;

      const pt = this.map.project([sample.lon, sample.lat]);
      const sx = pt.x;
      const sy = pt.y - 10;

      if (sx < 36 || sx > width - 36 || sy < 72 || sy > height - 210) continue;

      const tooClose = results.some(
        (r) => Math.abs(r.sx - sx) < 68 && Math.abs(r.sy - sy) < 34
      );
      if (tooClose) continue;

      results.push({ note, sx, sy });
    }

    return results;
  }
}
