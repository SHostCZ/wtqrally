/**
 * WTQ Rally — Authentic Rally Pacenotes Engine
 *
 * Converts a geographic polyline ([lat, lon, ele?]) into:
 * 1. Uniformly resampled 3D metric road samples (x, y, z, dist, heading, curvature, grade, color)
 * 2. Authentic rally pacenotes (L/R, grade 1–6 / HP, +/-, OPENS / TIGHTENS / LONG, → links, distances)
 * 3. Realistic target speed profile for 3D simulation & braking lights
 */

export const GRADE_COLORS = {
  0: '#FFFFFF', // Straight
  6: '#4ADE80', // Fast green
  5: '#A3E635', // Lime
  4: '#FACC15', // Warm yellow
  3: '#FB923C', // Amber-orange
  2: '#F97316', // Deep orange
  1: '#EF4444', // Red / Hairpin
};

export const GRADE_SPEED_KMH = {
  0: 118,
  6: 102,
  5: 88,
  4: 72,
  3: 56,
  2: 40,
  1: 24,
};

const EARTH_RADIUS = 6371000;

/**
 * Project [lat, lon] to local tangent-plane meters relative to origin.
 * +X = East, -Z = North (Three.js right-handed Y-up convention).
 */
export function projectLatLon(lat, lon, originLat, originLon) {
  const latRad = (originLat * Math.PI) / 180;
  const x = ((lon - originLon) * Math.PI) / 180 * EARTH_RADIUS * Math.cos(latRad);
  const z = -((lat - originLat) * Math.PI) / 180 * EARTH_RADIUS;
  return { x, z };
}

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Resample metric polyline at uniform arc-length intervals (stepM meters).
 */
function resamplePolyline(points, stepM = 6) {
  if (points.length < 2) return points;
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dz = points[i].z - points[i - 1].z;
    cum.push(cum[i - 1] + Math.hypot(dx, dz));
  }
  const totalDist = cum[cum.length - 1];
  if (totalDist < stepM) return points;

  const out = [];
  let seg = 0;
  for (let d = 0; d <= totalDist; d += stepM) {
    while (seg < cum.length - 2 && cum[seg + 1] < d) seg++;
    const segLen = cum[seg + 1] - cum[seg];
    const t = segLen > 1e-6 ? (d - cum[seg]) / segLen : 0;
    const a = points[seg];
    const b = points[seg + 1];
    out.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      lat: a.lat + (b.lat - a.lat) * t,
      lon: a.lon + (b.lon - a.lon) * t,
      dist: d,
    });
  }
  const last = points[points.length - 1];
  if (totalDist - out[out.length - 1].dist > 1) {
    out.push({ ...last, dist: totalDist });
  }
  return out;
}

/**
 * Light Gaussian smoothing on x, z, y to eliminate map quantization noise
 * while preserving corner sharpness.
 */
function smoothSamples(samples, passes = 2) {
  let arr = samples.map((s) => ({ ...s }));
  for (let p = 0; p < passes; p++) {
    const next = arr.map((s) => ({ ...s }));
    for (let i = 1; i < arr.length - 1; i++) {
      next[i].x = arr[i - 1].x * 0.22 + arr[i].x * 0.56 + arr[i + 1].x * 0.22;
      next[i].z = arr[i - 1].z * 0.22 + arr[i].z * 0.56 + arr[i + 1].z * 0.22;
      next[i].y = arr[i - 1].y * 0.25 + arr[i].y * 0.5 + arr[i + 1].y * 0.25;
    }
    arr = next;
  }
  // Recompute exact arc-length after smoothing
  arr[0].dist = 0;
  for (let i = 1; i < arr.length; i++) {
    arr[i].dist =
      arr[i - 1].dist + Math.hypot(arr[i].x - arr[i - 1].x, arr[i].z - arr[i - 1].z);
  }
  return arr;
}

/**
 * Signed Menger curvature for 3 points in XZ plane.
 * Positive = Right turn, Negative = Left turn (in Three.js +X East, -Z North).
 */
