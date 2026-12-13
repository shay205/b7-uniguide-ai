import { CAMPUS_TOUR_STOPS, TOUR_DEFAULT_SPEED, TOUR_DEFAULT_SPEECH_RATE, TOUR_STOP_DWELL_MS } from './campus-tour.js';

/**
 * Course prerequisite visualization built with A-Frame's bundled Three.js instance.
 * A-Frame owns the only renderer; this controller adds Three.js objects to its scene.
 */
export const STATUS_COLORS = {
  eligible: '#56836b', ineligible: '#a65b55', uncertain: '#b58a43',
  information: '#477c9d', edge: '#aab4b4', edgeActive: '#9b8355',
};

const hasAFrame = () => typeof AFRAME !== 'undefined';

export function registerUniGuideComponents() {
  if (!hasAFrame()) return false;
  if (!AFRAME.components['reasoning-hud']) {
    AFRAME.registerComponent('reasoning-hud', {
      schema: { active: { type: 'boolean', default: true } },
      update() { this.el.setAttribute('visible', this.data.active); },
    });
  }
  if (!AFRAME.components['campus-walk']) {
    AFRAME.registerComponent('campus-walk', {
      tick(_time, delta) {
        this.el.sceneEl.__uniGuideController?.walkTick(delta);
      },
    });
  }
  return true;
}

export class AFrameController {
  constructor(options = {}) {
    this.scene = options.scene || (typeof document !== 'undefined' ? document.querySelector('a-scene') : null);
    this.world = null;
    this.onSelect = () => {};
    this.courses = [];
    this.initialized = false;
    this.initOptions = null;
    this.colliders = [];
    this.doors = [];
    this.interactables = [];
    this.graphRoot = null;
    this.courseNodes = new Map();
    this.courseEdges = [];
    this.selectedCourse = null;
    this.keys = new Set();
    this.walkSpeed = 4;
    this.lookSensitivity = 0.0022;
    this.isWalking = false;
    this.pointerLocked = false;
    this.tourFrame = null;
    this.tourActive = false;
    this.tourPaused = false;
    this.tourStopIndex = -1;
    this.tourDestinationIndex = -1;
    this.tourPath = [];
    this.tourWaypoint = 0;
    this.tourSpeechRate = TOUR_DEFAULT_SPEECH_RATE;
    this.tourSpeechPending = false;
    this.tourSpeechFinished = false;
    this.tourUtterance = null;
    this.tourWaitTimer = null;
    this.tourWaitStartedAt = 0;
    this.tourWaitRemaining = 0;
    this.tourSpeed = TOUR_DEFAULT_SPEED;
    this.tourStopCount = CAMPUS_TOUR_STOPS.length;
    this.tourPreviousFrameTime = 0;
    this.hud = '#xai-hud';
    this.mouseLook = { yaw: 0, pitch: 0 };
    registerUniGuideComponents();
  }

  async init({ courses = [], onSelect = () => {} } = {}) {
    this.initOptions = { courses, onSelect };
    if (!this.scene || !hasAFrame()) return false;
    if (!await this._waitForSceneReady() || !this.scene.renderer?.getContext?.()) return false;
    this.world = this.scene.querySelector('#ar-world') || this.scene;
    if (!this.world?.object3D) return false;
    this.courses = Array.isArray(courses) ? courses : [];
    this.onSelect = typeof onSelect === 'function' ? onSelect : () => {};
    this.world.object3D.clear();
    this.colliders = [];
    this.doors = [];
    this.interactables = [];
    if (!this._configureRenderer()) return false;

    this._buildCourseTree();
    this.scene.__uniGuideController = this;
    const rig = this.scene.querySelector('#ar-rig');
    const p = rig?.getAttribute('position');
    if (p) this.initialRigPosition = { x: p.x, y: p.y, z: p.z };
    if (rig?.object3D) this.initialRigRotation = rig.object3D.rotation.y;
    this._bindControls();
    this.initialized = true;
    return true;
  }

  _buildCourseTree() {
    const T = AFRAME.THREE;
    const root = new T.Group();
    root.name = 'course-prerequisite-tree';
    this.world.object3D.add(root);
    this.graphRoot = root;
    root.add(new T.HemisphereLight('#dce8ff', '#111827', 1.8));
    const keyLight = new T.DirectionalLight('#ffffff', 2);
    keyLight.position.set(-7, 10, 12);
    root.add(keyLight);
    this.courseNodes.clear();
    this.courseEdges = [];
    this.interactables = [];

    const courses = this.courses.filter((course) => course?.code);
    const byCode = new Map(courses.map((course) => [course.code, course]));
    const levels = new Map();
    const levelFor = (code, visiting = new Set()) => {
      if (levels.has(code)) return levels.get(code);
      if (visiting.has(code)) return 0;
      const course = byCode.get(code);
      if (!course) return 0;
      visiting.add(code);
      const level = Math.max(0, ...(course.prereqs || []).map((prereq) => byCode.has(prereq) ? levelFor(prereq, visiting) + 1 : 0));
      visiting.delete(code);
      levels.set(code, level);
      return level;
    };
    courses.forEach((course) => levelFor(course.code));
    const maxLevel = Math.max(0, ...levels.values());
    const columns = new Map();
    for (const course of courses) {
      const level = levels.get(course.code) || 0;
      if (!columns.has(level)) columns.set(level, []);
      columns.get(level).push(course);
    }

    const positions = new Map();
    for (const [level, column] of columns) {
      column.sort((a, b) => a.code.localeCompare(b.code));
      const x = (level - maxLevel / 2) * 4.5;
      column.forEach((course, index) => {
        positions.set(course.code, new T.Vector3(
          x,
          2.2 + ((column.length - 1) / 2 - index) * 1.8,
          (level % 2) * 0.18
        ));
      });
    }

    const nodeMaterial = new T.MeshStandardMaterial({ color: '#66758b', roughness: 0.36, metalness: 0.18, emissive: '#18243a' });
    const ringMaterial = new T.MeshStandardMaterial({ color: '#8fa0b8', roughness: 0.4, metalness: 0.25, emissive: '#27364f' });
    const edgeMaterial = new T.MeshStandardMaterial({ color: '#7b8ba4', roughness: 0.45, metalness: 0.12, transparent: true, opacity: 0.62 });

    for (const course of courses) {
      const position = positions.get(course.code);
      const node = new T.Group();
      node.name = `course-node-${course.code.replace(/\s+/g, '-')}`;
      node.position.copy(position);
      node.userData.courseCode = course.code;
      const sphere = new T.Mesh(new T.SphereGeometry(0.58, 28, 20), nodeMaterial.clone());
      sphere.name = `course-sphere-${course.code.replace(/\s+/g, '-')}`;
      sphere.userData.courseCode = course.code;
      sphere.castShadow = true;
      node.add(sphere);
      const halo = new T.Mesh(new T.TorusGeometry(0.78, 0.035, 8, 40), ringMaterial.clone());
      halo.rotation.x = Math.PI / 2;
      halo.userData.courseCode = course.code;
      node.add(halo);

      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 192;
      const context = canvas.getContext('2d');
      context.fillStyle = 'rgba(17, 31, 56, 0.94)';
      context.roundRect(2, 2, 508, 188, 28);
      context.fill();
      context.strokeStyle = '#9daec6';
      context.lineWidth = 5;
      context.stroke();
      context.textAlign = 'center';
      context.fillStyle = '#f5f7fb';
      context.font = '700 88px system-ui, sans-serif';
      context.fillText(course.code, 256, 82);
      context.fillStyle = '#c9d4e4';
      context.font = '500 38px system-ui, sans-serif';
      const title = course.name || course.title || course.code;
      context.fillText(title.length > 24 ? `${title.slice(0, 21)}...` : title, 256, 150);
      const texture = new T.CanvasTexture(canvas);
      texture.colorSpace = T.SRGBColorSpace;
      const label = new T.Mesh(
        new T.PlaneGeometry(3.4, 0.9),
        new T.MeshBasicMaterial({ map: texture, transparent: true, side: T.DoubleSide, depthWrite: false })
      );
      label.position.set(0, 1.0, 0.38);
      label.userData.courseCode = course.code;
      node.add(label);
      root.add(node);
      this.courseNodes.set(course.code, { node, sphere, halo, label, course });
      this.interactables.push(sphere);
    }

    for (const course of courses) {
      const coursePosition = positions.get(course.code);
      for (const prerequisiteCode of course.prereqs || []) {
        const prerequisitePosition = positions.get(prerequisiteCode);
        if (!prerequisitePosition) continue;
        const start = prerequisitePosition.clone().add(new T.Vector3(0, 0, 0.24));
        const end = coursePosition.clone().add(new T.Vector3(0, 0, 0.24));
        const middle = start.clone().add(end).multiplyScalar(0.5);
        middle.z += 0.45;
        const curve = new T.QuadraticBezierCurve3(start, middle, end);
        const tube = new T.Mesh(new T.TubeGeometry(curve, 24, 0.026, 7, false), edgeMaterial.clone());
        tube.name = `prerequisite-edge-${prerequisiteCode}-${course.code}`;
        root.add(tube);
        this.courseEdges.push({ mesh: tube, prerequisiteCode, courseCode: course.code });
      }
    }

  }

