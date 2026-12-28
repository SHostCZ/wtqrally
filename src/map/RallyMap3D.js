import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';

/**
 * Minimalist dark 3D map style using keyless worldwide OpenStreetMap tiles.
 */
const DARK_RALLY_STYLE = {
  version: 8,
  name: 'WTQ Rally Dark 3D',
  sources: {
    'osm-raster': {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap',
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': '#0b0d10' },
    },
    {
      id: 'osm-dark-base',
      type: 'raster',
      source: 'osm-raster',
      paint: {
        'raster-saturation': -0.9,
        'raster-brightness-min': 0.0,
        'raster-brightness-max': 0.24,
        'raster-contrast': 0.28,
        'raster-hue-rotate': 180,
      },
    },
  ],
};

/**
 * Three.js Custom WebGL Layer rendered directly inside MapLibre GL 3D space:
 * 1. Color-coded curvature route ribbon (dark casing + vivid IMG_6624.png grade colors)
 * 2. Sculpted 3D Rally Car at exact live GPS [lon, lat] & bearing
 */
class Rally3DLayer {
  constructor() {
    this.id = 'wtq-3d-rally';
    this.type = 'custom';
    this.renderingMode = '3d';

    this.carVisible = false;
    this.lng = 15.5;
    this.lat = 49.8;
    this.bearingDeg = 0;
    this.isBraking = false;

    this.routeOriginMerc = null;
    this.routeSamples = null;
    this.routeMeshGroup = null;
  }

  onAdd(map, gl) {
    this.map = map;
    this.camera = new THREE.Camera();

    // Car scene (local meter-scaled space centered on car)
    this.carScene = new THREE.Scene();
    const ambient = new THREE.AmbientLight(0xffffff, 1.25);
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(40, 80, 120);
    this.carScene.add(ambient, dir);

    this.carGroup = new THREE.Group();
    this._buildCarMesh();
    this.carScene.add(this.carGroup);

    // Route scene (Mercator-relative meter space centered on route origin)
    this.routeScene = new THREE.Scene();
    this.routeMeshGroup = new THREE.Group();
    this.routeScene.add(this.routeMeshGroup);

    this.renderer = new THREE.WebGLRenderer({
      canvas: map.getCanvas(),
      context: gl,
      antialias: true,
    });
    this.renderer.autoClear = false;

    if (this.routeSamples) {
      this._rebuildRouteRibbon();
    }
  }