function signedCurvature(p0, p1, p2) {
  const ax = p1.x - p0.x;
  const az = p1.z - p0.z;
  const bx = p2.x - p1.x;
  const bz = p2.z - p1.z;
  const cx = p2.x - p0.x;
  const cz = p2.z - p0.z;

  const la = Math.hypot(ax, az);
  const lb = Math.hypot(bx, bz);
  const lc = Math.hypot(cx, cz);
  const denom = la * lb * lc;
  if (denom < 1e-4) return 0;

  // 2D cross product in XZ: ax*bz - az*bx
  // When heading North (0, -1) and turning East (+1, 0):
  // a = (0, -1), b = (1, 0) => cross = 0*0 - (-1)*1 = +1 => RIGHT turn
  const cross = ax * bz - az * bx;
  return (2 * cross) / denom;
}

/**
 * Classify radius (meters) into authentic WRC rally grade 1–6 (or 0 for straight) and +/- modifier.
 * 6 = fastest gentle bend (green), 1 = tightest bend (red).
 */
export function radiusToGrade(radiusM) {
  if (!Number.isFinite(radiusM) || radiusM >= 520) {
    return { grade: 0, modifier: '' };
  }
  if (radiusM < 22) {
    return { grade: 1, modifier: radiusM < 14 ? '-' : '' };
  }
  if (radiusM < 46) {
    const mod = radiusM > 37 ? '+' : radiusM < 29 ? '-' : '';
    return { grade: 2, modifier: mod };
  }
  if (radiusM < 82) {
    const mod = radiusM > 68 ? '+' : radiusM < 56 ? '-' : '';
    return { grade: 3, modifier: mod };
  }
  if (radiusM < 145) {
    const mod = radiusM > 122 ? '+' : radiusM < 98 ? '-' : '';
    return { grade: 4, modifier: mod };
  }
  if (radiusM < 250) {
    const mod = radiusM > 212 ? '+' : radiusM < 172 ? '-' : '';
    return { grade: 5, modifier: mod };
  }
  const mod = radiusM > 410 ? '+' : radiusM < 300 ? '-' : '';
  return { grade: 6, modifier: mod };
}

/**
 * Round distance in meters to authentic rally pacenote increments.
 */
export function roundRallyDistance(meters) {
  if (meters < 25) return 0;
  if (meters < 60) return Math.round(meters / 10) * 10;
  if (meters < 120) return Math.round(meters / 20) * 20;
  if (meters < 300) return Math.round(meters / 50) * 50;
  return Math.round(meters / 100) * 100;
}

/**
 * Generate natural co-driver voice text in Czech or English.
 */
export function formatSpokenNote(note, nextNote, lang = 'cs') {
  const isCs = lang === 'cs';
  const dirWord = isCs
    ? note.dir === 'L' ? 'Levá' : 'Pravá'
    : note.dir === 'L' ? 'Left' : 'Right';

  const gradeWordsCs = {
    1: note.isHairpin ? 'vracák' : 'jedna',
    2: 'dva',
    3: 'tři',
    4: 'čtyři',
    5: 'pět',
    6: 'šest',
  };
  const gradeWordsEn = {
    1: note.isHairpin ? 'hairpin' : 'one',
    2: 'two',
    3: 'three',
    4: 'four',
    5: 'five',
    6: 'six',
  };

  let phrase = '';
  if (note.isHairpin) {
    phrase = isCs
      ? `${note.dir === 'L' ? 'Levý' : 'Pravý'} vracák`
      : `Hairpin ${note.dir === 'L' ? 'left' : 'right'}`;
  } else if (note.isSquare) {
    phrase = isCs
      ? `${note.dir === 'L' ? 'Levá' : 'Pravá'} devadesát`
      : `Square ${note.dir === 'L' ? 'left' : 'right'}`;
  } else {
    const gw = isCs ? gradeWordsCs[note.grade] : gradeWordsEn[note.grade];
    const modWord =
      note.modifier === '+'
        ? ' plus'
        : note.modifier === '-'
          ? isCs ? ' mínus' : ' minus'
          : '';
    phrase = `${dirWord} ${gw}${modWord}`;
  }

  if (note.evolution) {
    const evoMapCs = {
      OPENS: 'otevírá',
      TIGHTENS: 'utahuje',
      LONG: 'dlouhá',
      "DON'T CUT": 'neřež',
    };
    const evoMapEn = {
      OPENS: 'opens',
      TIGHTENS: 'tightens',
      LONG: 'long',
      "DON'T CUT": "don't cut",
    };
    phrase += `, ${(isCs ? evoMapCs : evoMapEn)[note.evolution] || note.evolution.toLowerCase()}`;
  }

  if (note.intoNext && nextNote) {
    const nextDir = isCs
      ? nextNote.dir === 'L' ? 'levá' : 'pravá'
      : nextNote.dir === 'L' ? 'left' : 'right';
    const nextG = nextNote.isHairpin
      ? isCs ? 'vracák' : 'hairpin'
      : nextNote.isSquare
        ? isCs ? 'devadesát' : 'square'
        : (isCs ? gradeWordsCs : gradeWordsEn)[nextNote.grade];
    phrase += isCs ? `, do ${nextDir} ${nextG}` : `, into ${nextDir} ${nextG}`;
  } else if (note.gapAfterRounded >= 30) {
    phrase += `, ${note.gapAfterRounded}`;
  }

  return phrase;
}

