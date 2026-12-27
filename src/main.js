import './styles.css';
import {
  buildRallyRoute,
  sampleRouteAtDistance,
  roundRallyDistance,
  projectLatLon,
  haversineMeters,
} from './engine/pacenotes.js';
import { searchPlaces, fetchRoadRoute } from './engine/routing.js';
import { CoDriver } from './engine/codriver.js';
import { RallyMap3D } from './map/RallyMap3D.js';

/**
 * WTQ Rally — Live GPS 3D Rally Navigation (Car & Bike, Worldwide)
 *
 * - Start is ALWAYS the user's live GPS location.
 * - Tap anywhere on the 3D map or search any destination worldwide.
 * - Live GPS tracking with heading-up 3D map, 3D car, off-route auto-reroute,
 *   Wake Lock, voice co-driver, and Prev | HUGE NOW | Next pacenotes HUD.
 */

const dom = {
  mapContainer: document.getElementById('map-container'),
  badgesLayer: document.getElementById('badges-layer'),
  pickerUi: document.getElementById('picker-ui'),
  navHud: document.getElementById('nav-hud'),

  mapSearchInput: document.getElementById('map-search-input'),
  mapSuggestions: document.getElementById('map-suggestions'),
  profileToggleBtn: document.getElementById('profile-toggle-btn'),
  locateGpsBtn: document.getElementById('locate-gps-btn'),
  mapZoomIn: document.getElementById('map-zoom-in'),
  mapZoomOut: document.getElementById('map-zoom-out'),
  gpsBadgeDot: document.getElementById('gps-badge-dot'),
  mapInstruction: document.getElementById('map-instruction'),
  mapRouteStats: document.getElementById('map-route-stats'),
  mapClearBtn: document.getElementById('map-clear-btn'),
  routeActionRow: document.getElementById('route-action-row'),
  startNavBtn: document.getElementById('start-nav-btn'),
  previewNavBtn: document.getElementById('preview-nav-btn'),

  closeNavBtn: document.getElementById('close-nav-btn'),
  statusDot: document.getElementById('status-dot'),
  statusText: document.getElementById('status-text'),
  tiltToggleBtn: document.getElementById('tilt-toggle-btn'),
  tiltToggleLabel: document.getElementById('tilt-toggle-label'),
  recenterBtn: document.getElementById('recenter-btn'),
  audioToggleBtn: document.getElementById('audio-toggle-btn'),
  audioIconOn: document.getElementById('audio-icon-on'),
  audioIconOff: document.getElementById('audio-icon-off'),
  zoomInBtn: document.getElementById('zoom-in-btn'),
  zoomOutBtn: document.getElementById('zoom-out-btn'),
  speedValue: document.getElementById('speed-value'),

  pacenoteSheet: document.getElementById('pacenote-sheet'),
  sheetHandleBtn: document.getElementById('sheet-handle-btn'),
  prevCode: document.getElementById('prev-code'),
  nowLabel: document.getElementById('now-label'),
  heroCode: document.getElementById('hero-code'),
  heroEvo: document.getElementById('hero-evo'),
  next1Dist: document.getElementById('next1-dist'),
  next1Code: document.getElementById('next1-code'),
  next2Row: document.getElementById('next2-row'),
  next2Dist: document.getElementById('next2-dist'),
  next2Code: document.getElementById('next2-code'),
  roadbookSummary: document.getElementById('roadbook-summary'),
  roadbookList: document.getElementById('roadbook-list'),
  langToggleBtn: document.getElementById('lang-toggle-btn'),
};

const state = {
  // Always live GPS when available (fallback to map center only if GPS unavailable on desktop)
  gpsPos: null,       // { lat, lon, heading, speedMs, accuracy }
  gpsLocked: false,
  hasCenteredOnGps: false,

  destination: null,  // { lat, lon, label }
  profile: 'driving', // 'driving' | 'cycling'
  route: null,
  routeDurationSec: 0,
  routeRequestSeq: 0,

  inNav: false,
  isPreviewMode: false,
  followCamera: true,
  isRerouting: false,
  lastRerouteTs: 0,

  currentDist: 0,
  currentSpeedMs: 0,
  currentBearingDeg: 0,
  activeNoteId: -1,
  wakeLock: null,
};

