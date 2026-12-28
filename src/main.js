import './styles.css';
import {
  buildRallyRoute,
  roundRallyDistance,
  projectLatLon,
  haversineMeters,
} from './engine/pacenotes.js';
import { searchPlaces, fetchRoadRoute } from './engine/routing.js';
import { CoDriver } from './engine/codriver.js';
import { RallyMap3D } from './map/RallyMap3D.js';

/**
 * WTQ Rally — Real GPS Rally Navigation Web App (iPhone / Mobile First)
 *
 * 1. Requests your live GPS location (Start is always your GPS position).
 * 2. Pick any destination worldwide on a clean 2D map (tap or search).
 * 3. Tap "Spustit navigaci" -> smoothly switches into 3D tilted navigation
 *    with color-coded corners (green gentle -> red tight), 3D car, live speed,
 *    Pause/Resume, voice co-driver, and Prev | HUGE NOW | Next rally pacenotes.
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
  gpsPromptBtn: document.getElementById('gps-prompt-btn'),
  startNavBtn: document.getElementById('start-nav-btn'),

  closeNavBtn: document.getElementById('close-nav-btn'),
  pauseNavBtn: document.getElementById('pause-nav-btn'),
  pauseIcon: document.getElementById('pause-icon'),
  resumeIcon: document.getElementById('resume-icon'),
  statusDot: document.getElementById('status-dot'),
  statusText: document.getElementById('status-text'),
  tiltToggleBtn: document.getElementById('tilt-toggle-btn'),
  tiltToggleLabel: document.getElementById('tilt-toggle-label'),
  recenterBtn: document.getElementById('recenter-btn'),
  trackCarLabel: document.getElementById('track-car-label'),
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
  heroArrow: document.getElementById('hero-arrow'),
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
  gpsPos: null,
  gpsLocked: false,
  gpsWatchId: null,
  hasCenteredOnGps: false,

  destination: null,
  profile: 'driving',
  route: null,
  routeDurationSec: 0,
  routeRequestSeq: 0,

  inNav: false,
  isPaused: false,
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
  return (180 - (rad * 180) / Math.PI + 360) % 360;
}

function formatDuration(sec) {
  const mins = Math.max(1, Math.round(sec / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h} h ${m} min`;
}

function updateTrackCarUI() {
  dom.recenterBtn.classList.toggle('tracking', state.followCamera);
  dom.trackCarLabel.textContent = state.followCamera ? 'Sleduji auto' : 'Sledovat auto';
}

/* ================= UNIFIED MAP (2D PICKER -> 3D NAVIGATION) ================= */

const map3D = new RallyMap3D(dom.mapContainer, {
  onMapTap: (lat, lon) => {
    if (state.inNav) return;
    setDestination({ lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
  },
  onUserDrag: () => {
    if (state.inNav && state.followCamera) {
      state.followCamera = false;
      updateTrackCarUI();
    }
  },
});

/* ================= LIVE GPS TRACKING (iOS SAFARI OPTIMIZED) ================= */

function applyGpsFix(pos) {
  const lat = pos.coords.latitude;
  const lon = pos.coords.longitude;
  const speedMs = Math.max(0, pos.coords.speed || 0);
  const gpsHeading = Number.isFinite(pos.coords.heading) ? pos.coords.heading : null;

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

  const wasLocked = state.gpsLocked;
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
  dom.gpsPromptBtn.classList.add('hidden');

  if (!state.hasCenteredOnGps) {
    state.hasCenteredOnGps = true;
    map3D.flyTo2D(lat, lon, 15);
    if (!state.destination) {
      dom.mapRouteStats.textContent = 'GPS aktivní · start je tvoje poloha';
    }
  }

  if (!wasLocked && state.destination && !state.inNav) {
    recalculateRoute(true);
  }

  if (!state.inNav) {
    map3D.carLayer.setPose(lon, lat, bearingDeg, false);
  } else if (!state.isPaused) {
    handleLiveGpsNavUpdate(state.gpsPos);
  }
}

function handleGpsError(err, fromUserGesture = false) {
  if (state.gpsLocked) return;
  dom.gpsPromptBtn.classList.remove('hidden');
  if (err?.code === 1) {
    dom.mapRouteStats.textContent =
      'Poloha zakázána — povol ji v iPhone: Nastavení → Soukromí → Polohové služby → Safari';
  } else if (err?.code === 2) {
    dom.mapRouteStats.textContent = 'GPS signál nedostupný — zkus to venku nebo klepni znovu';
  } else if (fromUserGesture) {
    dom.mapRouteStats.textContent = 'Čas vypršel — zkus klepnout na Povolit GPS znovu';
  } else {
    dom.mapRouteStats.textContent = 'Klepni na „Povolit moji GPS polohu“ níže';
  }
}

function startWatchLoop(highAccuracy = true) {
  if (!navigator.geolocation) return;
  if (state.gpsWatchId !== null) {
    navigator.geolocation.clearWatch(state.gpsWatchId);
  }
  state.gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => applyGpsFix(pos),
    (err) => {
      if (highAccuracy && err?.code === 3) {
        startWatchLoop(false);
      } else {
        handleGpsError(err, false);
      }
    },
    { enableHighAccuracy: highAccuracy, maximumAge: 5000, timeout: 15000 }
  );
}

/**
 * iOS Safari requires getCurrentPosition() inside a direct user tap to reliably
 * show the native Location prompt and lock immediately indoors or outdoors.
 */
function requestGpsFix(fromUserGesture = false) {
  if (!navigator.geolocation) {
    dom.mapRouteStats.textContent = 'GPS není v tomto prohlížeči podporována';
    return;
  }

  if (fromUserGesture) {
    dom.mapRouteStats.textContent = 'Zjišťuji tvoji iOS GPS polohu…';
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      applyGpsFix(pos);
      startWatchLoop(true);
    },
    (err) => {
      if (err?.code === 3) {
        // High-accuracy GPS timed out indoors -> fall back immediately to Wi-Fi/cell coarse fix
        navigator.geolocation.getCurrentPosition(
          (pos2) => {
            applyGpsFix(pos2);
            startWatchLoop(true);
          },
          (err2) => handleGpsError(err2, fromUserGesture),
          { enableHighAccuracy: false, maximumAge: 60000, timeout: 10000 }
        );
      } else {
        handleGpsError(err, fromUserGesture);
      }
    },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 }
  );
}