/**
 * Main entry point: takes raw route waypoints [{ lat, lon, ele? }]
 * and produces high-resolution 3D road dataset + authentic WRC rally pacenotes.
 */
export function buildRallyRoute(rawPoints, meta = {}) {
  if (!rawPoints || rawPoints.length < 2) {
    throw new Error('Route must contain at least 2 points.');
  }

  const originLat = rawPoints[0].lat;
  const originLon = rawPoints[0].lon;
  const baseEle = rawPoints[0].ele ?? 0;

  const projected = rawPoints.map((pt) => {
    const { x, z } = projectLatLon(pt.lat, pt.lon, originLat, originLon);
    return {
      x,
      y: ((pt.ele ?? baseEle) - baseEle) * 1.15,
      z,
      lat: pt.lat,
      lon: pt.lon,
    };
  });

  // High-resolution 2.5m resampling & gentle smoothing for silky smooth 3D road curves
  const resampled = resamplePolyline(projected, 2.5);
  const samples = smoothSamples(resampled, 2);
  const n = samples.length;

  // Compute tangent headings and multi-scale signed curvature (window adapted for 2.5m step)
  for (let i = 0; i < n; i++) {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(n - 1, i + 1)];
    samples[i].heading = Math.atan2(next.x - prev.x, next.z - prev.z);

    // 10m short window + 22.5m medium window
    const kShort = signedCurvature(
      samples[Math.max(0, i - 4)],
      samples[i],
      samples[Math.min(n - 1, i + 4)]
    );
    const kMed = signedCurvature(
      samples[Math.max(0, i - 9)],
      samples[i],
      samples[Math.min(n - 1, i + 9)]
    );
    const k = Math.abs(kShort) > Math.abs(kMed) * 1.25
      ? kShort * 0.65 + kMed * 0.35
      : kMed * 0.7 + kShort * 0.3;

    samples[i].curvature = k;
    const radius = Math.abs(k) > 1e-5 ? 1 / Math.abs(k) : Infinity;
    samples[i].radius = radius;
    const { grade } = radiusToGrade(radius);
    samples[i].grade = grade;
    samples[i].color = GRADE_COLORS[grade];
  }

  // Eliminate tiny single-sample color flicker
  const rawGrades = samples.map((s) => s.grade);
  for (let i = 1; i < n - 1; i++) {
    if (rawGrades[i] !== 0 && rawGrades[i - 1] === 0 && rawGrades[i + 1] === 0) {
      samples[i].grade = 0;
      samples[i].color = GRADE_COLORS[0];
    }
  }

  // Segment corners for authentic rally pacenotes (including gentle green 6 bends >= 8°)
  const CURV_START = 1 / 480;
  const CURV_END = 1 / 560;
  const notes = [];
  let i = 0;

  while (i < n) {
    const k = samples[i].curvature;
    if (Math.abs(k) < CURV_START) {
      i++;
      continue;
    }

    const sign = Math.sign(k); // +1 = R, -1 = L
    const startIdx = i;
    let endIdx = i;
    let maxAbsK = Math.abs(k);
    let apexIdx = i;
    let totalAngleRad = 0;

    while (endIdx < n - 1) {
      const nextK = samples[endIdx + 1].curvature;
      if (Math.sign(nextK) !== sign || Math.abs(nextK) < CURV_END) {
        break;
      }
      endIdx++;
      const absK = Math.abs(nextK);
      if (absK > maxAbsK) {
        maxAbsK = absK;
        apexIdx = endIdx;
      }
      const ds = samples[endIdx].dist - samples[endIdx - 1].dist;
      totalAngleRad += absK * ds;
    }

    const startDist = samples[startIdx].dist;
    const endDist = samples[endIdx].dist;
    const length = endDist - startDist;
    const totalAngleDeg = (totalAngleRad * 180) / Math.PI;
    const minRadius = maxAbsK > 1e-5 ? 1 / maxAbsK : Infinity;

    // Detect real curves down to gentle 8° green 6 bends
    if (totalAngleDeg >= 8 || (minRadius < 140 && totalAngleDeg >= 6)) {
      const { grade, modifier } = radiusToGrade(minRadius);
      const isHairpin = grade <= 2 && totalAngleDeg >= 120 && minRadius < 28;
      const isSquare = !isHairpin && minRadius < 26 && totalAngleDeg >= 72 && totalAngleDeg <= 112 && length < 52;

      const midIdx = Math.floor((startIdx + endIdx) / 2);
      let firstHalfK = 0;
      let secondHalfK = 0;
      const firstCount = Math.max(1, midIdx - startIdx + 1);
      const secondCount = Math.max(1, endIdx - midIdx + 1);
      for (let j = startIdx; j <= midIdx; j++) firstHalfK += Math.abs(samples[j].curvature);
      for (let j = midIdx; j <= endIdx; j++) secondHalfK += Math.abs(samples[j].curvature);
      firstHalfK /= firstCount;
      secondHalfK /= secondCount;

      let evolution = '';
      if (isHairpin && minRadius < 18) {
        evolution = "DON'T CUT";
      } else if (secondHalfK > firstHalfK * 1.35 && grade <= 4) {
        evolution = 'TIGHTENS';
      } else if (firstHalfK > secondHalfK * 1.35 && grade <= 4) {
        evolution = 'OPENS';
      } else if (length > 105 && totalAngleDeg > 42) {
        evolution = 'LONG';
      }

      const dir = sign > 0 ? 'R' : 'L';
      const effectiveGrade = isHairpin || isSquare ? 1 : (grade || 6);
      const shortCode = isHairpin ? 'HP' : isSquare ? '90°' : `${effectiveGrade}${modifier}`;
      const code = isHairpin ? `${dir} HP` : isSquare ? `${dir} 90°` : `${dir}${effectiveGrade}${modifier}`;

      notes.push({
        id: notes.length,
        dir,
        grade: effectiveGrade,
        modifier: isHairpin || isSquare ? '' : modifier,
        isHairpin,
        isSquare,
        evolution,
        color: GRADE_COLORS[effectiveGrade],
        startIdx,
        apexIdx,
        endIdx,
        startDist,
        apexDist: samples[apexIdx].dist,
        endDist,
        length: Math.round(length),
        minRadius: Math.round(minRadius),
        totalAngleDeg: Math.round(totalAngleDeg),
        position: {
          x: samples[apexIdx].x,
          y: samples[apexIdx].y,
          z: samples[apexIdx].z,
        },
        intoNext: false,
        gapAfter: 0,
        gapAfterRounded: 0,
        code,
        shortCode,
      });
    }

    i = endIdx + 1;
  }

  // Link consecutive corners (gap < 48m => "→" into next) and compute gaps
  for (let idx = 0; idx < notes.length; idx++) {
    const curr = notes[idx];
    const next = notes[idx + 1];
    if (next) {
      const gap = Math.max(0, next.startDist - curr.endDist);
      curr.gapAfter = Math.round(gap);
      curr.gapAfterRounded = roundRallyDistance(gap);
      curr.intoNext = gap < 48;
      curr.linkedText = curr.intoNext
        ? `${curr.code} → ${next.shortCode}`
        : curr.code;
      curr.badgeText = curr.intoNext
        ? `${curr.shortCode} → ${next.shortCode}`
        : curr.shortCode;
      curr.nextColor = next.color;
    } else {
      curr.gapAfter = Math.max(0, Math.round(samples[n - 1].dist - curr.endDist));
      curr.gapAfterRounded = roundRallyDistance(curr.gapAfter);
      curr.intoNext = false;
      curr.linkedText = curr.code;
      curr.badgeText = curr.shortCode;
      curr.nextColor = null;
    }
  }

  // Compute realistic speed profile (m/s) along the route with forward/backward braking pass
  const targetSpeedMs = samples.map((s) => (GRADE_SPEED_KMH[s.grade] || 110) / 3.6);
  const maxBrakeAccel = 5.8; // m/s^2 braking before tight corners
  const maxGasAccel = 3.4;   // m/s^2 acceleration out of corners

  // Backward pass (braking zones before corners)
  for (let idx = n - 2; idx >= 0; idx--) {
    const ds = Math.max(0.5, samples[idx + 1].dist - samples[idx].dist);
    const vMax = Math.sqrt(targetSpeedMs[idx + 1] ** 2 + 2 * maxBrakeAccel * ds);
    if (vMax < targetSpeedMs[idx]) targetSpeedMs[idx] = vMax;
  }
  // Forward pass (acceleration out of corners)
  for (let idx = 1; idx < n; idx++) {
    const ds = Math.max(0.5, samples[idx].dist - samples[idx - 1].dist);
    const vMax = Math.sqrt(targetSpeedMs[idx - 1] ** 2 + 2 * maxGasAccel * ds);
    if (vMax < targetSpeedMs[idx]) targetSpeedMs[idx] = vMax;
  }
  for (let idx = 0; idx < n; idx++) {
    samples[idx].targetSpeedMs = targetSpeedMs[idx];
    samples[idx].isBraking =
      idx < n - 3 && targetSpeedMs[idx + 3] < targetSpeedMs[idx] - 1.1;
  }

  const totalDistanceM = samples[n - 1].dist;

  // Compute bounding box for overview framing
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of samples) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;
  }

  return {
    name: meta.name || 'Rally Stage',
    subtitle: meta.subtitle || '',
    originLat,
    originLon,
    samples,
    notes,
    totalDistanceM,
    bounds: {
      minX,
      maxX,
      minZ,
      maxZ,
      centerX: (minX + maxX) / 2,
      centerZ: (minZ + maxZ) / 2,
      span: Math.max(maxX - minX, maxZ - minZ),
    },
  };
}

