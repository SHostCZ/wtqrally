import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/**
 * WTQ Rally — Worldwide Interactive Dark Map Route Picker
 *
 * Tap anywhere on Earth to set Start (A) and Finish (B), drag pins to adjust,
 * and preview the color-coded rally curvature route right on the map.
 */
export class WorldMapPicker {
  constructor(containerEl, { onPointsChange }) {
    this.containerEl = containerEl;
    this.onPointsChange = onPointsChange;

    this.start = null; // { lat, lon, label }
    this.end = null;   // { lat, lon, label }
    this.startMarker = null;
    this.endMarker = null;
    this.routeLayerGroup = null;

    this._initMap();
  }

  _initMap() {
    this.map = L.map(this.containerEl, {
      center: [49.8, 15.5],
      zoom: 6,
      zoomControl: false,
      worldCopyJump: true,
      attributionControl: true,
    });

    this.map.attributionControl.setPrefix('');

    // Matte dark tiles worldwide (CartoDB Dark Matter)
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '© OpenStreetMap · CARTO',
      subdomains: 'abcd',
      maxZoom: 19,
    }).addTo(this.map);

    this.routeLayerGroup = L.layerGroup().addTo(this.map);

    this.map.on('click', (e) => {
      const { lat, lng } = e.latlng;
      this._handleMapTap(lat, lng);
    });
  }

  _makePinIcon(type) {
    const cls = type === 'start' ? 'map-pin map-pin-start' : 'map-pin map-pin-end';
    const label = type === 'start' ? 'A' : 'B';
    return L.divIcon({
      className: 'map-pin-wrapper',
      html: `<div class="${cls}"><span>${label}</span></div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
  }

  _handleMapTap(lat, lon) {
    if (!this.start) {
      this.setStart({ lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
    } else if (!this.end) {
      this.setEnd({ lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
    } else {
      // Replace destination on subsequent taps for effortless route exploration
      this.setEnd({ lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
    }
    this._emitChange();
  }

  setStart(point, emit = false) {
    this.start = point;
    if (this.startMarker) {
      this.startMarker.setLatLng([point.lat, point.lon]);
    } else {
      this.startMarker = L.marker([point.lat, point.lon], {
        icon: this._makePinIcon('start'),
        draggable: true,
      }).addTo(this.map);

      this.startMarker.on('dragend', () => {
        const pos = this.startMarker.getLatLng();
        this.start = {
          lat: pos.lat,
          lon: pos.lng,
          label: `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}`,
        };
        this._emitChange();
      });
    }
    if (emit) this._emitChange();
  }

  setEnd(point, emit = false) {
    this.end = point;
    if (this.endMarker) {
      this.endMarker.setLatLng([point.lat, point.lon]);
    } else {
      this.endMarker = L.marker([point.lat, point.lon], {
        icon: this._makePinIcon('end'),
        draggable: true,
      }).addTo(this.map);

      this.endMarker.on('dragend', () => {
        const pos = this.endMarker.getLatLng();
        this.end = {
          lat: pos.lat,
          lon: pos.lng,
          label: `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}`,
        };
        this._emitChange();
      });
    }
    if (emit) this._emitChange();
  }

  setStartEnd(start, end) {
    this.setStart(start, false);
    this.setEnd(end, false);
    this._emitChange();
  }

  swapPoints() {
    if (!this.start || !this.end) return;
    const prevStart = this.start;
    this.setStart(this.end, false);
    this.setEnd(prevStart, false);
    this._emitChange();
  }

  clear() {
    this.start = null;
    this.end = null;
    if (this.startMarker) {
      this.map.removeLayer(this.startMarker);
      this.startMarker = null;
    }
    if (this.endMarker) {
      this.map.removeLayer(this.endMarker);
      this.endMarker = null;
    }
    this.routeLayerGroup.clearLayers();
    this._emitChange();
  }

  /**
   * Draw color-coded curvature route preview directly on the dark map.
   */
  renderRoutePreview(route) {
    this.routeLayerGroup.clearLayers();
    if (!route?.samples?.length) return;

    const samples = route.samples;

    // Dark outer casing for crisp contrast on the dark map
    const fullCoords = samples.map((s) => [s.lat, s.lon]);
    L.polyline(fullCoords, {
      color: '#0B0D10',
      weight: 9,
      opacity: 0.9,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(this.routeLayerGroup);

    // Group consecutive samples with the same grade color into smooth polylines
    let segColor = samples[0].color;
    let segCoords = [[samples[0].lat, samples[0].lon]];

    for (let i = 1; i < samples.length; i++) {
      const s = samples[i];
      segCoords.push([s.lat, s.lon]);
      if (s.color !== segColor || i === samples.length - 1) {
        L.polyline(segCoords, {
          color: segColor,
          weight: 5,
          opacity: 0.98,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(this.routeLayerGroup);
        segColor = s.color;
        segCoords = [[s.lat, s.lon]];
      }
    }

    const bounds = L.latLngBounds(fullCoords);
    this.map.fitBounds(bounds, {
      paddingTopLeft: [48, 120],
      paddingBottomRight: [48, 180],
      maxZoom: 15,
      animate: true,
    });
  }

  flyTo(lat, lon, zoom = 12) {
    this.map.flyTo([lat, lon], zoom, { duration: 0.9 });
  }

  zoomIn() {
    this.map.zoomIn();
  }

  zoomOut() {
    this.map.zoomOut();
  }

  invalidateSize() {
    this.map.invalidateSize();
  }

  _emitChange() {
    this.onPointsChange?.(this.start, this.end);
  }
}
