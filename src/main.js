import './styles.css';
import {
  buildRallyRoute,
  sampleRouteAtDistance,
  roundRallyDistance,
  projectLatLon,
} from './engine/pacenotes.js';
import {
  ICONIC_STAGES,
  searchPlaces,
  fetchRoadRoute,
  getCurrentPosition,
} from './engine/routing.js';
import { CoDriver } from './engine/codriver.js';
import { RallyScene } from './scene/RallyScene.js';

/**
 * WTQ Rally — Main Application Controller
 */

const dom = {
  sceneContainer: document.getElementById('scene-container'),
  badgesLayer: document.getElementById('badges-layer'),
  pickerScreen: document.getElementById('picker-screen'),
  navHud: document.getElementById('nav-hud'),

  routeForm: document.getElementById('route-form'),
  startInput: document.getElementById('start-input'),
  destInput: document.getElementById('dest-input'),
  gpsStartBtn: document.getElementById('gps-start-btn'),
  startSuggestions: document.getElementById('start-suggestions'),
  destSuggestions: document.getElementById('dest-suggestions'),
  generateBtn: document.getElementById('generate-btn'),
  formError: document.getElementById('form-error'),
  stagesGrid: document.getElementById('stages-grid'),

  closeNavBtn: document.getElementById('close-nav-btn'),
  statusDot: document.getElementById('status-dot'),
  statusText: document.getElementById('status-text'),

  camToggleBtn: document.getElementById('cam-toggle-btn'),
  camToggleLabel: document.getElementById('cam-toggle-label'),
  audioToggleBtn: document.getElementById('audio-toggle-btn'),
  audioIconOn: document.getElementById('audio-icon-on'),
  audioIconOff: document.getElementById('audio-icon-off'),
  modeToggleBtn: document.getElementById('mode-toggle-btn'),
  modeToggleLabel: document.getElementById('mode-toggle-label'),
  zoomInBtn: document.getElementById('zoom-in-btn'),
  zoomOutBtn: document.getElementById('zoom-out-btn'),
  speedValue: document.getElementById('speed-value'),

  pacenoteSheet: document.getElementById('pacenote-sheet'),
  sheetHandleBtn: document.getElementById('sheet-handle-btn'),
  simControls: document.getElementById('sim-controls'),
  playPauseBtn: document.getElementById('play-pause-btn'),
  playIcon: document.getElementById('play-icon'),
  pauseIcon: document.getElementById('pause-icon'),
  routeScrubber: document.getElementById('route-scrubber'),
  simSpeedBtn: document.getElementById('sim-speed-btn'),
  langToggleBtn: document.getElementById('lang-toggle-btn'),

  nowLabel: document.getElementById('now-label'),
  stageTitleMini: document.getElementById('stage-title-mini'),
  heroCode: document.getElementById('hero-code'),
  heroEvo: document.getElementById('hero-evo'),
  next1Dist: document.getElementById('next1-dist'),
  next1Code: document.getElementById('next1-code'),
  next2Dist: document.getElementById('next2-dist'),
  next2Code: document.getElementById('next2-code'),
  roadbookSummary: document.getElementById('roadbook-summary'),
  roadbookList: document.getElementById('roadbook-list'),
};

const state = {
  route: null,
  selectedStart: null,
  selectedDest: null,
  driveMode: 'sim', // 'sim' | 'gps'
  isPlaying: false,
  simSpeedMultiplier: 1,
  currentDist: 0,
  currentSpeedMs: 0,
  activeNoteId: -1,
  gpsWatchId: null,
  inNav: false,
};

const scene = new RallyScene(dom.sceneContainer);
const coDriver = new CoDriver();

/* ================= AUTOCOMPLETE HELPERS ================= */