const coDriver = new CoDriver();

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function headingRadToBearingDeg(rad) {
  // pacenotes.js heading = atan2(dx, dz) where +X=East, -Z=North
  // North = PI, East = PI/2, South = 0, West = -PI/2
  // MapLibre bearing: 0=North, 90=East, 180=South, 270=West
  const deg = (180 - (rad * 180) / Math.PI + 360) % 360;
  return deg;
}

function formatDuration(sec) {
  const mins = Math.max(1, Math.round(sec / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h} h ${m} min`;
}

/* ================= 3D VECTOR MAP INIT ================= */

const map3D = new RallyMap3D(dom.mapContainer, {
  onMapTap: (lat, lon) => {
    if (state.inNav) return;
    setDestination({ lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
  },
  onUserDrag: () => {
    if (state.inNav) {
      state.followCamera = false;
      dom.recenterBtn.classList.remove('active');
    }
  },
});

/* ================= LIVE GPS TRACKING (ALWAYS-ON START) ================= */

function startContinuousGps() {
  if (!navigator.geolocation) {
    dom.mapRouteStats.textContent = 'GPS není v prohlížeči podporována';
    return;
  }

  navigator.geolocation.watchPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      const speedMs = Math.max(0, pos.coords.speed || 0);
      const gpsHeading = Number.isFinite(pos.coords.heading) ? pos.coords.heading : null;

      // Estimate bearing from movement if device doesn't report compass heading
      let bearingDeg = state.currentBearingDeg;
      if (gpsHeading !== null && speedMs > 0.6) {
        bearingDeg = gpsHeading;
      } else if (state.gpsPos) {
        const moved = haversineMeters(state.gpsPos.lat, state.gpsPos.lon, lat, lon);
        if (moved > 3) {
          const dLon = ((lon - state.gpsPos.lon) * Math.PI) / 180;
          const lat1 = (state.gpsPos.lat * Math.PI) / 180;
          const lat2 = (lat * Math.PI) / 180;
          const y = Math.sin(dLon) * Math.cos(lat2);
          const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
          bearingDeg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
        }
      }

      state.gpsPos = {
        lat,
        lon,
        label: 'Moje GPS poloha',
        speedMs,
        bearingDeg,
        accuracy: pos.coords.accuracy || 20,
      };
      state.gpsLocked = true;
      dom.gpsBadgeDot.classList.add('locked');

      if (!state.hasCenteredOnGps) {
        state.hasCenteredOnGps = true;
        map3D.flyTo(lat, lon, 14.5);
        if (!state.destination) {
          dom.mapRouteStats.textContent = 'GPS aktivní · start je tvoje poloha';
        }
      }

      if (!state.inNav) {
        map3D.carLayer.setPose(lon, lat, bearingDeg, false);
      } else if (!state.isPreviewMode) {
        handleLiveGpsNavUpdate(state.gpsPos);
      }
    },
    () => {
      if (!state.gpsLocked && !state.destination) {
        dom.mapRouteStats.textContent = 'Povol GPS pro automatický start z tvé polohy';
      }
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
  );
}

startContinuousGps();

/* ================= DESTINATION & ROUTING ================= */

function getEffectiveStart() {
  if (state.gpsPos) {
    return { lat: state.gpsPos.lat, lon: state.gpsPos.lon, label: 'Moje poloha' };
  }
  // Fallback if user opens on desktop without GPS permission: use current map center
  const c = map3D.map.getCenter();
  return { lat: c.lat, lon: c.lng, label: 'Start' };
}

async function setDestination(dest) {
  state.destination = dest;
  dom.mapClearBtn.classList.remove('hidden');
  await recalculateRoute(true);
}

async function recalculateRoute(fitBounds = true) {
  if (!state.destination) return;
  const start = getEffectiveStart();
  const reqId = ++state.routeRequestSeq;

  if (!state.inNav) {
    dom.mapInstruction.textContent = 'Počítám trasu a pacenotes…';
    dom.routeActionRow.classList.remove('hidden');
    dom.startNavBtn.classList.add('loading');
  } else {
    state.isRerouting = true;
    dom.statusDot.classList.add('rerouting');
    dom.statusText.textContent = 'Přepočítávám trasu…';
  }

  try {
    const { rawPoints, durationSec } = await fetchRoadRoute(start, state.destination, state.profile);
    if (reqId !== state.routeRequestSeq) return;

    const route = buildRallyRoute(rawPoints, { name: state.destination.label });
    state.route = route;
    state.routeDurationSec = durationSec;
    state.activeNoteId = -1;

    map3D.setRoute(route, fitBounds && !state.inNav);
    if (!state.inNav) {
      map3D.setPins(state.gpsLocked ? null : start, state.destination, {
        draggable: true,
        onDragEnd: (which, pt) => {
          if (which === 'end') setDestination(pt);
        },
      });
    }

    buildRoadbookUI(route);

    const km = (route.totalDistanceM / 1000).toFixed(1);
    const eta = formatDuration(durationSec);
    if (!state.inNav) {
      dom.mapInstruction.textContent = state.destination.label;
      dom.mapRouteStats.textContent = `${km} km · ${eta} · ${route.notes.length} zatáček`;
    } else {
      state.isRerouting = false;
      dom.statusDot.classList.remove('rerouting');
      coDriver.reset();
    }
  } catch {
    if (reqId !== state.routeRequestSeq) return;
    if (!state.inNav) {
      dom.mapInstruction.textContent = 'Nepodařilo se najít trasu — klepni jinam na silnici.';
      dom.routeActionRow.classList.add('hidden');
    }
    state.isRerouting = false;
    dom.statusDot.classList.remove('rerouting');
  } finally {
    if (reqId === state.routeRequestSeq) {
      dom.startNavBtn.classList.remove('loading');
    }
  }
}

/* ================= LIVE GPS NAVIGATION UPDATE ================= */

function handleLiveGpsNavUpdate(gps) {
  const { route } = state;
  if (!route) return;

  const { x, z } = projectLatLon(gps.lat, gps.lon, route.originLat, route.originLon);
  let bestDist = state.currentDist;
  let bestSq = Infinity;
  let bestIdx = 0;

  for (let i = 0; i < route.samples.length; i++) {
    const s = route.samples[i];
    const sq = (s.x - x) ** 2 + (s.z - z) ** 2;
    if (sq < bestSq) {
      bestSq = sq;
      bestDist = s.dist;
      bestIdx = i;
    }
  }

  const offRouteDistM = Math.sqrt(bestSq);
  state.currentDist = bestDist;
  state.currentSpeedMs = gps.speedMs;

  // Use route tangent bearing when stationary so camera points down the road
  const sample = route.samples[bestIdx];
  const roadBearing = headingRadToBearingDeg(sample.heading);
  const bearingDeg = gps.speedMs > 1.2 ? gps.bearingDeg : roadBearing;
  state.currentBearingDeg = bearingDeg;

  map3D.updateNavigationPose({
    lon: gps.lon,
    lat: gps.lat,
    bearingDeg,
    isBraking: false,
    follow: state.followCamera,
    zoom: state.profile === 'cycling' ? 16.8 : 16.2,
  });

  updateNavHud();
  coDriver.update(route, state.currentDist, Math.max(gps.speedMs, state.profile === 'cycling' ? 5.5 : 10));

  // Auto-reroute if drifted > 75m off the route (max once every 10s)
  const now = Date.now();
  if (offRouteDistM > 75 && !state.isRerouting && now - state.lastRerouteTs > 10000) {
    state.lastRerouteTs = now;
    recalculateRoute(false);
  }
}

/* ================= ENTER / EXIT NAVIGATION ================= */

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) {
      state.wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch {
    // Optional on unsupported browsers
  }
}

function releaseWakeLock() {
  state.wakeLock?.release?.().catch(() => {});
  state.wakeLock = null;
}

function enterNavigation({ preview = false } = {}) {
  if (!state.route) return;

  state.inNav = true;
  state.isPreviewMode = preview;
  state.followCamera = true;
  state.currentDist = 0;
  state.currentSpeedMs = 0;
  state.activeNoteId = -1;

  coDriver.reset();
  map3D.setPinsVisible(false);
  dom.pickerUi.classList.add('hidden');
  dom.navHud.classList.remove('hidden');
  dom.recenterBtn.classList.add('active');
  dom.tiltToggleBtn.classList.add('active');
  dom.tiltToggleLabel.textContent = '3D';
  map3D.set3DTilt(true);

  requestWakeLock();

  const first = state.route.samples[0];
  const initBearing = headingRadToBearingDeg(first.heading);
  state.currentBearingDeg = initBearing;

  const initLat = !preview && state.gpsPos ? state.gpsPos.lat : first.lat;
  const initLon = !preview && state.gpsPos ? state.gpsPos.lon : first.lon;

  map3D.carLayer.setPose(initLon, initLat, initBearing, false);
  map3D.snapNavigationCamera({
    lon: initLon,
    lat: initLat,
    bearingDeg: initBearing,
    zoom: state.profile === 'cycling' ? 16.8 : 16.2,
  });

  updateNavHud();
}

function exitNavigation() {
  state.inNav = false;
  state.isPreviewMode = false;
  coDriver.reset();
  releaseWakeLock();

  dom.navHud.classList.add('hidden');
  dom.pickerUi.classList.remove('hidden');
  dom.badgesLayer.innerHTML = '';
  map3D.setPinsVisible(true);

  if (state.route) {
    map3D.setRoute(state.route, true);
  }
}

/* ================= PREV | HUGE NOW | NEXT HUD ================= */

function buildRoadbookUI(route) {
  dom.roadbookSummary.textContent = `${route.notes.length} zatáček · ${(route.totalDistanceM / 1000).toFixed(1)} km`;
  dom.roadbookList.innerHTML = '';

  for (const note of route.notes) {
    const row = document.createElement('div');
    row.className = 'roadbook-row';
    row.dataset.noteId = String(note.id);
    row.innerHTML = `
      <div class="rb-left">
        <span class="rb-code" style="color:${note.color}">${escapeHtml(note.linkedText)}</span>
        <span class="rb-evo">${escapeHtml(note.evolution)}</span>
      </div>
      <span class="rb-dist">${(note.startDist / 1000).toFixed(2)} km</span>
    `;
    dom.roadbookList.appendChild(row);
  }
}

function renderLinkedNoteHtml(note, nextNote) {
  if (!note) return '<span style="color:#5c6675">—</span>';
  if (note.intoNext && nextNote) {
    return `<span style="color:${note.color}">${escapeHtml(note.code)}</span><span class="link-arrow">→</span><span style="color:${nextNote.color}">${escapeHtml(nextNote.shortCode)}</span>`;
  }
  return `<span style="color:${note.color}">${escapeHtml(note.code)}</span>`;
}

function updateNavHud() {
  const { route } = state;
  if (!route) return;

  const remainingM = Math.max(0, route.totalDistanceM - state.currentDist);
  const remKm = remainingM / 1000;
  const remText = remKm >= 1 ? `${remKm.toFixed(1)} km` : `${Math.round(remainingM)} m`;
  const fracRem = route.totalDistanceM > 0 ? remainingM / route.totalDistanceM : 0;
  const eta = formatDuration(state.routeDurationSec * fracRem);
  const modeTag = state.isPreviewMode ? 'Náhled' : 'On route';

  if (!state.isRerouting) {
    dom.statusText.textContent = `${modeTag} · ${remText} · ${eta}`;
  }

  dom.speedValue.textContent = String(Math.round(state.currentSpeedMs * 3.6));

  const notes = route.notes;
  let idx = notes.findIndex((n) => n.endDist >= state.currentDist - 8);
  if (idx === -1) idx = notes.length;

  const prev = idx > 0 ? notes[idx - 1] : null;
  const curr = idx < notes.length ? notes[idx] : null;
  const next1 = idx + 1 < notes.length ? notes[idx + 1] : null;
  const next2 = idx + 2 < notes.length ? notes[idx + 2] : null;

  // Previous note (left)
  if (prev) {
    dom.prevCode.textContent = prev.code;
    dom.prevCode.style.color = prev.color;
  } else {
    dom.prevCode.textContent = 'START';
    dom.prevCode.style.color = '#5c6675';
  }

  // Current HUGE note (center)
  if (curr) {
    const distToCurr = Math.max(0, curr.startDist - state.currentDist);
    dom.nowLabel.textContent =
      distToCurr <= 45 ? 'now' : `za ${roundRallyDistance(distToCurr) || Math.round(distToCurr)} m`;
    dom.heroCode.textContent = curr.code;
    dom.heroCode.style.color = curr.color;
    dom.heroEvo.textContent = curr.evolution || (curr.intoNext && next1 ? `→ ${next1.shortCode}` : '');

    if (state.activeNoteId !== curr.id) {
      state.activeNoteId = curr.id;
      dom.roadbookList.querySelectorAll('.roadbook-row.active').forEach((el) => el.classList.remove('active'));
      const activeRow = dom.roadbookList.querySelector(`[data-note-id="${curr.id}"]`);
      if (activeRow) activeRow.classList.add('active');
    }
  } else {
    dom.nowLabel.textContent = 'cíl';
    dom.heroCode.textContent = 'FINISH';
    dom.heroCode.style.color = '#4ADE80';
    dom.heroEvo.textContent = '';
  }

  // Upcoming next1 & next2 (right)
  if (next1) {
    const d1 = Math.max(0, next1.startDist - state.currentDist);
    dom.next1Dist.textContent = `${roundRallyDistance(d1) || Math.round(d1)} m`;
    dom.next1Code.innerHTML = renderLinkedNoteHtml(next1, next2);
  } else {
    dom.next1Dist.textContent = 'cíl';
    dom.next1Code.innerHTML = '<span style="color:#4ADE80">FINISH</span>';
  }

  if (next2) {
    const d2 = Math.max(0, next2.startDist - state.currentDist);
    dom.next2Row.classList.remove('hidden');
    dom.next2Dist.textContent = `${roundRallyDistance(d2) || Math.round(d2)} m`;
    dom.next2Code.innerHTML = `<span style="color:${next2.color}">${escapeHtml(next2.code)}</span>`;
  } else {
    dom.next2Row.classList.add('hidden');
  }
}

/* ================= FLOATING 3D CORNER BADGES ================= */

function getArrowSvg(dir, color) {
  const path =
    dir === 'R'
      ? 'M6 18V10a4 4 0 0 1 4-4h7m0 0-3.5-3.5M17 6l-3.5 3.5'
      : 'M18 18V10a4 4 0 0 0-4-4H7m0 0 3.5-3.5M7 6l3.5 3.5';
  return `<svg class="badge-arrow" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}

function renderProjectedBadges() {
  if (!state.inNav || !state.route) {
    dom.badgesLayer.innerHTML = '';
    return;
  }

  const badges = map3D.projectUpcomingBadges(state.route, state.currentDist, 7);
  let html = '';

  for (const { note, sx, sy } of badges) {
    const arrow = getArrowSvg(note.dir, note.color);
    let label = `<span style="color:${note.color}">${escapeHtml(note.shortCode)}</span>`;
    if (note.intoNext && note.nextColor) {
      const parts = note.badgeText.split(' → ');
      label = `<span style="color:${note.color}">${escapeHtml(parts[0])}</span><span class="badge-link-arrow">→</span><span style="color:${note.nextColor}">${escapeHtml(parts[1] || '')}</span>`;
    }
    html += `<div class="corner-badge" style="left:${sx.toFixed(1)}px;top:${sy.toFixed(1)}px">${arrow}${label}</div>`;
  }

  dom.badgesLayer.innerHTML = html;
}

/* ================= UI EVENT WIRING ================= */

let searchTimer = null;
dom.mapSearchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const val = dom.mapSearchInput.value.trim();
  if (val.length < 2) {
    dom.mapSuggestions.classList.remove('open');
    dom.mapSuggestions.innerHTML = '';
    return;
  }
  searchTimer = setTimeout(async () => {
    const results = await searchPlaces(val);
    if (!results.length) {
      dom.mapSuggestions.classList.remove('open');
      return;
    }
    dom.mapSuggestions.innerHTML = '';
    for (const place of results) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'suggestion-item';
      btn.innerHTML = `<span class="suggestion-title">${escapeHtml(place.label)}</span>${
        place.sublabel ? `<span class="suggestion-sub">${escapeHtml(place.sublabel)}</span>` : ''
      }`;
      btn.addEventListener('click', () => {
        dom.mapSearchInput.value = place.label;
        dom.mapSuggestions.classList.remove('open');
        setDestination(place);
      });
      dom.mapSuggestions.appendChild(btn);
    }
    dom.mapSuggestions.classList.add('open');
  }, 260);
});

