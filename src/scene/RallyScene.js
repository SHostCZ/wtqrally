import * as THREE from 'three';

/**
 * WTQ Rally — Three.js 3D Road & Rally Car Navigation Scene
 *
 * Renders:
 * - Elevated 3D asphalt road with color-coded curvature ribbon (matching IMG_6624.png)
 * - Subtle dark minimalist contour terrain & side-trail context
 * - Sculpted 3D WRC-style Rally Car with spinning wheels, steering, body roll,
 *   LED headlights, and dynamic brake lights
 * - Dual 3D camera modes: 'chase' (3D car navigation) and 'map' (angled 3D route overview)
 * - Screen-space projection for razor-sharp floating corner pacenote badges
 */

export class RallyScene {
  constructor(container) {
    this.container = container;
    this.route = null;
    this.cameraMode = 'chase'; // 'chase' | 'map'
    this.zoomFactor = 1.0;     // 0.55 (close) .. 2.2 (far)
    this.isOverview = true;    // True before driving starts

    // Smooth camera state
    this.camPos = new THREE.Vector3(0, 60, 120);
    this.camTarget = new THREE.Vector3(0, 0, 0);
    this.overviewAngle = 0;

    // Car visual state
    this.wheelRotation = 0;
    this.currentRoll = 0;
    this.currentSteer = 0;

    this._initRenderer();
    this._initScene();
    this._initLights();
    this._initGround();
    this._initCar();
    this._bindResize();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    this.renderer.setClearColor(0x0b0d10, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.container.appendChild(this.renderer.domElement);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0d10);
    this.scene.fog = new THREE.FogExp2(0x0b0d10, 0.00095);

    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(46, w / h, 0.5, 4200);
    this._applyCameraOffset(w, h);
    this.camera.position.copy(this.camPos);

    this.routeGroup = new THREE.Group();
    this.scene.add(this.routeGroup);
  }

  _applyCameraOffset(w, h) {
    // Shift optical center upward by ~18% so the 3D car & road sit cleanly above the bottom pacenote sheet
    const yOffset = Math.round(h * 0.18);
    this.camera.setViewOffset(w, h, 0, yOffset, w, h);
  }

  _initLights() {
    const hemi = new THREE.HemisphereLight(0xcbd5e1, 0x0f141c, 0.9);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 1.35);
    dir.position.set(120, 240, 140);
    this.scene.add(dir);