  _buildCarMesh() {
    const paintMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25, metalness: 0.4 });
    const carbonMat = new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.5, metalness: 0.5 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.12, metalness: 0.9 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.3 });
    const hlMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
    this.brakeMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    // Body (X = width, Y = forward, Z = up)
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 4.5, 0.72), paintMat);
    body.position.set(0, 0, 0.72);
    this.carGroup.add(body);

    const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.38, 4.75, 0.2), carbonMat);
    splitter.position.set(0, 0, 0.32);
    this.carGroup.add(splitter);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.34, 4.42, 0.05), accentMat);
    stripe.position.set(0, 0.05, 1.11);
    this.carGroup.add(stripe);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.78, 2.1, 0.66), glassMat);
    cabin.position.set(0, -0.22, 1.32);
    this.carGroup.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.66, 1.55, 0.1), paintMat);
    roof.position.set(0, -0.25, 1.67);
    this.carGroup.add(roof);

    // Rear WRC wing
    const wing = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.48, 0.12), carbonMat);
    wing.position.set(0, -2.12, 1.62);
    this.carGroup.add(wing);

    const endL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.58, 0.48), accentMat);
    endL.position.set(-1.1, -2.12, 1.52);
    const endR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.58, 0.48), accentMat);
    endR.position.set(1.1, -2.12, 1.52);
    this.carGroup.add(endL, endR);

    // Headlights (+Y front)
    const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.14, 0.18), hlMat);
    hlL.position.set(-0.75, 2.28, 0.78);
    const hlR = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.14, 0.18), hlMat);
    hlR.position.set(0.75, 2.28, 0.78);
    this.carGroup.add(hlL, hlR);

    // Tail / Brake bar (-Y rear)
    const tl = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.14, 0.2), this.brakeMat);
    tl.position.set(0, -2.28, 0.84);
    this.carGroup.add(tl);

    // Blue GPS locator halo ring underneath
    const haloGeo = new THREE.RingGeometry(2.9, 3.8, 36);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(0, 0, 0.18);
    this.carGroup.add(halo);
  }

  setRouteSamples(samples) {
    this.routeSamples = samples && samples.length >= 2 ? samples : null;
    if (this.routeMeshGroup) {
      this._rebuildRouteRibbon();
    }
    this.map?.triggerRepaint();
  }

  _clearRouteMeshes() {
    while (this.routeMeshGroup.children.length > 0) {
      const child = this.routeMeshGroup.children.pop();
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
  }

  _rebuildRouteRibbon() {
    this._clearRouteMeshes();
    if (!this.routeSamples || this.routeSamples.length < 2) {
      this.routeOriginMerc = null;
      return;
    }

    const samples = this.routeSamples;
    const originMerc = maplibregl.MercatorCoordinate.fromLngLat(
      [samples[0].lon, samples[0].lat],
      0
    );
    this.routeOriginMerc = originMerc;
    const meterUnit = originMerc.meterInMercatorCoordinateUnits();

    // Project every sample into local Mercator-meter coordinates relative to origin
    const pts = samples.map((s) => {
      const m = maplibregl.MercatorCoordinate.fromLngLat([s.lon, s.lat], 0);
      return {
        x: (m.x - originMerc.x) / meterUnit,
        y: (m.y - originMerc.y) / meterUnit,
        color: s.color,
      };
    });

    // Sleek, high-resolution road ribbon (fits real road lane cleanly without covering buildings)
    const casingMesh = this._createRibbon(pts, 4.3, 0.04, false);
    const colorMesh = this._createRibbon(pts, 2.85, 0.12, true);
    this.routeMeshGroup.add(casingMesh, colorMesh);
  }

  _createRibbon(pts, halfWidth, zHeight, useGradeColors) {
    const n = pts.length;
    const capSteps = 8; // smooth semicircular start & end caps
    const totalVerts = n * 2 + (capSteps + 2) * 2;
    const positions = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const indices = [];
    const tmpColor = new THREE.Color();
    const casingColor = new THREE.Color(0x07090c);

    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(n - 1, i + 1)];
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const len = Math.hypot(tx, ty) || 1;
      tx /= len;
      ty /= len;

      const nx = -ty;
      const ny = tx;

      const v = i * 6;
      positions[v] = p.x - nx * halfWidth;
      positions[v + 1] = p.y - ny * halfWidth;
      positions[v + 2] = zHeight;

      positions[v + 3] = p.x + nx * halfWidth;
      positions[v + 4] = p.y + ny * halfWidth;
      positions[v + 5] = zHeight;

      if (useGradeColors) tmpColor.set(p.color);
      else tmpColor.copy(casingColor);

      colors[v] = tmpColor.r;
      colors[v + 1] = tmpColor.g;
      colors[v + 2] = tmpColor.b;
      colors[v + 3] = tmpColor.r;
      colors[v + 4] = tmpColor.g;
      colors[v + 5] = tmpColor.b;

      if (i < n - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    // Add rounded semicircle caps at start and end so the road never looks chopped off
    const addCap = (centerPt, dirX, dirY, baseVertIdx) => {
      const cColor = useGradeColors ? new THREE.Color(centerPt.color) : casingColor;
      const baseAngle = Math.atan2(dirY, dirX);
      // Center vertex
      positions[baseVertIdx * 3] = centerPt.x;
      positions[baseVertIdx * 3 + 1] = centerPt.y;
      positions[baseVertIdx * 3 + 2] = zHeight;
      colors[baseVertIdx * 3] = cColor.r;
      colors[baseVertIdx * 3 + 1] = cColor.g;
      colors[baseVertIdx * 3 + 2] = cColor.b;

      for (let s = 0; s <= capSteps; s++) {
        const ang = baseAngle - Math.PI / 2 + (Math.PI * s) / capSteps;
        const vi = baseVertIdx + 1 + s;
        positions[vi * 3] = centerPt.x + Math.cos(ang) * halfWidth;
        positions[vi * 3 + 1] = centerPt.y + Math.sin(ang) * halfWidth;
        positions[vi * 3 + 2] = zHeight;
        colors[vi * 3] = cColor.r;
        colors[vi * 3 + 1] = cColor.g;
        colors[vi * 3 + 2] = cColor.b;
        if (s > 0) {
          indices.push(baseVertIdx, vi - 1, vi);
        }
      }
    };

    const sDx = pts[0].x - pts[1].x;
    const sDy = pts[0].y - pts[1].y;
    const sLen = Math.hypot(sDx, sDy) || 1;
    addCap(pts[0], sDx / sLen, sDy / sLen, n * 2);

    const eDx = pts[n - 1].x - pts[n - 2].x;
    const eDy = pts[n - 1].y - pts[n - 2].y;
    const eLen = Math.hypot(eDx, eDy) || 1;
    addCap(pts[n - 1], eDx / eLen, eDy / eLen, n * 2 + capSteps + 2);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    return new THREE.Mesh(geo, mat);
  }

  setPose(lng, lat, bearingDeg, isBraking = false) {
    this.lng = lng;
    this.lat = lat;
    this.bearingDeg = bearingDeg;
    this.isBraking = isBraking;
    this.carVisible = true;
    if (this.brakeMat) {
      this.brakeMat.color.setHex(isBraking ? 0xff2626 : 0xb91c1c);
    }
    this.map?.triggerRepaint();
  }

  render(gl, args) {
    const rawMatrix =
      Array.isArray(args) || ArrayBuffer.isView(args)
        ? args
        : args?.defaultProjectionData?.mainMatrix;
    if (!rawMatrix) return;

    const baseMatrix = new THREE.Matrix4().fromArray(rawMatrix);
    const zoom = this.map.getZoom();

    this.renderer.resetState();

    // 1. Render Color-Coded Curvature Route Ribbon directly on the 3D map
    if (this.routeOriginMerc && this.routeMeshGroup.children.length > 0) {
      const m = this.routeOriginMerc;
      const meterUnit = m.meterInMercatorCoordinateUnits();
      const routeModel = new THREE.Matrix4()
        .makeTranslation(m.x, m.y, m.z)
        .multiply(new THREE.Matrix4().makeScale(meterUnit, meterUnit, meterUnit));

      this.camera.projectionMatrix = baseMatrix.clone().multiply(routeModel);
      this.renderer.render(this.routeScene, this.camera);
    }

    // 2. Render 3D Rally Car on top of the route
    if (this.carVisible) {
      const merc = maplibregl.MercatorCoordinate.fromLngLat([this.lng, this.lat], 0);
      const meterScale = merc.meterInMercatorCoordinateUnits();
      const visualBoost = Math.max(2.0, Math.pow(2, 17.6 - zoom) * 1.65);
      const s = meterScale * visualBoost;

      const rotZ = new THREE.Matrix4().makeRotationZ((-this.bearingDeg * Math.PI) / 180);
      const flipY = new THREE.Matrix4().makeScale(1, -1, 1);

      const carModel = new THREE.Matrix4()
        .makeTranslation(merc.x, merc.y, merc.z)
        .multiply(new THREE.Matrix4().makeScale(s, s, s))
        .multiply(flipY)
        .multiply(rotZ);

      this.renderer.resetState();
      this.camera.projectionMatrix = baseMatrix.clone().multiply(carModel);
      this.renderer.render(this.carScene, this.camera);
    }
  }
}