requestGpsFix(false);

/* ================= DESTINATION & ROUTING ================= */

function getEffectiveStart() {
  if (state.gpsPos) {
    return { lat: state.gpsPos.lat, lon: state.gpsPos.lon, label: 'Moje poloha' };
  }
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
    dom.startNavBtn.classList.remove('hidden');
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
      dom.startNavBtn.classList.add('hidden');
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

  const sample = route.samples[bestIdx];
  const roadBearing = headingRadToBearingDeg(sample.heading);
  const bearingDeg = gps.speedMs > 1.2 ? gps.bearingDeg : roadBearing;
  state.currentBearingDeg = bearingDeg;

  // Snap car cleanly onto the road ribbon when within normal GPS sidewalk accuracy (< 30m)
  const carLat = offRouteDistM < 30 ? sample.lat : gps.lat;
  const carLon = offRouteDistM < 30 ? sample.lon : gps.lon;

  map3D.updateNavigationPose({
    lon: carLon,
    lat: carLat,
    bearingDeg,
    isBraking: false,
    follow: state.followCamera,
    zoom: state.profile === 'cycling' ? 17.9 : 17.6,
  });

  updateNavHud();
  coDriver.update(route, state.currentDist, Math.max(gps.speedMs, state.profile === 'cycling' ? 5.5 : 10));

  const now = Date.now();
  if (offRouteDistM > 75 && !state.isRerouting && now - state.lastRerouteTs > 10000) {
    state.lastRerouteTs = now;
    recalculateRoute(false);
  }
}

/* ================= ENTER / PAUSE / EXIT NAVIGATION ================= */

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

function updatePauseUI() {
  dom.pauseIcon.classList.toggle('hidden', state.isPaused);
  dom.resumeIcon.classList.toggle('hidden', !state.isPaused);
  dom.pauseNavBtn.classList.toggle('paused', state.isPaused);
  dom.statusDot.classList.toggle('rerouting', state.isPaused || state.isRerouting);
}

function enterNavigation() {
  if (!state.route) return;

  coDriver.unlock();

  state.inNav = true;
  state.isPaused = false;
  state.followCamera = true;
  state.currentDist = 0;
  state.currentSpeedMs = state.gpsPos?.speedMs || 0;
  state.activeNoteId = -1;

  coDriver.reset();
  map3D.setPinsVisible(false);
  dom.pickerUi.classList.add('hidden');
  dom.navHud.classList.remove('hidden');
  updateTrackCarUI();
  dom.tiltToggleBtn.classList.add('active');
  dom.tiltToggleLabel.textContent = '3D';
  updatePauseUI();
  map3D.set3DTilt(true);

  requestWakeLock();

  const first = state.route.samples[0];
  const initBearing = headingRadToBearingDeg(first.heading);
  state.currentBearingDeg = initBearing;

  // Snap car onto the route start road so it aligns cleanly with the colored ribbon
  map3D.carLayer.setPose(first.lon, first.lat, initBearing, false);
  map3D.snapNavigationCamera({
    lon: first.lon,
    lat: first.lat,
    bearingDeg: initBearing,
    zoom: state.profile === 'cycling' ? 17.9 : 17.6,
  });

  updateNavHud();
}