  async _waitForSceneReady(timeoutMs = 5000) {
    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      if (!this.scene) return false;
      const { width, height } = this.scene.getBoundingClientRect();
      if (width > 0 && height > 0 && (this.scene.hasLoaded || this.scene.loaded)) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  }

  _configureRenderer() {
    const renderer = this.scene.renderer;
    const THREE = AFRAME.THREE;
    try {
      if (!renderer?.getContext?.()) return false;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      this.scene.setAttribute('background', 'color: #111827');
      this.scene.setAttribute('fog', 'type: linear; color: #111827; near: 35; far: 95');
      return true;
    } catch (error) {
      console.error('Could not configure the A-Frame Three.js renderer:', error);
      return false;
    }
  }

  _buildRegistry() {
    const T = AFRAME.THREE;
    const group = this.world.object3D;
    const material = (color, roughness = 0.76, extra = {}) => new T.MeshStandardMaterial({ color, roughness, ...extra });
    const patternedMaterial = (color, pattern) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 512, 512);
      if (pattern === 'tile') {
        ctx.strokeStyle = 'rgba(55,49,42,.22)';
        ctx.lineWidth = 3;
        for (let p = 0; p <= 512; p += 128) {
          ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, 512); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(512, p); ctx.stroke();
        }
      } else {
        for (let i = 0; i < 1800; i++) {
          const x = (i * 73) % 512;
          const y = (i * 151) % 512;
          const shade = i % 2 ? 'rgba(255,255,255,.07)' : 'rgba(20,25,26,.045)';
          ctx.fillStyle = shade;
          ctx.fillRect(x, y, pattern === 'carpet' ? 2 : 1, pattern === 'carpet' ? 4 : 1);
        }
      }
      const texture = new T.CanvasTexture(canvas);
      texture.colorSpace = T.SRGBColorSpace;
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.repeat.set(3, 3);
      return new T.MeshStandardMaterial({ map: texture, roughness: pattern === 'tile' ? 0.42 : 0.88 });
    };
    const plaster = patternedMaterial('#e5dfd4', 'plaster');
    const concrete = patternedMaterial('#c8c0b3', 'concrete');
    const darkStone = material('#4c5557');
    const wood = material('#76523a', 0.56);
    const oak = material('#ba946d', 0.58);
    const navy = material('#142b4f', 0.48);
    const glass = material('#82a5ae', 0.22, { metalness: 0.22, transparent: true, opacity: 0.62 });
    const tile = patternedMaterial('#b8b2a7', 'tile');
    const carpet = patternedMaterial('#46545c', 'carpet');
    const chairFabric = material('#315866', 0.92);
    const green = material('#466b4d', 0.96);
    const white = material('#eee9df', 0.55);
    const collidable = (mesh, enabled = true, dynamic = false) => {
      if (enabled) this.colliders.push({ mesh, enabled: true, dynamic, bounds: null });
      return mesh;
    };
    const addBox = (parent, name, x, y, z, w, h, d, mat, { solid = true, cast = true, receive = true } = {}) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
      mesh.name = name;
      mesh.position.set(x, y, z);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      parent.add(mesh);
      if (solid) collidable(mesh);
      return mesh;
    };
    const addLabel = (parent, text, x, y, z, width = 4, height = 0.45, fill = '#142b4f', fontSize = 46, rotationY = 0) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 192;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#fff';
      ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 30);
      const texture = new T.CanvasTexture(canvas);
      texture.colorSpace = T.SRGBColorSpace;
      const mesh = new T.Mesh(new T.PlaneGeometry(width, height), new T.MeshBasicMaterial({ map: texture, side: T.DoubleSide }));
      mesh.position.set(x, y, z);
      mesh.rotation.y = rotationY;
      parent.add(mesh);
      return mesh;
    };
    const addLight = (color, intensity, x, y, z, distance = 18) => {
      const light = new T.PointLight(color, intensity, distance);
      light.position.set(x, y, z);
      light.castShadow = false;
      group.add(light);
      const fixture = new T.Mesh(new T.BoxGeometry(1.2, 0.035, 0.42), material('#fff8dc', 0.28, { emissive: '#fff2c4', emissiveIntensity: 0.38 }));
      fixture.position.set(x, 3.91, z);
      group.add(fixture);
    };
    const addFloor = (x, z, w, d, mat, y = -0.08) => addBox(group, 'floor', x, y, z, w, 0.16, d, mat, { solid: false });
    const addWall = (x, z, w, d, h = 4.2, y = h / 2 - 0.08, mat = plaster) => addBox(group, 'wall', x, y, z, w, h, d, mat);
    const addCorridorWall = (x, startZ, endZ, doors, mat = plaster) => {
      let cursor = startZ;
      const openings = doors
        .map(({ z, width }) => ({ high: z + width / 2, low: z - width / 2 }))
        .sort((a, b) => b.high - a.high);
      for (const opening of openings) {
        if (cursor - opening.high > 0.08) {
          addBox(group, 'corridor-wall', x, 2, (cursor + opening.high) / 2, 0.22, 4, cursor - opening.high, mat);
        }
        cursor = opening.low;
      }
      if (cursor - endZ > 0.08) addBox(group, 'corridor-wall', x, 2, (cursor + endZ) / 2, 0.22, 4, cursor - endZ, mat);
    };
    const addRoomSign = (side, name, z, width = 2.7) => {
      const rotationY = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      const x = side < 0 ? -3.8 : 3.8;
      const board = new T.Mesh(new T.BoxGeometry(width + 0.16, 0.62, 0.16), material('#bd9c61', 0.5));
      board.position.set(x, 2.82, z);
      board.rotation.y = rotationY;
      board.castShadow = true;
      group.add(board);
      addLabel(group, name, side < 0 ? -3.68 : 3.68, 2.82, z, width, 0.44, '#142b4f', 36, rotationY);
    };
    const addDoor = ({ name, x, z, width = 1.25, height = 2.45, rotation = 0, hingeSide = 1 }) => {
      const axisX = Math.cos(rotation);
      const axisZ = -Math.sin(rotation);
      const hinge = new T.Group();
      hinge.name = `door-hinge-${name}`;
      hinge.position.set(x - axisX * hingeSide * width / 2, -0.08, z - axisZ * hingeSide * width / 2);
      hinge.rotation.y = rotation;
      group.add(hinge);
      const door = new T.Mesh(new T.BoxGeometry(width, height, 0.12), wood);
      door.name = `door-${name}`;
      door.position.set(hingeSide * width / 2, height / 2, 0);
      door.castShadow = true;
      door.userData.door = { name, open: false, hinge, baseRotation: rotation, collider: null, target: rotation };
      hinge.add(door);
      collidable(door, true, true);
      const frame = material('#e6ded1', 0.58);
      for (const side of [-1, 1]) {
        addBox(group, 'door-frame', x + axisX * side * (width / 2 + 0.06), height / 2 - 0.08,
          z + axisZ * side * (width / 2 + 0.06), Math.abs(axisX) > 0.5 ? 0.12 : 0.22,
          height + 0.24, Math.abs(axisZ) > 0.5 ? 0.12 : 0.22, frame, { solid: false });
      }
      this.doors.push(door);
      this.interactables.push(door);
      return door;
    };
    const tree = (x, z) => {
      addBox(group, 'planter', x, 0.1, z, 1.8, 0.35, 1.8, concrete);
      const trunk = new T.Mesh(new T.CylinderGeometry(0.13, 0.22, 2.7, 10), wood);
      trunk.position.set(x, 1.5, z);
      trunk.castShadow = true;
      group.add(trunk);
      const crown = new T.Group();
      crown.position.set(x, 3.2, z);
      for (let i = 0; i < 7; i++) {
        const leaf = new T.Mesh(new T.IcosahedronGeometry(0.72 + (i % 3) * 0.12, 1), green);
        const a = i * 2.4;
        leaf.position.set(Math.cos(a) * 0.58, (i % 3) * 0.4, Math.sin(a) * 0.58);
        leaf.castShadow = true;
        crown.add(leaf);
      }
      group.add(crown);
    };
    const desk = (x, z, colorMat = oak, width = 2.2) => {
      addBox(group, 'desk-top', x, 0.78, z, width, 0.12, 1.05, colorMat);
      for (const dx of [-width * 0.43, width * 0.43]) {
        addBox(group, 'desk-leg', x + dx, 0.33, z, 0.1, 0.84, 0.9, darkStone);
      }
    };
    const chair = (x, z, colorMat = chairFabric) => {
      addBox(group, 'chair-seat', x, 0.48, z, 0.62, 0.14, 0.62, colorMat);
      addBox(group, 'chair-back', x, 0.88, z - 0.25, 0.62, 0.72, 0.13, colorMat);
      addBox(group, 'chair-stem', x, 0.2, z, 0.12, 0.45, 0.12, darkStone);
      addBox(group, 'chair-base', x, 0.05, z, 0.72, 0.08, 0.72, darkStone);
    };
    const computer = (x, z) => {
      addBox(group, 'monitor', x, 1.27, z, 0.82, 0.55, 0.08, darkStone);
      addBox(group, 'monitor-screen', x, 1.28, z + 0.045, 0.7, 0.43, 0.018, navy, { solid: false, cast: false });
      addBox(group, 'monitor-stand', x, 0.98, z, 0.11, 0.22, 0.12, darkStone);
      addBox(group, 'keyboard', x, 0.88, z + 0.28, 0.62, 0.035, 0.22, darkStone, { solid: false, cast: false });
    };

    const ambient = new T.HemisphereLight('#f0f3f4', '#53605b', 1.15);
    group.add(ambient);
    const sun = new T.DirectionalLight('#fff0d6', 2.2);
    sun.position.set(-15, 23, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -35;
    sun.shadow.camera.right = 35;
    sun.shadow.camera.top = 35;
    sun.shadow.camera.bottom = -35;
    group.add(sun);

    // Grounds and approach road
    addFloor(0, 12, 72, 64, material('#78906f', 0.98), -0.24);
    addBox(group, 'campus-road', 0, -0.16, 23, 40, 0.08, 8, material('#41484a', 0.92), { solid: false });
    addBox(group, 'walkway', 0, -0.11, 10, 9, 0.08, 24, material('#c7c0b3', 0.82), { solid: false });
    for (const x of [-18, 18]) {
      addBox(group, 'gate-pillar', x, 2.2, 23, 1.1, 4.4, 1.1, darkStone);
      addBox(group, 'gate-cap', x, 4.52, 23, 1.5, 0.25, 1.5, oak, { solid: false });
    }
    addBox(group, 'gate-beam', 0, 4.0, 23, 36, 0.7, 0.75, darkStone);
    addBox(group, 'university-entrance-sign', 0, 2.4, 23.5, 4.4, 0.92, 0.18, navy, { solid: false });
    addLabel(group, 'KARATINA UNIVERSITY', 0, 2.4, 23.61, 4.0, 0.57, '#142b4f', 66);
    addBox(group, 'entrance-sign-support', -1.9, 3.3, 23.5, 0.12, 1.28, 0.12, oak, { solid: false });
    addBox(group, 'entrance-sign-support', 1.9, 3.3, 23.5, 0.12, 1.28, 0.12, oak, { solid: false });
    addBox(group, 'entrance-sign-trim', 0, 2.89, 23.62, 4.4, 0.055, 0.12, oak, { solid: false });
    addBox(group, 'entrance-sign-trim', 0, 1.91, 23.62, 4.4, 0.055, 0.12, oak, { solid: false });
    addBox(group, 'gate-wing-left', -11.5, 1.45, 23, 13, 2.9, 0.3, material('#58615c', 0.68));
    addBox(group, 'gate-wing-right', 11.5, 1.45, 23, 13, 2.9, 0.3, material('#58615c', 0.68));
    addBox(group, 'road-line', 0, -0.105, 23, 0.16, 0.015, 7.8, material('#eee6c9', 0.8), { solid: false });
    for (const [x, z] of [[-25, 8], [-23, 15], [25, 8], [23, 16], [-28, 22], [28, 22]]) tree(x, z);
    for (const [x, z] of [[-12, 10], [12, 10], [-12, 18], [12, 18]]) {
      addBox(group, 'bench-seat', x, 0.52, z, 2.2, 0.14, 0.62, oak);
      addBox(group, 'bench-back', x, 0.94, z - 0.24, 2.2, 0.62, 0.12, wood);
      addBox(group, 'bench-legs', x, 0.24, z, 0.14, 0.48, 0.14, darkStone);
    }

    // One coherent Registry/Student Services building, sized for human navigation.
    addFloor(0, -15.1, 26, 30.2, tile);
    addFloor(0, -15.1, 24, 28.5, material('#a18a70', 0.85), 4.08);
    addBox(group, 'registry-roof', 0, 4.16, -15.1, 26.4, 0.22, 30.5, white);
    addBox(group, 'registry-left-wall', -12.9, 2.0, -15.1, 0.32, 4.2, 30.2, plaster);
    addBox(group, 'registry-right-wall', 12.9, 2.0, -15.1, 0.32, 4.2, 30.2, plaster);
    addWall(-7.65, 0, 10.5, 0.35);
    addWall(7.65, 0, 10.5, 0.35);
    addWall(0, -30.2, 26, 0.35);
    addBox(group, 'front-canopy', 0, 4.12, 0.45, 13, 0.25, 2.4, oak);
    for (const x of [-6.4, 6.4]) addBox(group, 'entry-column', x, 1.9, 0.48, 0.5, 3.8, 0.55, white);

    // Front facade glazing and open double-door entry.
    for (const x of [-10.2, -8.0, -5.8, 5.8, 8.0, 10.2]) {
      addBox(group, 'front-window-frame', x, 1.78, -0.12, 1.75, 2.42, 0.16, darkStone, { solid: false });
      addBox(group, 'front-glazing', x, 1.78, -0.22, 1.53, 2.16, 0.045, glass, { solid: false, cast: false });
      addBox(group, 'window-mullion', x, 1.78, -0.26, 0.055, 2.12, 0.03, white, { solid: false, cast: false });
    }
    for (const [left, right] of [[-12.74, -1.7], [1.7, 12.74]]) {
      addBox(group, 'front-facade-sill', (left + right) / 2, 0.34, 0, right - left, 0.68, 0.38, plaster);
    }
    addBox(group, 'front-facade-upper', 0, 3.45, 0, 25.48, 1.5, 0.38, plaster);
    for (const [left, right] of [
      [-12.74, -10.965], [-9.435, -8.765], [-7.235, -6.565], [-5.035, -1.7],
      [1.7, 5.035], [6.565, 7.235], [8.765, 9.435], [10.965, 12.74],
    ]) {
      addBox(group, 'front-facade-pier', (left + right) / 2, 1.78, 0, right - left, 2.16, 0.38, plaster);
    }
    addBox(group, 'entry-header', 0, 3.55, 0, 3.4, 0.9, 0.38, plaster);
    addLabel(group, 'ACADEMIC & STUDENT SERVICES', 0, 3.58, -0.22, 8.1, 0.56);
    this._makeDoor(addDoor, group, { name: 'main entrance left', x: -0.72, z: -0.02, width: 1.38, rotation: 0, hingeSide: -1 }, wood, collidable);
    this._makeDoor(addDoor, group, { name: 'main entrance right', x: 0.72, z: -0.02, width: 1.38, rotation: 0, hingeSide: 1 }, wood, collidable);
    this.doors.forEach((door) => { if (door.userData.door.name.startsWith('main entrance')) this._toggleDoor(door, true); });

    // Lobby: reception, queuing space, registry counter and UniGuide kiosk.
    addBox(group, 'reception-front', -2.0, 0.64, -8.0, 4.6, 1.22, 0.34, wood);
    addBox(group, 'reception-worktop', -2.0, 1.3, -7.88, 4.9, 0.14, 0.72, oak);
    addBox(group, 'counter-inlay', -2.0, 0.72, -7.81, 3.4, 0.62, 0.035, material('#d2b798', 0.8), { solid: false });
    addLabel(group, 'RECEPTION  •  REGISTRATION  •  RECORDS', -2.0, 1.63, -7.82, 5.1, 0.42);
    for (const x of [-3.3, -1.6, -0.1]) {
      computer(x, -7.55);
      chair(x, -6.9);
    }
    for (const x of [3.8, 5.8, 7.8, 9.8]) {
      for (const z of [-2.7, -4.4]) {
        addBox(group, 'waiting-seat', x, 0.48, z, 1.32, 0.18, 0.72, chairFabric);
        addBox(group, 'waiting-back', x, 0.92, z - 0.28, 1.32, 0.78, 0.16, chairFabric);
        addBox(group, 'seat-leg', x - 0.48, 0.22, z, 0.1, 0.46, 0.1, darkStone);
        addBox(group, 'seat-leg', x + 0.48, 0.22, z, 0.1, 0.46, 0.1, darkStone);
      }
    }
    for (const [x, z] of [[-9.5, -4], [10.0, -4], [-9.5, -11], [10.0, -11]]) {
      addBox(group, 'lobby-pillar', x, 1.95, z, 0.38, 3.9, 0.38, concrete);
    }
    // Corridor opens at the back of the lobby and connects real rooms.
    addWall(-8.5, -10.2, 8.8, 0.28);
    addWall(8.5, -10.2, 8.8, 0.28);
    const westDoorways = [
      { name: 'academic registry', x: -4.02, z: -11.95, width: 1.35, rotation: Math.PI / 2, hingeSide: 1 },
      { name: 'admissions office', x: -4.02, z: -15.25, width: 1.35, rotation: Math.PI / 2, hingeSide: 1 },
      { name: 'examinations office', x: -4.02, z: -18.45, width: 1.35, rotation: Math.PI / 2, hingeSide: 1 },
      { name: 'student affairs office', x: -4.02, z: -21.75, width: 1.35, rotation: Math.PI / 2, hingeSide: 1 },
      { name: 'academic advising office', x: -4.02, z: -24.8, width: 1.4, rotation: Math.PI / 2, hingeSide: 1 },
      { name: 'deans office', x: -4.02, z: -27.15, width: 1.35, rotation: Math.PI / 2, hingeSide: 1 },
    ];
    const eastDoorways = [
      { name: 'computer laboratory', x: 4.02, z: -13.1, width: 1.6, rotation: Math.PI / 2, hingeSide: -1 },
      { name: 'library', x: 4.02, z: -17.5, width: 1.5, rotation: Math.PI / 2, hingeSide: -1 },
      { name: 'lecture room 01', x: 4.02, z: -23.0, width: 1.7, rotation: Math.PI / 2, hingeSide: -1 },
      { name: 'student common area', x: 4.02, z: -27.5, width: 1.7, rotation: Math.PI / 2, hingeSide: -1 },
    ];
    addCorridorWall(-4.0, -10.2, -30.0, westDoorways);
    addCorridorWall(4.0, -10.2, -30.0, eastDoorways);

    // West wing: registry, admissions, examinations, student affairs and advising.
    for (const z of [-13.65, -16.95, -20.05, -23.35, -26.5]) addWall(-8.5, z, 8.7, 0.2);
    // Dean's and staff offices share the rear suite, joined by a real internal doorway.
    addBox(group, 'staff-suite-wall-upper', -8.5, 2, -27.05, 0.22, 4, 1.1, plaster);
    addBox(group, 'staff-suite-wall-lower', -8.5, 2, -29.3, 0.22, 4, 1.0, plaster);

    // East wing: laboratory, library, lecture room and student common area.
    for (const z of [-15.1, -20.05, -25.1]) addWall(8.5, z, 8.7, 0.2);

    this._buildRoom({ addBox, addWall, addLabel, desk, chair, computer, materials: { plaster, concrete, wood, oak, navy, glass, carpet, chairFabric, darkStone, material }, group });
    const roomDoors = [
      ...westDoorways,
      ...eastDoorways,
      { name: 'staff offices', x: -8.5, z: -28.2, width: 1.2, rotation: Math.PI / 2, hingeSide: -1 },
    ];
    roomDoors.forEach((spec) => addDoor(spec));
    for (const room of westDoorways) addRoomSign(-1, room.name.toUpperCase(), room.z);
    for (const room of eastDoorways) addRoomSign(1, room.name.toUpperCase(), room.z);
    const staffBoard = new T.Mesh(new T.BoxGeometry(2.7, 0.62, 0.16), material('#bd9c61', 0.5));
    staffBoard.position.set(-8.5, 2.82, -28.2);
    staffBoard.rotation.y = Math.PI / 2;
    staffBoard.castShadow = true;
    group.add(staffBoard);
    addLabel(group, 'STAFF OFFICES', -8.38, 2.82, -28.2, 2.55, 0.44, '#142b4f', 36, Math.PI / 2);

    // UniGuide physical kiosk near the public reception; click it or press E nearby.
    const kiosk = new T.Group();
    kiosk.name = 'uniguide-kiosk';
    kiosk.position.set(8.2, 0, -7.4);
    group.add(kiosk);
    addBox(kiosk, 'kiosk-pedestal', 0, 0.66, 0, 1.5, 1.32, 0.82, navy);
    addBox(kiosk, 'kiosk-screen-frame', 0, 1.72, -0.12, 1.42, 0.84, 0.14, darkStone);
    addBox(kiosk, 'kiosk-screen', 0, 1.72, -0.21, 1.22, 0.64, 0.035, material('#0e2136', 0.25, { emissive: '#071a2b', emissiveIntensity: 0.3 }), { solid: false });
    addLabel(kiosk, 'UNIGUIDE AI  •  ASK HERE', 0, 1.76, -0.235, 1.12, 0.38, '#0f2947', 38);
    kiosk.userData.interaction = 'kiosk';
    this.interactables.push(kiosk);
    addBox(group, 'kiosk-sign-backing', 8.2, 2.45, -7.98, 2.6, 0.48, 0.12, navy, { solid: false });
    addLabel(group, 'UNIGUIDE AI ADVISING', 8.2, 2.45, -8.05, 2.45, 0.34, '#142b4f', 32);

    // Offices, wall trims, lamps and daylight glazing.
    for (const z of [-12, -16, -20, -24, -28]) addLight('#fff1cf', 0.68, 0, 3.45, z, 12);
    for (const z of [-3.1, -6.3, -9.5]) {
      addBox(group, 'window-sill', -12.7, 1.35, z, 0.1, 0.1, 2.4, oak, { solid: false });
      addBox(group, 'window-sill', 12.7, 1.35, z, 0.1, 0.1, 2.4, oak, { solid: false });
    }
    group.updateMatrixWorld(true);
    for (const item of this.colliders) item.bounds = new T.Box3().setFromObject(item.mesh);
  }

  _makeDoor(factory, _group, spec) {
    const door = factory(spec);
    door.userData.door.collider = this.colliders.find((c) => c.mesh === door) || null;
    return door;
  }

  _buildRoom({ addBox, addWall, addLabel, desk, chair, computer, materials, group }) {
    const { concrete, carpet, wood, oak, glass, chairFabric, darkStone } = materials;
    const rug = materials.material('#788078', 0.96);
    const roomFloor = (side, z, depth, finish = carpet) =>
      addBox(group, 'room-floor', side * 8.5, 0.015, z, 8.7, 0.04, depth, finish, { solid: false });

    // West wing administrative rooms.
    roomFloor(-1, -11.95, 3.3, rug);
    addBox(group, 'registry-counter', -9.1, 0.65, -12.55, 4.4, 1.2, 0.32, wood);
    addBox(group, 'registry-counter-top', -9.1, 1.3, -12.55, 4.7, 0.14, 0.62, oak);
    for (const x of [-10.6, -8.0]) { computer(x, -12.4); chair(x, -11.7, chairFabric); }
    addBox(group, 'registry-record-shelves', -12.2, 1.5, -11.0, 0.45, 3, 1.7, wood);

    roomFloor(-1, -15.3, 3.3, carpet);
    desk(-9.0, -15.85, oak, 2.3);
    desk(-11.5, -14.65, oak, 2.0);
    computer(-9.0, -15.85);
    chair(-9.0, -14.98, chairFabric);
    chair(-11.5, -14.65, chairFabric);
    addBox(group, 'admissions-waiting-seat', -7.0, 0.48, -14.75, 1.55, 0.18, 0.72, chairFabric);
    addBox(group, 'admissions-waiting-back', -7.0, 0.92, -15.02, 1.55, 0.78, 0.16, chairFabric);

    roomFloor(-1, -18.5, 3.1, rug);
    desk(-9.0, -19.0, oak, 2.5);
    computer(-9.0, -19.0);
    chair(-9.0, -18.12, chairFabric);
    for (const x of [-11.8, -7.0]) addBox(group, 'examination-file-cabinet', x, 1.05, -17.25, 1.0, 2.1, 1.25, concrete);

    roomFloor(-1, -21.7, 3.3, carpet);
    addBox(group, 'student-affairs-desk', -9.0, 0.68, -22.25, 3.0, 1.25, 1.0, wood);
    addBox(group, 'student-affairs-table', -11.4, 0.72, -21.15, 1.8, 0.12, 1.1, oak);
    for (const x of [-11.7, -9.5, -7.0]) chair(x, -22.8, chairFabric);

    roomFloor(-1, -24.9, 3.15, rug);
    desk(-9.0, -25.45, wood, 3.0);
    computer(-9.0, -25.45);
    chair(-9.0, -24.55, chairFabric);
    chair(-11.0, -23.95, chairFabric);
    chair(-7.0, -23.95, chairFabric);
    addBox(group, 'advising-file-cabinet', -12.0, 1.0, -24.8, 0.65, 2.0, 1.4, concrete);

    // Dean's office and a connected staff suite in the rear west wing.
    roomFloor(-1, -27.1, 1.9, carpet);
    desk(-6.5, -29.3, wood, 2.8);
    chair(-4.8, -29.3, chairFabric);
    roomFloor(-1, -28.95, 2.1, rug);
    for (const x of [-10.0, -11.8]) {
      desk(x, -29.55, oak, 1.5);
      chair(x, -28.95, chairFabric);
    }

    // East wing: lab, library, lecture room and student common area.
    roomFloor(1, -12.65, 4.7, carpet);
    for (const x of [5.7, 8.5, 11.1]) {
      desk(x, -11.8, oak, 1.7);
      computer(x, -11.8);
      chair(x, -11.0, chairFabric);
      desk(x, -12.4, oak, 1.7);
      computer(x, -12.4);
      chair(x, -13.15, chairFabric);
    }
    addBox(group, 'lab-display', 8.5, 2.2, -14.78, 4.8, 2.35, 0.18, darkStone);
    addBox(group, 'lab-display-screen', 8.5, 2.2, -14.66, 4.45, 1.98, 0.035, materials.navy, { solid: false });
    addLabel(group, 'STUDENT WORKSTATIONS', 8.5, 3.08, -14.61, 4.2, 0.36, '#112747', 36);

    roomFloor(1, -17.55, 4.9, rug);
    for (const z of [-15.65, -19.45]) {
      addBox(group, 'library-bookshelf', 12.0, 1.35, z, 0.55, 2.7, 3.1, wood);
      for (let shelf = 0; shelf < 3; shelf++) {
        addBox(group, 'library-shelf', 11.65, 0.7 + shelf * 0.72, z, 0.18, 0.1, 3.0, oak);
        for (let book = 0; book < 5; book++) {
          addBox(group, 'library-book', 11.47, 0.92 + shelf * 0.72, z - 1.15 + book * 0.5, 0.14, 0.42, 0.3,
            materials.material(['#6b4236', '#344b66', '#8a744d', '#47624f', '#714d70'][book], 0.8));
        }
      }
    }
    for (const x of [6.8, 9.2]) {
      desk(x, -17.55, oak, 1.7);
      chair(x, -16.8, chairFabric);
      chair(x, -18.3, chairFabric);
    }
    addBox(group, 'library-return-desk', 6.0, 0.68, -19.35, 2.5, 1.22, 0.8, wood);

    roomFloor(1, -22.55, 5.0, carpet);
    for (let row = 0; row < 3; row++) {
      const z = -21.15 - row * 1.4;
      addBox(group, 'lecture-table', 9.0, 0.95 + row * 0.12, z, 5.0, 0.16, 0.72, oak);
      for (const x of [7.0, 9.0, 11.0]) chair(x, z + 0.62, chairFabric);
    }
    addBox(group, 'lecture-screen-frame', 8.5, 2.65, -24.82, 5.2, 2.2, 0.16, darkStone);
    addBox(group, 'lecture-screen', 8.5, 2.65, -24.7, 4.85, 1.88, 0.035, glass, { solid: false });
    addLabel(group, 'LECTURE ROOM', 8.5, 3.0, -24.65, 3.7, 0.42, '#15304e');

    roomFloor(1, -27.55, 4.9, rug);
    for (const x of [6.4, 8.5, 10.6]) {
      addBox(group, 'common-area-sofa-seat', x, 0.48, -27.75, 1.8, 0.18, 0.78, chairFabric);
      addBox(group, 'common-area-sofa-back', x, 0.9, -28.05, 1.8, 0.75, 0.16, chairFabric);
    }
    addBox(group, 'common-area-coffee-table', 8.5, 0.6, -26.45, 3.5, 0.12, 0.9, oak);
  }

  _bindControls() {
    const canvas = this.scene.canvas;
    const rig = this.scene.querySelector('#ar-rig');
    const camera = this.scene.querySelector('#ar-camera');
    if (!canvas || !rig || !camera) return;
    this.canvas = canvas;
    this.rig = rig.object3D;
    this.camera = camera.getObject3D('camera') || camera.object3D;
    this.graphDrag = null;
    this._pointerDown = (event) => {
      if (event.button !== 0 || event.target.closest('button, input, label')) return;
      this.graphDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      canvas.setPointerCapture?.(event.pointerId);
    };
    this._pointerMove = (event) => {
      if (!this.graphDrag || event.pointerId !== this.graphDrag.pointerId) return;
      const dx = event.clientX - this.graphDrag.x;
      const dy = event.clientY - this.graphDrag.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.graphDrag.moved = true;
      if (this.graphDrag.moved && this.graphRoot) {
        this.graphRoot.rotation.y += dx * 0.006;
        this.graphRoot.rotation.x = Math.max(-0.45, Math.min(0.45, this.graphRoot.rotation.x + dy * 0.004));
      }
      this.graphDrag.x = event.clientX;
      this.graphDrag.y = event.clientY;
    };
    this._pointerUp = (event) => {
      if (!this.graphDrag || event.pointerId !== this.graphDrag.pointerId) return;
      this.suppressGraphClick = this.graphDrag.moved;
      this.graphDrag = null;
      if (this.suppressGraphClick) setTimeout(() => { this.suppressGraphClick = false; }, 0);
    };
    this._wheel = (event) => {
      event.preventDefault();
      this.rig.position.z = Math.max(12, Math.min(36, this.rig.position.z + Math.sign(event.deltaY) * 1.2));
    };
    this._canvasClick = (event) => {
      if (this.suppressGraphClick) return;
      this._interactAtPointer(event);
    };
    canvas.addEventListener('pointerdown', this._pointerDown);
    canvas.addEventListener('pointermove', this._pointerMove);
    canvas.addEventListener('pointerup', this._pointerUp);
    canvas.addEventListener('pointercancel', this._pointerUp);
    canvas.addEventListener('wheel', this._wheel, { passive: false });
    canvas.addEventListener('click', this._canvasClick);
  }

  _setWalking(active) {
    this.isWalking = active;
    document.querySelector('.walk-prompt')?.classList.toggle('active', active);
    document.querySelector('.walk-reticle')?.classList.toggle('active', active);
    document.querySelector('#walk-toggle')?.classList.toggle('active', active);
  }

  enterWalkMode() {
    if (!this.canvas?.requestPointerLock) return false;
    if (this.tourActive) {
      this.stopTour();
      document.dispatchEvent(new CustomEvent('uniguide:tour-stop'));
    }
    this.canvas.requestPointerLock();
    return true;
  }

  exitWalkMode() {
    if (document.pointerLockElement) document.exitPointerLock();
    this._setWalking(false);
  }

  walkTick(deltaMs = 16) {
    if (!this.pointerLocked || !this.rig || this.tourActive) return;
    this._updateInteractionPrompt();
    const dt = Math.min(deltaMs / 1000, 0.05);
    const forward = Number(this.keys.has('w') || this.keys.has('arrowup')) - Number(this.keys.has('s') || this.keys.has('arrowdown'));
    const sideways = Number(this.keys.has('d') || this.keys.has('arrowright')) - Number(this.keys.has('a') || this.keys.has('arrowleft'));
    if (!forward && !sideways) return;
    const length = Math.hypot(forward, sideways) || 1;
    const speed = this.walkSpeed * dt / length;
    const yaw = this.rig.rotation.y;
    const dx = (-Math.sin(yaw) * forward + Math.cos(yaw) * sideways) * speed;
    const dz = (-Math.cos(yaw) * forward - Math.sin(yaw) * sideways) * speed;
    this._moveWithCollision(dx, dz);
  }

  _moveWithCollision(dx, dz) {
    const p = this.rig.position;
    if (this.canOccupy(p.x + dx, p.z)) p.x += dx;
    if (this.canOccupy(p.x, p.z + dz)) p.z += dz;
  }

  canOccupy(x, z) {
    const radius = 0.32;
    if (x < -34 || x > 34 || z < -31.5 || z > 28) return false;
    for (const item of this.colliders) {
      if (!item.enabled) continue;
      const box = item.dynamic ? new AFRAME.THREE.Box3().setFromObject(item.mesh) : item.bounds;
      if (box && x + radius > box.min.x && x - radius < box.max.x && z + radius > box.min.z && z - radius < box.max.z &&
          box.max.y > 0.05 && box.min.y < 1.85) return false;
    }
    return true;
  }

  _interactAtPointer(event) {
    const rect = this.canvas.getBoundingClientRect();
    this._raycast((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  }

  interactAtCenter() { this._raycast(0, 0); }

  selectCourse(code, decisionStatus = '', nodeStatuses = {}) {
    const courseCode = String(code || '').toUpperCase().match(/[A-Z]{3}\s*-?\s*\d{3}/)?.[0].replace(/-/g, ' ').replace(/\s+/g, ' ');
    const selected = this.courseNodes.get(courseCode);
    if (!selected) return false;
    this.selectedCourse = courseCode;
    const prerequisites = new Set();
    const collect = (currentCode) => {
      const current = this.courseNodes.get(currentCode)?.course;
      for (const prerequisite of current?.prereqs || []) {
        if (prerequisites.has(prerequisite)) continue;
        prerequisites.add(prerequisite);
        collect(prerequisite);
      }
    };
    collect(courseCode);
    this._styleCourseTree(courseCode, prerequisites, decisionStatus, nodeStatuses);
    return true;
  }

  _styleCourseTree(targetCode, prerequisites, decisionStatus = '', nodeStatuses = {}) {
    const targetColor = decisionStatus === 'eligible' ? '#38c98b'
      : decisionStatus === 'ineligible' ? '#f05b66'
        : '#9675ff';
    const parseColor = (status) => {
      if (status === 'completed') return '#38c98b';
      if (status === 'missing') return '#f2a94a';
      return '';
    };
    for (const [code, item] of this.courseNodes) {
      const status = nodeStatuses[code];
      const color = code === targetCode ? targetColor
        : parseColor(status) || (prerequisites.has(code) ? '#32c8c0' : '#58677d');
      item.sphere.material.color.set(color);
      item.sphere.material.emissive.set(color);
      item.sphere.material.emissiveIntensity = code === targetCode || prerequisites.has(code) ? 0.3 : 0.04;
      item.halo.material.color.set(color);
      item.halo.material.emissive.set(color);
      item.halo.material.emissiveIntensity = code === targetCode || prerequisites.has(code) ? 0.18 : 0.02;
      item.node.scale.setScalar(code === targetCode ? 1.14 : 1);
    }
    for (const edge of this.courseEdges) {
      const active = prerequisites.has(edge.prerequisiteCode) && (prerequisites.has(edge.courseCode) || edge.courseCode === targetCode);
      edge.mesh.material.color.set(active ? '#d9c8ff' : '#66748a');
      edge.mesh.material.opacity = active ? 0.95 : 0.16;
      edge.mesh.material.emissive?.set(active ? '#59488a' : '#101a2b');
    }
  }

  _raycast(x, y) {
    if (!this.camera) return;
    const T = AFRAME.THREE;
    const raycaster = new T.Raycaster();
    raycaster.setFromCamera(new T.Vector2(x, y), this.camera);
    const targets = this.interactables;
    const hit = raycaster.intersectObjects(targets, true)[0];
    if (!hit) return;
    let node = hit.object;
    while (node && !node.userData.door && !node.userData.interaction && !node.userData.courseCode) node = node.parent;
    if (node?.userData.door) this._toggleDoor(node);
    else if (node?.userData.interaction === 'kiosk') this.openKiosk();
    else if (node?.userData.courseCode) this.onSelect(node.userData.courseCode);
  }

  _toggleDoor(door, forceOpen = null) {
    const data = door.userData.door;
    if (!data) return;
    data.open = forceOpen === null ? !data.open : forceOpen;
    data.target = data.open ? data.baseRotation + 1.2 : data.baseRotation;
    const collider = this.colliders.find((item) => item.mesh === door);
    if (collider) collider.enabled = !data.open;
    door.userData.openTarget = data.target;
    const animate = () => {
      const diff = door.userData.openTarget - data.hinge.rotation.y;
      if (Math.abs(diff) < 0.025) {
        data.hinge.rotation.y = door.userData.openTarget;
        return;
      }
      data.hinge.rotation.y += diff * 0.22;
      requestAnimationFrame(animate);
    };
    animate();
    const status = document.querySelector('[data-scene-status]');
    if (status) status.textContent = `${data.name}: ${data.open ? 'open' : 'closed'}`;
  }

  openKiosk() {
    const kioskPosition = this.world?.object3D?.getObjectByName('uniguide-kiosk')?.position;
    if (!this.rig || !kioskPosition || Math.hypot(this.rig.position.x - kioskPosition.x, this.rig.position.z - kioskPosition.z) > 2.8) {
      const status = document.querySelector('[data-scene-status]');
      if (status) status.textContent = 'Walk up to the UniGuide kiosk to use it';
      return false;
    }
    const panel = document.querySelector('#kiosk-query');
    panel?.classList.add('kiosk-active');
    this.exitWalkMode();
    document.querySelector('#kiosk-input')?.focus();
    const status = document.querySelector('[data-scene-status]');
    if (status) status.textContent = 'UNIGUIDE KIOSK READY — type your question';
    return true;
  }

  _updateInteractionPrompt() {
    const kioskPosition = this.world?.object3D?.getObjectByName('uniguide-kiosk')?.position;
    const nearKiosk = kioskPosition && Math.hypot(this.rig.position.x - kioskPosition.x, this.rig.position.z - kioskPosition.z) <= 2.8;
    const prompt = document.querySelector('.walk-prompt');
    if (prompt && this.pointerLocked) prompt.textContent = nearKiosk
      ? 'WASD move  ·  Mouse look  ·  E use UniGuide kiosk  ·  Esc exit'
      : 'WASD move  ·  Mouse look  ·  Aim at a door and press E  ·  Esc exit';
  }

  _moveRig(dx, dy, dz) {
    if (!this.rig) return false;
    this._moveWithCollision(dx, dz);
    this.rig.position.y = Math.max(0, Math.min(0.4, this.rig.position.y + dy));
    return true;
  }

  forward() { return this._moveRig(0, 0, -1.1); }
  back() { return this._moveRig(0, 0, 1.1); }
  left() { return this._moveRig(-1.1, 0, 0); }
  right() { return this._moveRig(1.1, 0, 0); }

  reset() {
    if (!this.rig || !this.initialRigPosition) return false;
    this.rig.position.set(this.initialRigPosition.x, this.initialRigPosition.y, this.initialRigPosition.z);
    this.graphRoot?.rotation.set(0, 0, 0);
    this.graphRoot?.position.set(0, 0, 0);
    this.selectedCourse = null;
    this._styleCourseTree('', new Set());
    const status = document.querySelector('[data-scene-status]');
    if (status) status.hidden = true;
    return true;
  }

  onShow() {
    if (typeof this.scene?.resize === 'function') requestAnimationFrame(() => this.scene.resize());
    if (!this.initialized && this.initOptions) this.init(this.initOptions);
    return Boolean(this.scene);
  }

  tour(active) {
    if (!active) return this.stopTour();
    if (!this.initialized || !this.rig) return false;
    const start = this.initialRigPosition;
    if (start && Math.hypot(this.rig.position.x - start.x, this.rig.position.z - start.z) > 2.5) {
      const status = document.querySelector('[data-scene-status]');
      if (status) {
        status.hidden = false;
        status.textContent = 'Return to the main entrance with Reset before starting the guided tour.';
      }
      return false;
    }
    this.stopTour();
    this.tourActive = true;
    this.tourPaused = false;
    this.tourStopPositions = [];
    if (this.camera) this.camera.rotation.x = 0;
    this.mouseLook.pitch = 0;
    for (const door of this.doors) {
      if (!door.userData.door.open) this._toggleDoor(door, true);
    }
    this._arriveAtTourStop(0);
    return true;
  }

  _arriveAtTourStop(index) {
    const stop = CAMPUS_TOUR_STOPS[index];
    if (!stop || !this.tourActive) return;
    this.tourStopIndex = index;
    this.tourDestinationIndex = -1;
    this.tourStopPositions[index] = { x: this.rig.position.x, z: this.rig.position.z };
    this.tourSpeechFinished = false;
    this.tourSpeechPending = true;
    const status = document.querySelector('[data-scene-status]');
    if (status) {
      status.hidden = false;
      status.dataset.status = 'information';
      status.textContent = `GUIDED TOUR ${index + 1}/${CAMPUS_TOUR_STOPS.length}: ${stop.name}`;
    }
    const title = document.querySelector('#tour-location');
    const subtitle = document.querySelector('#tour-subtitle');
    const panel = document.querySelector('#tour-caption');
    if (title) title.textContent = stop.name;
    if (subtitle) subtitle.textContent = stop.narration;
    panel?.classList.add('is-active');
    document.querySelector('.reasoning-panel')?.classList.add('tour-hidden');
    const info = document.querySelector('#explorer-info');
    if (info) {
      const description = stop.narration.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      info.innerHTML = `<h3>${stop.name}</h3><p>${description}</p><span class="demo-tag">Illustrative campus tour · not official university policy</span>`;
    }
    document.dispatchEvent(new CustomEvent('uniguide:tour-location', { detail: { index, total: CAMPUS_TOUR_STOPS.length, name: stop.name } }));
    this._speakTourStop(stop);
    this._scheduleTourDwell(TOUR_STOP_DWELL_MS);
  }

  _speakTourStop(stop) {
    const speech = window.speechSynthesis;
    if (!speech || typeof window.SpeechSynthesisUtterance !== 'function') {
      this.tourSpeechPending = false;
      this.tourSpeechFinished = true;
      this._tryAdvanceTour();
      return;
    }
    speech.cancel();
    const utterance = new window.SpeechSynthesisUtterance(stop.narration);
    utterance.rate = this.tourSpeechRate;
    const voices = speech.getVoices();
    utterance.voice = voices.find((voice) => /^en-KE$/i.test(voice.lang))
      || voices.find((voice) => /^en-GB/i.test(voice.lang))
      || voices.find((voice) => /^en-US/i.test(voice.lang))
      || voices.find((voice) => /^en/i.test(voice.lang))
      || null;
    utterance.onend = () => {
      if (this.tourUtterance !== utterance) return;
      this.tourSpeechPending = false;
      this.tourSpeechFinished = true;
      this._tryAdvanceTour();
    };
    utterance.onerror = (event) => {
      if (this.tourUtterance !== utterance) return;
      this.tourSpeechPending = false;
      this.tourSpeechFinished = true;
      console.warn('Tour speech synthesis failed; subtitles remain available.', event.error);
      this._tryAdvanceTour();
    };
    this.tourUtterance = utterance;
    speech.speak(utterance);
    if (this.tourPaused) speech.pause();
  }

  _scheduleTourDwell(delay) {
    clearTimeout(this.tourWaitTimer);
    this.tourWaitRemaining = delay;
    this.tourWaitStartedAt = performance.now();
    if (this.tourPaused) return;
    this.tourWaitTimer = setTimeout(() => {
      this.tourWaitTimer = null;
      this.tourWaitRemaining = 0;
      this._tryAdvanceTour();
    }, delay);
  }

  _tryAdvanceTour() {
    if (!this.tourActive || this.tourPaused || this.tourSpeechPending || this.tourWaitTimer) return;
    if (this.tourDestinationIndex >= 0) return;
    if (this.tourStopIndex + 1 >= CAMPUS_TOUR_STOPS.length) {
      this.stopTour('GUIDED TOUR COMPLETE — use Walk Campus to explore freely.');
      document.dispatchEvent(new CustomEvent('uniguide:tour-stop'));
      return;
    }
    this._moveTourTo(this.tourStopIndex + 1, CAMPUS_TOUR_STOPS[this.tourStopIndex + 1].path);
  }

  _moveTourTo(destinationIndex, path) {
    this.tourDestinationIndex = destinationIndex;
    this.tourPath = path.map(({ x, z }) => ({ x, z }));
    this.tourWaypoint = 0;
    this.tourPreviousFrameTime = 0;
    if (!this.tourPath.length) {
      this._arriveAtTourStop(destinationIndex);
      return;
    }
    this._runTourFrame();
  }

  _runTourFrame(time = 0) {
    if (!this.tourActive || this.tourPaused || this.tourDestinationIndex < 0) return;
    const target = this.tourPath[this.tourWaypoint];
    if (!target) {
      this._arriveAtTourStop(this.tourDestinationIndex);
      return;
    }
    const dt = Math.min(Math.max((time - (this.tourPreviousFrameTime || time)) / 1000, 0), 0.05);
    this.tourPreviousFrameTime = time;
    const dx = target.x - this.rig.position.x;
    const dz = target.z - this.rig.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= 0.12) {
      this.tourWaypoint++;
      if (this.tourWaypoint >= this.tourPath.length) {
        this._arriveAtTourStop(this.tourDestinationIndex);
        return;
      }
    } else if (dt > 0) {
      const step = Math.min(distance, this.tourSpeed * dt);
      this._moveWithCollision(dx / distance * step, dz / distance * step);
      const yaw = Math.atan2(-dx, -dz);
      const yawDiff = Math.atan2(Math.sin(yaw - this.rig.rotation.y), Math.cos(yaw - this.rig.rotation.y));
      this.rig.rotation.y += yawDiff * Math.min(1, dt * 5);
      this.mouseLook.yaw = this.rig.rotation.y;
    }
    this.tourFrame = requestAnimationFrame((nextTime) => this._runTourFrame(nextTime));
  }

  pauseTour() {
    if (!this.tourActive || this.tourPaused) return false;
    this.tourPaused = true;
    if (this.tourFrame) cancelAnimationFrame(this.tourFrame);
    this.tourFrame = null;
    if (this.tourWaitTimer) {
      clearTimeout(this.tourWaitTimer);
      this.tourWaitRemaining = Math.max(0, this.tourWaitRemaining - (performance.now() - this.tourWaitStartedAt));
      this.tourWaitTimer = null;
    }
    window.speechSynthesis?.pause?.();
    return true;
  }

  resumeTour() {
    if (!this.tourActive || !this.tourPaused) return false;
    this.tourPaused = false;
    window.speechSynthesis?.resume?.();
    if (this.tourWaitRemaining) this._scheduleTourDwell(this.tourWaitRemaining);
    if (this.tourDestinationIndex >= 0) this._runTourFrame();
    else this._tryAdvanceTour();
    return true;
  }

  nextTourStop() {
    if (!this.tourActive) return false;
    const targetIndex = Math.min(CAMPUS_TOUR_STOPS.length - 1, (this.tourDestinationIndex >= 0 ? this.tourDestinationIndex : this.tourStopIndex) + 1);
    if (targetIndex === this.tourStopIndex) return false;
    const route = this.tourDestinationIndex >= 0
      ? [...this.tourPath.slice(this.tourWaypoint), ...CAMPUS_TOUR_STOPS[targetIndex].path]
      : CAMPUS_TOUR_STOPS[targetIndex].path;
    this._cancelTourNarration();
    this.tourPaused = false;
    this._moveTourTo(targetIndex, route);
    return true;
  }

  previousTourStop() {
    if (!this.tourActive || this.tourStopIndex <= 0) return false;
    const moving = this.tourDestinationIndex >= 0;
    const currentIndex = moving ? this.tourStopIndex : this.tourStopIndex;
    const destinationIndex = moving ? currentIndex : currentIndex - 1;
    const path = moving
      ? this.tourPath.slice(0, this.tourWaypoint).reverse()
      : CAMPUS_TOUR_STOPS[currentIndex].path.slice().reverse();
    const destination = this.tourStopPositions[destinationIndex];
    if (destination) path.push(destination);
    this._cancelTourNarration();
    this.tourPaused = false;
    this._moveTourTo(destinationIndex, path);
    return true;
  }

  replayTourNarration() {
    if (!this.tourActive || this.tourStopIndex < 0) return false;
    this._cancelTourNarration();
    this.tourSpeechPending = true;
    this.tourSpeechFinished = false;
    this._speakTourStop(CAMPUS_TOUR_STOPS[this.tourStopIndex]);
    if (this.tourDestinationIndex < 0) this._scheduleTourDwell(TOUR_STOP_DWELL_MS);
    return true;
  }

  setTourSpeechRate(rate) {
    const value = Number(rate);
    if (!Number.isFinite(value)) return false;
    this.tourSpeechRate = Math.max(0.7, Math.min(1.25, value));
    if (this.tourActive && this.tourStopIndex >= 0 && this.tourSpeechPending) this.replayTourNarration();
    return true;
  }

  _cancelTourNarration() {
    clearTimeout(this.tourWaitTimer);
    this.tourWaitTimer = null;
    this.tourWaitRemaining = 0;
    window.speechSynthesis?.cancel?.();
    this.tourUtterance = null;
    this.tourSpeechPending = false;
    this.tourSpeechFinished = true;
  }

  stopTour(statusMessage = 'Guided tour stopped — explore freely.') {
    const wasActive = this.tourActive;
    this.tourActive = false;
    this.tourPaused = false;
    this.tourStopIndex = -1;
    this.tourDestinationIndex = -1;
    this.tourPath = [];
    this._cancelTourNarration();
    if (this.tourFrame) cancelAnimationFrame(this.tourFrame);
    this.tourFrame = null;
    document.querySelector('#tour-caption')?.classList.remove('is-active');
    document.querySelector('.reasoning-panel')?.classList.remove('tour-hidden');
    const status = document.querySelector('[data-scene-status]');
    if (wasActive && status) status.textContent = statusMessage;
    return true;
  }

  react(result) {
    if (!result) return false;
    this.updateHud(this.hud, result);
    const targetCourse = result.visualizationData?.targetCourse
      || result.entities?.course_code
      || result.entities?.courseCode;
    if (targetCourse && this.courseNodes.has(targetCourse)) {
      this.selectCourse(targetCourse, result.decisionStatus, result.visualizationData?.nodeStatuses || {});
    }
    const status = document.querySelector('[data-scene-status]');
    if (status) {
      status.hidden = false;
      status.dataset.status = result.decisionStatus || 'uncertain';
      status.textContent = `${String(result.decisionStatus || 'uncertain').toUpperCase()} • ${result.intent || 'unknown'}`;
    }
    const screen = this.world?.object3D?.getObjectByName('kiosk-screen');
    if (screen?.material) {
      screen.material.color.set(STATUS_COLORS[result.decisionStatus] || '#0e2136');
      screen.material.needsUpdate = true;
    }
    return true;
  }

  formatHudText(result) {
    if (!result) return '';
    const data = result.visualizationData || {};
    const courseCode = data.targetCourse
      || result.entities?.course_code
      || result.entities?.courseCode
      || '';
    const prerequisites = Array.isArray(result.prerequisites) ? result.prerequisites : [];
    const completed = prerequisites.filter((course) => course.completed).map((course) => course.code);
    const missing = prerequisites.filter((course) => course.completed === false).map((course) => course.code);
    const lines = [
      `${courseCode ? `COURSE: ${courseCode}` : 'ACADEMIC ADVISOR'}`,
      `STATUS: ${(result.decisionStatus || 'uncertain').toUpperCase()}`,
    ];
    if (prerequisites.length) lines.push(`PREREQUISITES: ${prerequisites.map((course) => course.code).join(', ')}`);
    if (completed.length) lines.push(`COMPLETED: ${completed.join(', ')}`);
    if (missing.length) lines.push(`MISSING: ${missing.join(', ')}`);
    if (result.answer) lines.push(`DECISION: ${result.answer.slice(0, 72)}`);
    return lines.join('\n');
  }

  updateHud(selector, result) {
    const pre = document.querySelector('#reasoning-result');
    if (pre) pre.textContent = this.formatHudText(result);
    document.querySelector('.reasoning-panel')?.classList.add('is-visible');
    const status = this.scene?.parentElement?.querySelector('[data-scene-status]');
    if (status) status.dataset.status = result?.decisionStatus || 'uncertain';
    return Boolean(pre);
  }

  askAndHighlight(advisor, question, profile = {}) {
    const result = advisor.answerStudentQuestion(question, profile);
    this.react(result);
    return result;
  }

  clearHighlights() {}

  dispose() {
    this.stopTour();
    this.canvas?.removeEventListener('pointerdown', this._pointerDown);
    this.canvas?.removeEventListener('pointermove', this._pointerMove);
    this.canvas?.removeEventListener('pointerup', this._pointerUp);
    this.canvas?.removeEventListener('pointercancel', this._pointerUp);
    this.canvas?.removeEventListener('wheel', this._wheel);
    this.canvas?.removeEventListener('click', this._canvasClick);
    this.world?.object3D?.clear();
    this.world = null;
    this.initialized = false;
  }
}