/**
 * WTQ Rally — Unified Real 3D Map Navigation Engine (MapLibre GL JS + Three.js 3D Route & Car)
 */
export class RallyMap3D {
  constructor(containerEl, { onMapTap, onUserDrag }) {
    this.containerEl = containerEl;
    this.onMapTap = onMapTap;
    this.onUserDrag = onUserDrag;

    this.ready = false;
    this.startMarker = null;
    this.endMarker = null;
    this.is3DTilt = true;
    this.carLayer = new Rally3DLayer();

    this.map = new maplibregl.Map({
      container: containerEl,
      style: DARK_RALLY_STYLE,
      center: [15.5, 49.8],
      zoom: 7,
      pitch: 0,
      bearing: 0,
      maxPitch: 68,
      antialias: true,
      attributionControl: false,
    });

    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    this.map.on('style.load', () => {
      if (this.ready) return;
      this.ready = true;
      if (!this.map.getLayer(this.carLayer.id)) {
        this.map.addLayer(this.carLayer);
      }
    });

    this.map.on('click', (e) => {
      this.onMapTap?.(e.lngLat.lat, e.lngLat.lng);
    });

    this.map.on('dragstart', () => {
      this.onUserDrag?.();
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

  setRoute(route, fit = true) {
    this.carLayer.setRouteSamples(route?.samples || null);

    if (fit && route?.samples?.length) {
      const bounds = new maplibregl.LngLatBounds();
      for (const s of route.samples) bounds.extend([s.lon, s.lat]);
      this.map.fitBounds(bounds, {
        padding: { top: 110, bottom: 200, left: 40, right: 40 },
        pitch: 0,
        bearing: 0,
        maxZoom: 15,
        duration: 700,
      });
    }
  }

  enter2DPickerView() {
    this.map.easeTo({
      pitch: 0,
      bearing: 0,
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
      duration: 500,
    });
  }

  updateNavigationPose({ lon, lat, bearingDeg, isBraking = false, follow = true, zoom = 17.6 }) {
    this.carLayer.setPose(lon, lat, bearingDeg, isBraking);

    if (follow) {
      const h = this.containerEl.clientHeight || 700;
      this.map.easeTo({
        center: [lon, lat],
        bearing: bearingDeg,
        pitch: this.is3DTilt ? 46 : 0,
        zoom,
        padding: { top: 40, bottom: Math.round(h * 0.28), left: 0, right: 0 },
        duration: 400,
      });
    }
  }

  snapNavigationCamera({ lon, lat, bearingDeg, zoom = 17.6 }) {
    const h = this.containerEl.clientHeight || 700;
    this.map.flyTo({
      center: [lon, lat],
      bearing: bearingDeg,
      pitch: this.is3DTilt ? 46 : 0,
      zoom,
      padding: { top: 40, bottom: Math.round(h * 0.28), left: 0, right: 0 },
      duration: 650,
    });
  }

  set3DTilt(enabled) {
    this.is3DTilt = enabled;
    this.map.easeTo({ pitch: enabled ? 46 : 0, duration: 380 });
  }

  flyTo2D(lat, lon, zoom = 14) {
    this.map.flyTo({ center: [lon, lat], zoom, pitch: 0, bearing: 0, duration: 750 });
  }

  zoomIn() {
    this.map.zoomIn({ duration: 220 });
  }

  zoomOut() {
    this.map.zoomOut({ duration: 220 });
  }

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