function setupAutocomplete(inputEl, listEl, onSelect) {
  let timer = null;

  inputEl.addEventListener('input', () => {
    onSelect(null);
    clearTimeout(timer);
    const val = inputEl.value.trim();
    if (val.length < 2) {
      listEl.classList.remove('open');
      listEl.innerHTML = '';
      return;
    }
    timer = setTimeout(async () => {
      const results = await searchPlaces(val);
      if (!results.length) {
        listEl.classList.remove('open');
        return;
      }
      listEl.innerHTML = '';
      for (const place of results) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'suggestion-item';
        btn.innerHTML = `<span class="suggestion-title">${escapeHtml(place.label)}</span>${
          place.sublabel ? `<span class="suggestion-sub">${escapeHtml(place.sublabel)}</span>` : ''
        }`;
        btn.addEventListener('click', () => {
          inputEl.value = place.label;
          onSelect(place);
          listEl.classList.remove('open');
        });
        listEl.appendChild(btn);
      }
      listEl.classList.add('open');
    }, 280);
  });

  document.addEventListener('click', (e) => {
    if (!inputEl.contains(e.target) && !listEl.contains(e.target)) {
      listEl.classList.remove('open');
    }
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

setupAutocomplete(dom.startInput, dom.startSuggestions, (p) => {
  state.selectedStart = p;
});
setupAutocomplete(dom.destInput, dom.destSuggestions, (p) => {
  state.selectedDest = p;
});

dom.gpsStartBtn.addEventListener('click', async () => {
  dom.startInput.placeholder = 'Zjišťuji GPS polohu…';
  try {
    const pos = await getCurrentPosition();
    state.selectedStart = pos;
    dom.startInput.value = 'Moje poloha (GPS)';
  } catch {
    showError('GPS poloha není dostupná. Zadej prosím startovní město.');
  } finally {
    dom.startInput.placeholder = 'Moje poloha (GPS) nebo město…';
  }
});

/* ================= ICONIC STAGES CHIPS ================= */

function renderStagesGrid() {
  dom.stagesGrid.innerHTML = '';
  for (const stage of ICONIC_STAGES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'stage-chip';
    btn.innerHTML = `
      <div class="stage-chip-name">${escapeHtml(stage.name)}</div>
      <div class="stage-chip-meta">${escapeHtml(stage.region)} · ${escapeHtml(stage.distanceHint)}</div>
    `;
    btn.addEventListener('click', () => {
      launchRoute(stage.start, stage.end, stage.name, stage.region);
    });
    dom.stagesGrid.appendChild(btn);
  }
}
renderStagesGrid();

/* ================= ROUTE GENERATION ================= */

function showError(msg) {
  dom.formError.textContent = msg;
  dom.formError.classList.toggle('visible', Boolean(msg));
}

function setLoading(loading) {
  dom.generateBtn.classList.toggle('loading', loading);
  dom.generateBtn.querySelector('.btn-label').textContent = loading
    ? 'Generuji 3D cestu & pacenotes…'
    : 'Vygenerovat 3D trasu & pacenotes';
}

dom.routeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');

  const destText = dom.destInput.value.trim();
  if (!destText && !state.selectedDest) {
    showError('Zadej prosím cíl cesty nebo vyber jednu z tras níže.');
    dom.destInput.focus();
    return;
  }

  setLoading(true);
  try {
    let dest = state.selectedDest;
    if (!dest) {
      const results = await searchPlaces(destText);
      if (!results.length) {
        throw new Error(`Nepodařilo se najít místo „${destText}“.`);
      }
      dest = results[0];
      state.selectedDest = dest;
    }

    let start = state.selectedStart;
    const startText = dom.startInput.value.trim();
    if (!start && startText && startText !== 'Moje poloha (GPS)') {
      const results = await searchPlaces(startText);
      if (results.length) start = results[0];
    }
    if (!start) {
      try {
        start = await getCurrentPosition(3500);
      } catch {
        // Default start ~8 km south-west of destination for instant 3D route preview
        start = {
          lat: dest.lat - 0.055,
          lon: dest.lon - 0.065,
          label: 'Start',
        };
      }
    }

    const title = `${start.label} → ${dest.label}`;
    await launchRoute(start, dest, title, 'WTQ Rally');
  } catch (err) {
    showError(err.message || 'Nepodařilo se vygenerovat trasu.');
  } finally {
    setLoading(false);
  }
});