/**
 * Interpolate car state (x, y, z, heading, pitch, curvature, speed, braking) at distance d (meters).
 */
export function sampleRouteAtDistance(route, d) {
  const { samples, totalDistanceM } = route;
  const clamped = Math.max(0, Math.min(totalDistanceM, d));

  // Binary search for segment
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].dist <= clamped) lo = mid;
    else hi = mid;
  }

  const a = samples[lo];
  const b = samples[hi];
  const segLen = b.dist - a.dist;
  const t = segLen > 1e-5 ? (clamped - a.dist) / segLen : 0;

  // Shortest-angle heading interpolation
  let dh = b.heading - a.heading;
  while (dh > Math.PI) dh -= Math.PI * 2;
  while (dh < -Math.PI) dh += Math.PI * 2;

  const dy = b.y - a.y;
  const pitch = segLen > 0.1 ? Math.atan2(dy, segLen) : 0;

  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    heading: a.heading + dh * t,
    pitch,
    curvature: a.curvature + (b.curvature - a.curvature) * t,
    grade: a.grade,
    targetSpeedMs: a.targetSpeedMs + (b.targetSpeedMs - a.targetSpeedMs) * t,
    isBraking: a.isBraking || b.isBraking,
    dist: clamped,
    remainingM: Math.max(0, totalDistanceM - clamped),
  };
}