function togglePauseNavigation() {
  state.isPaused = !state.isPaused;
  updatePauseUI();
  if (state.isPaused) {
    coDriver.reset();
    releaseWakeLock();
    dom.statusText.textContent = 'Pozastaveno';
  } else {
    requestWakeLock();
    if (state.gpsPos) {
      handleLiveGpsNavUpdate(state.gpsPos);
    } else {
      updateNavHud();
    }
  }
}

function exitNavigation() {
  state.inNav = false;
  state.isPaused = false;
  coDriver.reset();
  releaseWakeLock();

  dom.navHud.classList.add('hidden');
  dom.pickerUi.classList.remove('hidden');
  dom.badgesLayer.innerHTML = '';
  map3D.setPinsVisible(true);

  if (state.route) {
    map3D.setRoute(state.route, true);
  } else {
    map3D.enter2DPickerView();
  }
}

/* ================= PREV | HUGE NOW | NEXT HUD ================= */

function formatRallySubtitle(note, nextNote) {
  const isCs = coDriver.lang === 'cs';
  const dirText = note.isHairpin
    ? isCs ? (note.dir === 'L' ? 'LEVÝ VRACÁK' : 'PRAVÝ VRACÁK') : (note.dir === 'L' ? 'HAIRPIN LEFT' : 'HAIRPIN RIGHT')
    : note.isSquare
      ? isCs ? (note.dir === 'L' ? 'LEVÁ 90°' : 'PRAVÁ 90°') : (note.dir === 'L' ? 'SQUARE LEFT' : 'SQUARE RIGHT')
      : isCs
        ? `${note.dir === 'L' ? 'LEVÁ' : 'PRAVÁ'} ${note.grade}${note.modifier}`
        : `${note.dir === 'L' ? 'LEFT' : 'RIGHT'} ${note.grade}${note.modifier}`;

  const evoCs = {
    OPENS: 'OTEVÍRÁ',
    TIGHTENS: 'UTAHUJE',
    LONG: 'DLOUHÁ',
    "DON'T CUT": 'NEŘEŽ',
  };
  const evo = note.evolution ? (isCs ? evoCs[note.evolution] || note.evolution : note.evolution) : '';
  if (evo) return `${dirText} · ${evo}`;
  if (note.intoNext && nextNote) return `${dirText} → ${nextNote.shortCode}`;
  return dirText;
}