document.addEventListener('click', (e) => {
  if (!dom.mapSearchInput.contains(e.target) && !dom.mapSuggestions.contains(e.target)) {
    dom.mapSuggestions.classList.remove('open');
  }
});

dom.profileToggleBtn.addEventListener('click', () => {
  state.profile = state.profile === 'driving' ? 'cycling' : 'driving';
  dom.profileToggleBtn.textContent = state.profile === 'driving' ? 'Auto' : 'Kolo';
  if (state.destination) recalculateRoute(true);
});

dom.locateGpsBtn.addEventListener('click', () => {
  if (state.gpsPos) {
    map3D.flyTo(state.gpsPos.lat, state.gpsPos.lon, 15);
  } else {
    startContinuousGps();
  }
});

dom.mapZoomIn.addEventListener('click', () => map3D.zoomIn());
dom.mapZoomOut.addEventListener('click', () => map3D.zoomOut());

dom.mapClearBtn.addEventListener('click', () => {
  state.destination = null;
  state.route = null;
  dom.mapSearchInput.value = '';
  dom.mapClearBtn.classList.add('hidden');
  dom.routeActionRow.classList.add('hidden');
  dom.mapInstruction.textContent = 'Klepni na mapu kam chceš jet';
  dom.mapRouteStats.textContent = state.gpsLocked
    ? 'GPS aktivní · start je tvoje poloha'
    : 'Start: tvoje GPS poloha';
  map3D.setPins(null, null);
  map3D.setRoute(null, false);
});