    const rim = new THREE.DirectionalLight(0x60a5fa, 0.45);
    rim.position.set(-140, 90, -160);
    this.scene.add(rim);
  }

  _initGround() {
    // Subtle dark infinite matte ground plane
    const groundGeo = new THREE.PlaneGeometry(16000, 16000);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x0d1015,
      roughness: 0.95,
      metalness: 0.05,
    });
    this.ground = new THREE.Mesh(groundGeo, groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -3.0;
    this.scene.add(this.ground);
  }

  /**
   * Build a sculpted 3D WRC Rally Car (faces +Z locally so rotation.y = heading aligns cleanly).
   */
  _initCar() {
    this.carRoot = new THREE.Group();
    this.carBodyGroup = new THREE.Group();
    this.carRoot.add(this.carBodyGroup);

    // Materials
    const paintMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.25,
      metalness: 0.45,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x161a22,
      roughness: 0.45,
      metalness: 0.55,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      roughness: 0.1,
      metalness: 0.9,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15, // subtle rally yellow accent strip
      roughness: 0.35,
      metalness: 0.3,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x111317,
      roughness: 0.85,
      metalness: 0.1,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.3,
      metalness: 0.8,
    });

    // Lower chassis & widebody aero
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.56, 4.45), paintMat);
    chassis.position.set(0, 0.62, 0);
    this.carBodyGroup.add(chassis);

    // Front splitter & rear diffuser (carbon)
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.14, 4.62), carbonMat);
    splitter.position.set(0, 0.32, 0);
    this.carBodyGroup.add(splitter);

    // Racing stripe accent along hood & roof
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 4.35), accentMat);
    stripe.position.set(0, 0.91, 0.05);
    this.carBodyGroup.add(stripe);

    // Flared widebody fenders (4 corners)
    const fenderGeo = new THREE.BoxGeometry(0.22, 0.44, 1.05);
    const fenderOffsets = [
      [-1.06, 0.56, 1.32],
      [1.06, 0.56, 1.32],
      [-1.08, 0.58, -1.32],
      [1.08, 0.58, -1.32],
    ];
    for (const [fx, fy, fz] of fenderOffsets) {
      const f = new THREE.Mesh(fenderGeo, paintMat);
      f.position.set(fx, fy, fz);
      this.carBodyGroup.add(f);
    }

    // Hood scoop
    const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.12, 0.65), carbonMat);
    scoop.position.set(0, 0.94, 1.25);
    this.carBodyGroup.add(scoop);

    // Cabin / greenhouse
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.62, 2.05), glassMat);
    cabin.position.set(0, 1.18, -0.22);
    this.carBodyGroup.add(cabin);

    // Roof cap & WRC roof air vent
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.08, 1.55), paintMat);
    roof.position.set(0, 1.50, -0.26);
    this.carBodyGroup.add(roof);

    const roofVent = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.38), carbonMat);
    roofVent.position.set(0, 1.58, 0.12);
    this.carBodyGroup.add(roofVent);

    // Rear WRC twin-plane spoiler wing
    const wingPillarGeo = new THREE.BoxGeometry(0.08, 0.52, 0.36);
    const leftPillar = new THREE.Mesh(wingPillarGeo, carbonMat);
    leftPillar.position.set(-0.74, 1.16, -2.06);
    const rightPillar = new THREE.Mesh(wingPillarGeo, carbonMat);
    rightPillar.position.set(0.74, 1.16, -2.06);
    this.carBodyGroup.add(leftPillar, rightPillar);

    const wingMain = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.08, 0.44), carbonMat);
    wingMain.position.set(0, 1.44, -2.14);
    wingMain.rotation.x = 0.14;
    this.carBodyGroup.add(wingMain);

    const wingEndplateGeo = new THREE.BoxGeometry(0.06, 0.42, 0.56);
    const endL = new THREE.Mesh(wingEndplateGeo, accentMat);
    endL.position.set(-1.05, 1.38, -2.12);
    const endR = new THREE.Mesh(wingEndplateGeo, accentMat);
    endR.position.set(1.05, 1.38, -2.12);
    this.carBodyGroup.add(endL, endR);

    // LED Headlights (+Z front)
    const headlightMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
    const hlGeo = new THREE.BoxGeometry(0.48, 0.14, 0.08);
    const hlL = new THREE.Mesh(hlGeo, headlightMat);
    hlL.position.set(-0.74, 0.68, 2.23);
    const hlR = new THREE.Mesh(hlGeo, headlightMat);
    hlR.position.set(0.74, 0.68, 2.23);
    this.carBodyGroup.add(hlL, hlR);

    // Soft forward headlight beam cone on road
    const beamGeo = new THREE.ConeGeometry(3.4, 14, 16, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.rotation.x = -Math.PI / 2;
    beam.position.set(0, 0.42, 9.2);
    this.carBodyGroup.add(beam);

    // LED Tail / Brake Lights (-Z rear)
    this.brakeLightMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });
    const tlGeo = new THREE.BoxGeometry(0.56, 0.14, 0.08);
    const tlL = new THREE.Mesh(tlGeo, this.brakeLightMat);
    tlL.position.set(-0.72, 0.72, -2.23);
    const tlR = new THREE.Mesh(tlGeo, this.brakeLightMat);
    tlR.position.set(0.72, 0.72, -2.23);
    const tlBar = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.05, 0.07), this.brakeLightMat);
    tlBar.position.set(0, 0.72, -2.23);
    this.carBodyGroup.add(tlL, tlR, tlBar);

    // Brake glow light
    this.brakePointLight = new THREE.PointLight(0xff2222, 0.6, 10);
    this.brakePointLight.position.set(0, 0.8, -2.7);
    this.carBodyGroup.add(this.brakePointLight);

    // 4 Rotating 3D Wheels
    this.frontWheelPivots = [];
    this.wheelMeshes = [];
    const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.30, 18);
    wheelGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.32, 10);
    hubGeo.rotateZ(Math.PI / 2);

    const wheelPositions = [
      { x: -1.06, z: 1.32, front: true },
      { x: 1.06, z: 1.32, front: true },
      { x: -1.08, z: -1.32, front: false },
      { x: 1.08, z: -1.32, front: false },
    ];

    for (const wp of wheelPositions) {
      const pivot = new THREE.Group();
      pivot.position.set(wp.x, 0.38, wp.z);
      const wheelGroup = new THREE.Group();
      const tire = new THREE.Mesh(wheelGeo, tireMat);
      const hub = new THREE.Mesh(hubGeo, rimMat);
      wheelGroup.add(tire, hub);
      pivot.add(wheelGroup);
      this.carRoot.add(pivot);
      this.wheelMeshes.push(wheelGroup);
      if (wp.front) this.frontWheelPivots.push(pivot);
    }

    // Subtle navigation locator ring under the car (echoes IMG_6624.png cursor halo)
    const ringGeo = new THREE.RingGeometry(2.5, 3.2, 36);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(ringGeo, ringMat);
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.14;
    this.carRoot.add(halo);

    this.carRoot.visible = false;
    this.scene.add(this.carRoot);
  }

  /**
   * Build the 3D road ribbon, elevated shoulders, subtle map context trails,
   * and start/finish gantries for a processed RallyRoute.
   */
  loadRoute(route) {
    this.route = route;
    this._clearRouteGroup();

    const { samples } = route;
    if (samples.length < 2) return;

    // 1. Build outer dark 3D asphalt road deck (width 11m)
    const asphaltMesh = this._buildRibbonMesh(samples, {
      halfWidth: 5.5,
      yOffset: 0.0,
      useGradeColors: false,
      baseColor: new THREE.Color(0x1a1f28),
      thickness: 0.45,
    });
    this.routeGroup.add(asphaltMesh);

    // 2. Build vivid color-coded curvature center ribbon (width 6.0m, matching IMG_6624.png)
    const colorRibbon = this._buildRibbonMesh(samples, {
      halfWidth: 3.0,
      yOffset: 0.09,
      useGradeColors: true,
      thickness: 0,
    });
    this.routeGroup.add(colorRibbon);

    // 3. Crisp left & right road edge lines for 3D depth perception
    this._addRoadEdgeLines(samples, 5.55, 0.06, 0x2e3746);

    // 4. Subtle minimalist topographic context grid & dashed background trails
    this._addMinimalistMapContext(route);

    // 5. Start & Finish sleek 3D rally arches
    this._addGantry(samples[0], 0x4ade80);
    this._addGantry(samples[samples.length - 1], 0xef4444);

    // Position ground plane at lowest route elevation
    let minY = Infinity;
    for (const s of samples) if (s.y < minY) minY = s.y;
    this.ground.position.set(route.bounds.centerX, minY - 4.0, route.bounds.centerZ);

    // Place car at start
    this.carRoot.visible = true;
    this.updateCar({
      x: samples[0].x,
      y: samples[0].y,
      z: samples[0].z,
      heading: samples[0].heading,
      pitch: 0,
      curvature: 0,
      targetSpeedMs: 0,
      isBraking: false,
    }, 0.016, true);
  }

  _buildRibbonMesh(samples, { halfWidth, yOffset, useGradeColors, baseColor, thickness }) {
    const n = samples.length;
    const positions = new Float32Array(n * 2 * 3);
    const colors = new Float32Array(n * 2 * 3);
    const indices = [];

    const tmpColor = new THREE.Color();

    for (let i = 0; i < n; i++) {
      const s = samples[i];
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(n - 1, i + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;

      // Right normal in XZ plane
      const rx = -tz;
      const rz = tx;

      const lx = s.x - rx * halfWidth;
      const lz = s.z - rz * halfWidth;
      const rpx = s.x + rx * halfWidth;
      const rpz = s.z + rz * halfWidth;
      const py = s.y + yOffset;

      const vIdx = i * 6;
      positions[vIdx] = lx;
      positions[vIdx + 1] = py;
      positions[vIdx + 2] = lz;

      positions[vIdx + 3] = rpx;
      positions[vIdx + 4] = py;
      positions[vIdx + 5] = rpz;

      if (useGradeColors) {
        tmpColor.set(s.color);
      } else {
        tmpColor.copy(baseColor);
      }

      colors[vIdx] = tmpColor.r;
      colors[vIdx + 1] = tmpColor.g;
      colors[vIdx + 2] = tmpColor.b;
      colors[vIdx + 3] = tmpColor.r;
      colors[vIdx + 4] = tmpColor.g;
      colors[vIdx + 5] = tmpColor.b;

      if (i < n - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = useGradeColors
      ? new THREE.MeshBasicMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.85,
          metalness: 0.15,
          side: THREE.DoubleSide,
        });

    const mesh = new THREE.Mesh(geo, mat);

    // Optional subtle underside skirt for elevated 3D feel
    if (thickness > 0) {
      const group = new THREE.Group();
      group.add(mesh);
      return group;
    }
    return mesh;
  }

  _addRoadEdgeLines(samples, halfWidth, yOffset, hexColor) {
    const leftPts = [];
    const rightPts = [];
    const n = samples.length;
    for (let i = 0; i < n; i++) {
      const s = samples[i];
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(n - 1, i + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const len = Math.hypot(tx, tz) || 1;
      const rx = -tz / len;
      const rz = tx / len;
      leftPts.push(new THREE.Vector3(s.x - rx * halfWidth, s.y + yOffset, s.z - rz * halfWidth));
      rightPts.push(new THREE.Vector3(s.x + rx * halfWidth, s.y + yOffset, s.z + rz * halfWidth));
    }
    const mat = new THREE.LineBasicMaterial({ color: hexColor, transparent: true, opacity: 0.75 });
    this.routeGroup.add(
      new THREE.Line(new THREE.BufferGeometry().setFromPoints(leftPts), mat),
      new THREE.Line(new THREE.BufferGeometry().setFromPoints(rightPts), mat)
    );
  }

  _addMinimalistMapContext(route) {
    // Subtle dark contour rings / topographic lines around the route
    const { bounds, samples } = route;
    const minY = samples.reduce((m, s) => Math.min(m, s.y), Infinity);
    const size = Math.max(1200, bounds.span * 2.2);
    const divisions = Math.min(80, Math.max(24, Math.round(size / 80)));

    const grid = new THREE.GridHelper(size, divisions, 0x1b212c, 0x141922);
    grid.position.set(bounds.centerX, minY - 3.6, bounds.centerZ);
    grid.material.transparent = true;
    grid.material.opacity = 0.42;
    this.routeGroup.add(grid);
  }

  _addGantry(sample, accentHex) {
    const g = new THREE.Group();
    g.position.set(sample.x, sample.y, sample.z);
    g.rotation.y = sample.heading;

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262d38, roughness: 0.4, metalness: 0.7 });
    const barMat = new THREE.MeshBasicMaterial({ color: accentHex });

    const poleGeo = new THREE.CylinderGeometry(0.16, 0.16, 6.2, 8);
    const pL = new THREE.Mesh(poleGeo, poleMat);
    pL.position.set(-6.0, 3.1, 0);
    const pR = new THREE.Mesh(poleGeo, poleMat);
    pR.position.set(6.0, 3.1, 0);

    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(12.4, 0.42, 0.35), poleMat);
    crossbar.position.set(0, 6.2, 0);

    const lightStrip = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.12, 0.42), barMat);
    lightStrip.position.set(0, 6.02, 0);

    g.add(pL, pR, crossbar, lightStrip);
    this.routeGroup.add(g);
  }

  _clearRouteGroup() {
    while (this.routeGroup.children.length > 0) {
      const child = this.routeGroup.children.pop();
      child.traverse?.((obj) => {
        obj.geometry?.dispose?.();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose?.());
        else obj.material?.dispose?.();
      });
    }
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
  }

  adjustZoom(delta) {
    this.zoomFactor = Math.max(0.55, Math.min(2.2, this.zoomFactor + delta));
  }

  /**
   * Update 3D car transform, wheel spin, steering, body roll, brake lights, and camera.
   */
  updateCar(state, dt, snapCamera = false) {
    if (!state) return;

    // Position car cleanly on the 3D road
    this.carRoot.position.set(state.x, state.y + 0.12, state.z);
    this.carRoot.rotation.y = state.heading;

    // Spin wheels proportionally to speed
    const speedMs = state.speedMs ?? state.targetSpeedMs ?? 0;
    this.wheelRotation += (speedMs * dt) / 0.38;
    for (const w of this.wheelMeshes) {
      w.rotation.x = this.wheelRotation;
    }

    // Front wheel steering & subtle body roll into corners
    const targetSteer = THREE.MathUtils.clamp(-state.curvature * 14, -0.45, 0.45);
    this.currentSteer += (targetSteer - this.currentSteer) * Math.min(1, dt * 10);
    for (const p of this.frontWheelPivots) {
      p.rotation.y = this.currentSteer;
    }

    const targetRoll = THREE.MathUtils.clamp(state.curvature * speedMs * 0.14, -0.11, 0.11);
    this.currentRoll += (targetRoll - this.currentRoll) * Math.min(1, dt * 8);
    this.carBodyGroup.rotation.z = this.currentRoll;
    this.carBodyGroup.rotation.x = -state.pitch * 0.85 + (state.isBraking ? 0.035 : 0);

    // Dynamic brake light intensity
    if (state.isBraking) {
      this.brakeLightMat.color.setHex(0xff2b2b);
      this.brakePointLight.intensity = 2.6;
    } else {
      this.brakeLightMat.color.setHex(0x991b1b);
      this.brakePointLight.intensity = 0.45;
    }

    // Compute ideal camera position & lookAt target
    const fwdX = Math.sin(state.heading);
    const fwdZ = Math.cos(state.heading);

    let desiredPos;
    let desiredTarget;

    if (this.cameraMode === 'chase') {
      const distBack = 14.5 * this.zoomFactor;
      const height = 6.2 * this.zoomFactor;
      const lookAhead = 18 * this.zoomFactor;

      desiredPos = new THREE.Vector3(
        state.x - fwdX * distBack,
        state.y + height,
        state.z - fwdZ * distBack
      );
      desiredTarget = new THREE.Vector3(
        state.x + fwdX * lookAhead,
        state.y + 1.4,
        state.z + fwdZ * lookAhead
      );
    } else {
      // 'map' mode — angled 3D perspective looking far down the upcoming corners (like IMG_6624.png)
      const distBack = 58 * this.zoomFactor;
      const height = 98 * this.zoomFactor;
      const lookAhead = 95 * this.zoomFactor;

      desiredPos = new THREE.Vector3(
        state.x - fwdX * distBack,
        state.y + height,
        state.z - fwdZ * distBack
      );
      desiredTarget = new THREE.Vector3(
        state.x + fwdX * lookAhead,
        state.y,
        state.z + fwdZ * lookAhead
      );
    }

    if (snapCamera) {
      this.camPos.copy(desiredPos);
      this.camTarget.copy(desiredTarget);
    } else {
      const lerpAlpha = Math.min(1, dt * 4.8);
      this.camPos.lerp(desiredPos, lerpAlpha);
      this.camTarget.lerp(desiredTarget, lerpAlpha);
    }

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
  }

  /**
   * Project upcoming pacenotes to 2D screen coordinates for crisp floating badges on the 3D road.
   */
  projectUpcomingBadges(currentDist, maxVisible = 7) {
    if (!this.route?.notes?.length) return [];

    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const results = [];
    const vec = new THREE.Vector3();

    // Show notes from slightly behind/current up to 1.6 km ahead
    const candidates = this.route.notes.filter(
      (n) => n.apexDist >= currentDist - 15 && n.apexDist <= currentDist + 1800
    );

    for (const note of candidates) {
      if (results.length >= maxVisible) break;
      vec.set(note.position.x, note.position.y + 4.5, note.position.z);
      vec.project(this.camera);

      // Behind camera or offscreen check
      if (vec.z > 1 || vec.z < -1) continue;
      const sx = (vec.x * 0.5 + 0.5) * width;
      const sy = (-vec.y * 0.5 + 0.5) * height;

      // Keep badges clear of top bar and bottom sheet
      if (sx < 36 || sx > width - 36 || sy < 72 || sy > height - 220) continue;

      // De-clutter overlapping badges
      const tooClose = results.some(
        (r) => Math.abs(r.sx - sx) < 68 && Math.abs(r.sy - sy) < 34
      );
      if (tooClose) continue;

      results.push({
        note,
        sx,
        sy,
        distAhead: Math.max(0, Math.round(note.startDist - currentDist)),
      });
    }

    return results;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  _bindResize() {
    this._onResize = () => {
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.camera.aspect = w / h;
      this._applyCameraOffset(w, h);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', this._onResize);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this._clearRouteGroup();
    this.renderer.dispose();
  }
}