function getHeroArrowSvg(type, color) {
  if (type === 'STRAIGHT') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V5m0 0-5 5m5-5 5 5"/></svg>`;
  }
  if (type === 'HP_R') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 20V9a5 5 0 0 1 10 0v8m0 0-3.5-3.5M17 17l3.5-3.5"/></svg>`;
  }
  if (type === 'HP_L') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M17 20V9a5 5 0 0 0-10 0v8m0 0-3.5-3.5M7 17l3.5-3.5"/></svg>`;
  }
  if (type === 'R') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 19V11a5 5 0 0 1 5-5h7m0 0-4-4m4 4-4 4"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M18 19V11a5 5 0 0 0-5-5H6m0 0 4-4M6 6l4 4"/></svg>`;
}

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

  if (!state.isPaused && !state.isRerouting) {
    const remKm = remainingM / 1000;
    const remText = remKm >= 1 ? `${remKm.toFixed(1)} km` : `${Math.round(remainingM)} m`;
    const fracRem = route.totalDistanceM > 0 ? remainingM / route.totalDistanceM : 0;
    const eta = formatDuration(state.routeDurationSec * fracRem);
    dom.statusText.textContent = `On route · ${remText} · ${eta}`;
  }

  dom.speedValue.textContent = String(Math.round(state.currentSpeedMs * 3.6));

  const notes = route.notes;
  let idx = notes.findIndex((n) => n.endDist >= state.currentDist - 8);
  if (idx === -1) idx = notes.length;

  const prev = idx > 0 ? notes[idx - 1] : null;
  const curr = idx < notes.length ? notes[idx] : null;
  const next1 = idx + 1 < notes.length ? notes[idx + 1] : null;
  const next2 = idx + 2 < notes.length ? notes[idx + 2] : null;

  if (prev) {
    dom.prevCode.textContent = prev.code;
    dom.prevCode.style.color = prev.color;
  } else {
    dom.prevCode.textContent = 'START';
    dom.prevCode.style.color = '#5c6675';
  }

  if (curr) {
    const distToCurr = Math.max(0, curr.startDist - state.currentDist);
    dom.nowLabel.textContent =
      distToCurr <= 45 ? 'nyní' : `za ${roundRallyDistance(distToCurr) || Math.round(distToCurr)} m`;
    const arrowType = curr.isHairpin ? `HP_${curr.dir}` : curr.dir;
    dom.heroArrow.innerHTML = getHeroArrowSvg(arrowType, curr.color);
    dom.heroCode.textContent = curr.code;
    dom.heroCode.style.color = curr.color;
    dom.heroEvo.textContent = formatRallySubtitle(curr, next1);

    if (state.activeNoteId !== curr.id) {
      state.activeNoteId = curr.id;
      dom.roadbookList.querySelectorAll('.roadbook-row.active').forEach((el) => el.classList.remove('active'));
      const activeRow = dom.roadbookList.querySelector(`[data-note-id="${curr.id}"]`);
      if (activeRow) activeRow.classList.add('active');
    }
  } else if (remainingM > 35) {
    // Straight stretch to finish — never show premature FINISH while >35m remain!
    const remRounded = roundRallyDistance(remainingM) || Math.round(remainingM);
    dom.nowLabel.textContent = `cíl za ${remRounded} m`;
    dom.heroArrow.innerHTML = getHeroArrowSvg('STRAIGHT', '#FFFFFF');
    dom.heroCode.textContent = 'FLAT';
    dom.heroCode.style.color = '#FFFFFF';
    dom.heroEvo.textContent = coDriver.lang === 'cs' ? `ROVINKA · ${remRounded} M` : `STRAIGHT · ${remRounded} M`;
  } else {
    dom.nowLabel.textContent = 'cíl';
    dom.heroArrow.innerHTML = '';
    dom.heroCode.textContent = 'FINISH';
    dom.heroCode.style.color = '#4ADE80';
    dom.heroEvo.textContent = coDriver.lang === 'cs' ? 'JSI V CÍLI' : 'ARRIVED';
  }

  if (next1) {
    const d1 = Math.max(0, next1.startDist - state.currentDist);
    dom.next1Dist.textContent = `${roundRallyDistance(d1) || Math.round(d1)} m`;
    dom.next1Code.innerHTML = renderLinkedNoteHtml(next1, next2);
  } else if (remainingM > 35) {
    const remRounded = roundRallyDistance(remainingM) || Math.round(remainingM);
    dom.next1Dist.textContent = `${remRounded} m`;
    dom.next1Code.innerHTML = '<span style="color:#4ADE80">CÍL</span>';
  } else {
    dom.next1Dist.textContent = '—';
    dom.next1Code.innerHTML = '<span style="color:#5c6675">—</span>';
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

/* ================= UI EVENTS ================= */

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
    map3D.flyTo2D(state.gpsPos.lat, state.gpsPos.lon, 15.5);
  } else {
    requestGpsFix(true);
  }
});

dom.gpsPromptBtn.addEventListener('click', () => {
  requestGpsFix(true);
});

dom.mapZoomIn.addEventListener('click', () => map3D.zoomIn());
dom.mapZoomOut.addEventListener('click', () => map3D.zoomOut());

dom.mapClearBtn.addEventListener('click', () => {
  state.destination = null;
  state.route = null;
  dom.mapSearchInput.value = '';
  dom.mapClearBtn.classList.add('hidden');
  dom.startNavBtn.classList.add('hidden');
  dom.mapInstruction.textContent = 'Klepni na 2D mapu kam chceš jet';
  dom.mapRouteStats.textContent = state.gpsLocked
    ? 'GPS aktivní · start je tvoje poloha'
    : 'Klepni na „Povolit moji GPS polohu“ níže';
  map3D.setPins(null, null);
  map3D.setRoute(null, false);
});

dom.startNavBtn.addEventListener('click', enterNavigation);
dom.closeNavBtn.addEventListener('click', exitNavigation);
dom.pauseNavBtn.addEventListener('click', togglePauseNavigation);

dom.tiltToggleBtn.addEventListener('click', () => {
  const next = !map3D.is3DTilt;
  map3D.set3DTilt(next);
  dom.tiltToggleLabel.textContent = next ? '3D' : '2D';
  dom.tiltToggleBtn.classList.toggle('active', next);
});

dom.recenterBtn.addEventListener('click', () => {
  state.followCamera = true;
  updateTrackCarUI();
  const targetLat = state.gpsPos?.lat ?? state.route?.samples?.[0]?.lat;
  const targetLon = state.gpsPos?.lon ?? state.route?.samples?.[0]?.lon;
  if (targetLat != null && targetLon != null) {
    map3D.snapNavigationCamera({
      lon: targetLon,
      lat: targetLat,
      bearingDeg: state.currentBearingDeg,
      zoom: state.profile === 'cycling' ? 17.9 : 17.6,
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

// Keep floating corner badges synced smoothly during map pan/zoom/tilt
function badgeLoop() {
  requestAnimationFrame(badgeLoop);
  if (state.inNav && state.route) {
    renderProjectedBadges();
  }
}
requestAnimationFrame(badgeLoop);