dom.startNavBtn.addEventListener('click', () => enterNavigation({ preview: false }));
dom.previewNavBtn.addEventListener('click', () => enterNavigation({ preview: true }));
dom.closeNavBtn.addEventListener('click', exitNavigation);

dom.tiltToggleBtn.addEventListener('click', () => {
  const next = !map3D.is3DTilt;
  map3D.set3DTilt(next);
  dom.tiltToggleLabel.textContent = next ? '3D' : '2D';
  dom.tiltToggleBtn.classList.toggle('active', next);
});

dom.recenterBtn.addEventListener('click', () => {
  state.followCamera = true;
  dom.recenterBtn.classList.add('active');
  if (state.gpsPos && !state.isPreviewMode) {
    map3D.snapNavigationCamera({
      lon: state.gpsPos.lon,
      lat: state.gpsPos.lat,
      bearingDeg: state.currentBearingDeg,
      zoom: state.profile === 'cycling' ? 16.8 : 16.2,
    });
  }
});

dom.audioToggleBtn.addEventListener('click', () => {
  const next = !coDriver.enabled;
  coDriver.setEnabled(next);
  dom.audioIconOn.classList.toggle('hidden', !next);
  dom.audioIconOff.classList.toggle('hidden', next);
  dom.audioToggleBtn.classList.toggle('active', next);
});