async function launchRoute(start, end, name, subtitle = '') {
  setLoading(true);
  showError('');
  try {
    const { rawPoints } = await fetchRoadRoute(start, end);
    const route = buildRallyRoute(rawPoints, { name, subtitle });

    state.route = route;
    state.currentDist = 0;
    state.currentSpeedMs = 0;
    state.activeNoteId = -1;
    state.isPlaying = true;
    state.inNav = true;

    coDriver.reset();
    scene.loadRoute(route);
    scene.setCameraMode('chase');
    dom.camToggleLabel.textContent = '3D';
    dom.stageTitleMini.textContent = route.name;

    buildRoadbookUI(route);
    updatePlayIcons();

    dom.pickerScreen.classList.add('hidden');
    dom.navHud.classList.remove('hidden');

    // Initial HUD refresh
    const carState = sampleRouteAtDistance(route, 0);
    updateHudForState(carState);
  } catch (err) {
    showError(err.message || 'Chyba při načítání trasy.');
  } finally {
    setLoading(false);
  }
}

/* ================= ROADBOOK & PACENOTE HUD ================= */

function buildRoadbookUI(route) {
  dom.roadbookSummary.textContent = `${route.notes.length} zatáček · ${(route.totalDistanceM / 1000).toFixed(1)} km`;
  dom.roadbookList.innerHTML = '';

  for (const note of route.notes) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'roadbook-row';
    row.dataset.noteId = String(note.id);
    row.innerHTML = `
      <div class="rb-left">
        <span class="rb-code" style="color:${note.color}">${escapeHtml(note.linkedText)}</span>
        <span class="rb-evo">${escapeHtml(note.evolution)}</span>
      </div>
      <span class="rb-dist">${(note.startDist / 1000).toFixed(2)} km</span>
    `;
    row.addEventListener('click', () => {
      state.currentDist = Math.max(0, note.startDist - 35);
      coDriver.reset();
      const s = sampleRouteAtDistance(route, state.currentDist);
      scene.updateCar(s, 0.016, true);
      updateHudForState(s);
      dom.pacenoteSheet.classList.remove('expanded');
    });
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

function updateHudForState(carState) {
  const { route } = state;
  if (!route) return;

  // Remaining distance pill
  const remKm = carState.remainingM / 1000;
  const remText = remKm >= 1 ? `${remKm.toFixed(1)} km to go` : `${Math.round(carState.remainingM)} m to go`;
  const prefix = state.driveMode === 'gps' ? 'GPS · On route' : 'On route';
  dom.statusText.textContent = `${prefix} · ${remText}`;

  // Speedometer
  const kmh = Math.round((state.currentSpeedMs || carState.targetSpeedMs || 0) * 3.6);
  dom.speedValue.textContent = String(kmh);

  // Scrubber
  if (route.totalDistanceM > 0) {
    dom.routeScrubber.value = String(Math.round((state.currentDist / route.totalDistanceM) * 1000));
  }

  // Find current / next 2 pacenotes
  const notes = route.notes;
  let idx = notes.findIndex((n) => n.endDist >= state.currentDist - 8);
  if (idx === -1) idx = notes.length - 1;

  const curr = notes[idx];
  const next1 = notes[idx + 1] || null;
  const next2 = notes[idx + 2] || null;

  if (curr) {
    const distToCurr = Math.max(0, curr.startDist - state.currentDist);
    dom.nowLabel.textContent = distToCurr <= 45 ? 'now' : `in ${roundRallyDistance(distToCurr) || Math.round(distToCurr)} m`;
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
    dom.nowLabel.textContent = 'finish';
    dom.heroCode.textContent = 'FINISH';
    dom.heroCode.style.color = '#4ADE80';
    dom.heroEvo.textContent = '';
  }

  // Next 1
  if (next1) {
    const d1 = Math.max(0, next1.startDist - state.currentDist);
    dom.next1Dist.textContent = `${roundRallyDistance(d1) || Math.round(d1)} m`;
    dom.next1Code.innerHTML = renderLinkedNoteHtml(next1, notes[idx + 2]);
  } else {
    dom.next1Dist.textContent = 'Cíl';
    dom.next1Code.innerHTML = '<span style="color:#4ADE80">FINISH</span>';
  }

  // Next 2
  if (next2) {
    const d2 = Math.max(0, next2.startDist - state.currentDist);
    dom.next2Dist.textContent = `${roundRallyDistance(d2) || Math.round(d2)} m`;
    dom.next2Code.innerHTML = renderLinkedNoteHtml(next2, notes[idx + 3]);
  } else {
    dom.next2Dist.textContent = '—';
    dom.next2Code.innerHTML = '<span style="color:#5c6675">—</span>';
  }
}

/* ================= FLOATING 3D CORNER BADGES ================= */

function getArrowSvg(dir, color) {
  // Curved rally turn arrow (right or left)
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

  const badges = scene.projectUpcomingBadges(state.currentDist, 7);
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

/* ================= HUD CONTROLS ================= */

dom.closeNavBtn.addEventListener('click', () => {
  stopGpsWatch();
  state.isPlaying = false;
  state.inNav = false;
  coDriver.reset();
  dom.navHud.classList.add('hidden');
  dom.pickerScreen.classList.remove('hidden');
  dom.badgesLayer.innerHTML = '';
});

dom.camToggleBtn.addEventListener('click', () => {
  const next = scene.cameraMode === 'chase' ? 'map' : 'chase';
  scene.setCameraMode(next);
  dom.camToggleLabel.textContent = next === 'chase' ? '3D' : 'MAP';
});

dom.audioToggleBtn.addEventListener('click', () => {
  const next = !coDriver.enabled;
  coDriver.setEnabled(next);
  dom.audioIconOn.classList.toggle('hidden', !next);
  dom.audioIconOff.classList.toggle('hidden', next);
  dom.audioToggleBtn.classList.toggle('active', next);
});

dom.modeToggleBtn.addEventListener('click', () => {
  if (state.driveMode === 'sim') {
    state.driveMode = 'gps';
    dom.modeToggleLabel.textContent = 'GPS';
    dom.modeToggleBtn.classList.add('active');
    dom.simControls.classList.add('hidden');
    startGpsWatch();
  } else {
    state.driveMode = 'sim';
    dom.modeToggleLabel.textContent = 'SIM';
    dom.modeToggleBtn.classList.remove('active');
    dom.simControls.classList.remove('hidden');
    stopGpsWatch();
  }
});

dom.zoomInBtn.addEventListener('click', () => scene.adjustZoom(-0.22));
dom.zoomOutBtn.addEventListener('click', () => scene.adjustZoom(0.22));

dom.sceneContainer.addEventListener(
  'wheel',
  (e) => {
    if (!state.inNav) return;
    e.preventDefault();
    scene.adjustZoom(e.deltaY > 0 ? 0.12 : -0.12);
  },
  { passive: false }
);

dom.sheetHandleBtn.addEventListener('click', () => {
  dom.pacenoteSheet.classList.toggle('expanded');
});

function updatePlayIcons() {
  dom.playIcon.classList.toggle('hidden', state.isPlaying);
  dom.pauseIcon.classList.toggle('hidden', !state.isPlaying);
}

dom.playPauseBtn.addEventListener('click', () => {
  if (state.route && state.currentDist >= state.route.totalDistanceM - 2) {
    state.currentDist = 0;
    coDriver.reset();
  }
  state.isPlaying = !state.isPlaying;
  updatePlayIcons();
});

dom.routeScrubber.addEventListener('input', () => {
  if (!state.route) return;
  const frac = Number(dom.routeScrubber.value) / 1000;
  state.currentDist = frac * state.route.totalDistanceM;
  coDriver.reset();
  const s = sampleRouteAtDistance(state.route, state.currentDist);
  scene.updateCar(s, 0.016, true);
  updateHudForState(s);
});

const SIM_SPEEDS = [1, 1.5, 2];
dom.simSpeedBtn.addEventListener('click', () => {
  const nextIdx = (SIM_SPEEDS.indexOf(state.simSpeedMultiplier) + 1) % SIM_SPEEDS.length;
  state.simSpeedMultiplier = SIM_SPEEDS[nextIdx];
  dom.simSpeedBtn.textContent = `${state.simSpeedMultiplier}×`;
});

dom.langToggleBtn.addEventListener('click', () => {
  const next = coDriver.lang === 'cs' ? 'en' : 'cs';
  coDriver.setLang(next);
  dom.langToggleBtn.textContent = next.toUpperCase();
});

/* ================= LIVE GPS TRACKING ================= */

function startGpsWatch() {
  if (!navigator.geolocation || !state.route) return;
  stopGpsWatch();

  state.gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (!state.route) return;
      const { x, z } = projectLatLon(
        pos.coords.latitude,
        pos.coords.longitude,
        state.route.originLat,
        state.route.originLon
      );
      // Snap to nearest route sample
      let bestDist = state.currentDist;
      let bestSq = Infinity;
      for (const s of state.route.samples) {
        const sq = (s.x - x) ** 2 + (s.z - z) ** 2;
        if (sq < bestSq) {
          bestSq = sq;
          bestDist = s.dist;
        }
      }
      state.currentDist = bestDist;
      state.currentSpeedMs = Math.max(0, pos.coords.speed || 0);
    },
    () => {
      dom.statusText.textContent = 'Čekám na GPS signál…';
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
  );
}

function stopGpsWatch() {
  if (state.gpsWatchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(state.gpsWatchId);
    state.gpsWatchId = null;
  }
}

/* ================= MAIN 60 FPS ANIMATION LOOP ================= */

let lastTs = performance.now();

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - lastTs) / 1000);
  lastTs = now;

  if (state.route) {
    if (state.inNav && state.driveMode === 'sim' && state.isPlaying) {
      const sample = sampleRouteAtDistance(state.route, state.currentDist);
      const targetMs = sample.targetSpeedMs;
      state.currentSpeedMs += (targetMs - state.currentSpeedMs) * Math.min(1, dt * 4.5);
      state.currentDist += state.currentSpeedMs * state.simSpeedMultiplier * dt;

      if (state.currentDist >= state.route.totalDistanceM) {
        state.currentDist = state.route.totalDistanceM;
        state.isPlaying = false;
        state.currentSpeedMs = 0;
        updatePlayIcons();
      }
    } else if (!state.inNav) {
      // Gentle scenic ambient cruise on the background 3D stage behind the picker
      state.currentDist = (state.currentDist + 14 * dt) % Math.max(1, state.route.totalDistanceM);
      state.currentSpeedMs = 14;
    }

    const carState = sampleRouteAtDistance(state.route, state.currentDist);
    carState.speedMs = state.currentSpeedMs;

    scene.updateCar(carState, dt, false);

    if (state.inNav) {
      updateHudForState(carState);
      coDriver.update(state.route, state.currentDist, state.currentSpeedMs);
      renderProjectedBadges();
    }
  }

  scene.render();
}

/* ================= BOOTSTRAP AMBIENT BACKGROUND STAGE ================= */

(async function bootstrap() {
  requestAnimationFrame(tick);
  // Preload Červenohorské sedlo in background so the 3D road is alive behind the picker
  const stage = ICONIC_STAGES[1];
  try {
    const { rawPoints } = await fetchRoadRoute(stage.start, stage.end);
    const route = buildRallyRoute(rawPoints, { name: stage.name, subtitle: stage.region });
    if (!state.inNav) {
      state.route = route;
      scene.loadRoute(route);
      scene.setCameraMode('map');
    }
  } catch {
    // Non-critical background preview
  }
})();