dom.zoomInBtn.addEventListener('click', () => map3D.zoomIn());
dom.zoomOutBtn.addEventListener('click', () => map3D.zoomOut());

dom.sheetHandleBtn.addEventListener('click', () => {
  dom.pacenoteSheet.classList.toggle('expanded');
});

dom.langToggleBtn.addEventListener('click', () => {
  const next = coDriver.lang === 'cs' ? 'en' : 'cs';
  coDriver.setLang(next);
  dom.langToggleBtn.textContent = next.toUpperCase();
});

/* ================= FRAME LOOP (BADGES + OPTIONAL ROUTE PREVIEW) ================= */

let lastTs = performance.now();

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - lastTs) / 1000);
  lastTs = now;

  if (state.inNav && state.route) {
    if (state.isPreviewMode) {
      const sample = sampleRouteAtDistance(state.route, state.currentDist);
      const scale = state.profile === 'cycling' ? 0.35 : 0.85;
      const targetMs = sample.targetSpeedMs * scale;
      state.currentSpeedMs += (targetMs - state.currentSpeedMs) * Math.min(1, dt * 4);
      state.currentDist += state.currentSpeedMs * dt;

      if (state.currentDist >= state.route.totalDistanceM) {
        state.currentDist = 0;
        coDriver.reset();
      }

      const s = sampleRouteAtDistance(state.route, state.currentDist);
      // Interpolate lat/lon along route
      let lo = 0;
      let hi = state.route.samples.length - 1;
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1;
        if (state.route.samples[mid].dist <= state.currentDist) lo = mid;
        else hi = mid;
      }
      const a = state.route.samples[lo];
      const b = state.route.samples[hi];
      const t = b.dist > a.dist ? (state.currentDist - a.dist) / (b.dist - a.dist) : 0;
      const lat = a.lat + (b.lat - a.lat) * t;
      const lon = a.lon + (b.lon - a.lon) * t;
      const bearingDeg = headingRadToBearingDeg(s.heading);
      state.currentBearingDeg = bearingDeg;

      map3D.updateNavigationPose({
        lon,
        lat,
        bearingDeg,
        isBraking: s.isBraking,
        follow: state.followCamera,
        zoom: state.profile === 'cycling' ? 16.8 : 16.2,
      });

      updateNavHud();
      coDriver.update(state.route, state.currentDist, state.currentSpeedMs);
    }

    renderProjectedBadges();
  }
}

requestAnimationFrame(tick);
