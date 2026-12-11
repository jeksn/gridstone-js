import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { WorldId } from '../logic/worlds';

/**
 * Per-world light rig. The block is the same object everywhere; the room it sits
 * in is what changes, so a café reads warm and a night scene reads cool without
 * touching the cube colours or the clue contrast.
 */
const LIGHTING: Record<
  WorldId,
  {
    sky: string;
    ground: string;
    hemi: number;
    key: string;
    keyIntensity: number;
    fill: string;
    fillIntensity: number;
    shadow: string;
    shadowOpacity: number;
    exposure: number;
  }
> = {
  workshop: {
    sky: '#fff3e2',
    ground: '#b08a68',
    hemi: 0.95,
    key: '#fff6e8',
    keyIntensity: 2.75,
    fill: '#ffd7b0',
    fillIntensity: 0.5,
    shadow: '#3b2a1c',
    shadowOpacity: 0.24,
    exposure: 1.0,
  },
  cafe: {
    sky: '#fff0d8',
    ground: '#c9a377',
    hemi: 0.9,
    key: '#ffe9c4',
    keyIntensity: 2.6,
    fill: '#ffc98f',
    fillIntensity: 0.55,
    shadow: '#5c3a1e',
    shadowOpacity: 0.26,
    exposure: 1.02,
  },
  forest: {
    sky: '#e8f7e4',
    ground: '#7da887',
    hemi: 1.0,
    key: '#fff8de',
    keyIntensity: 2.5,
    fill: '#b9e6c4',
    fillIntensity: 0.6,
    shadow: '#1f4a33',
    shadowOpacity: 0.26,
    exposure: 1.0,
  },
  night: {
    sky: '#9fb6e8',
    ground: '#2a3554',
    hemi: 0.85,
    key: '#dfe9ff',
    keyIntensity: 2.1,
    fill: '#7d9bd8',
    fillIntensity: 0.5,
    shadow: '#050a16',
    shadowOpacity: 0.4,
    exposure: 0.95,
  },
};

/**
 * Everything three.js needs that is not the cubes themselves: renderer, scene,
 * lights, shadow-catching floor and the orbit camera.
 *
 * The stage is deliberately bright and nearly empty. Picross 3D puts one pale
 * block on a light table and lets the block carry the picture; anything else in
 * the frame competes with the clue numbers, which are small by necessity. The
 * page background is CSS, not a scene colour, so the canvas stays transparent and
 * the shadow falls on a soft gradient instead of a lit floor.
 *
 * The game rules know nothing about this class, and this class knows nothing
 * about the rules — it only knows about block dimensions, so it can frame the
 * camera and place the floor.
 */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;

  private readonly floor: THREE.Mesh;
  private readonly environment: THREE.Texture;
  private readonly resizeObserver: ResizeObserver;
  private readonly keyLight: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private fillLight!: THREE.DirectionalLight;
  /** Bounding radius of the current block, for camera fitting. */
  private blockRadius = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearAlpha(0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    // A neutral room gives the flat cubes a soft gradient across each face, which
    // is what keeps a single flat colour from looking like a paper cut-out.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.06).texture;
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.45;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    this.camera.position.set(6, 6, 8);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.rotateSpeed = 0.8;
    this.controls.zoomSpeed = 0.9;
    this.controls.enablePan = false;
    // The bottom faces carry numbers too, so the camera may dip below the block;
    // it just may not climb over the top into a plan view where the grid reads
    // as 2D and picking loses its depth cue.
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.88;
    // Left on the block turns the block (a bare drag is a camera grab); left
    // with Shift sweeps the tool. Right always orbits, and a right click without
    // movement still asks for the other tool. Two fingers both pinch and turn.
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };

    this.keyLight = this.addLights();
    // A shadow catcher, not a surface: on a pale page the block's shadow is the
    // only thing that says "this object sits above the table".
    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(30, 64),
      new THREE.ShadowMaterial({ color: '#2b4a6b', opacity: 0.2 }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.floor.name = 'floor';
    this.scene.add(this.floor);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  private addLights(): THREE.DirectionalLight {
    // Sky above, bounce below. Kept modest on purpose: the three visible faces of
    // a cube must differ in brightness, or the block flattens into a single blue
    // silhouette and the grid stops counting as depth.
    this.hemiLight = new THREE.HemisphereLight('#eef6ff', '#a8bfd6', 1.0);
    this.scene.add(this.hemiLight);

    const key = new THREE.DirectionalLight('#fffdf8', 2.9);
    // High and to the side of the camera, so the cast shadow lands beside the
    // block instead of hiding behind it.
    key.position.set(7, 13, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0007;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    const cam = key.shadow.camera;
    cam.near = 1;
    cam.far = 44;
    this.scene.add(key);

    // A cool wash from the far side separates the two shaded faces of the block
    // without touching the lit one.
    this.fillLight = new THREE.DirectionalLight('#cfe1ff', 0.55);
    this.fillLight.position.set(-8, 3, -6);
    this.scene.add(this.fillLight);

    return key;
  }

  /**
   * Dress the light rig for a world. Only colours and intensities change: the
   * cube geometry, camera and clue contrast stay put, so a new setting never
   * makes the puzzle harder to read.
   */
  setWorld(world: WorldId): void {
    const light = LIGHTING[world];
    this.hemiLight.color.set(light.sky);
    this.hemiLight.groundColor.set(light.ground);
    this.hemiLight.intensity = light.hemi;
    this.keyLight.color.set(light.key);
    this.keyLight.intensity = light.keyIntensity;
    this.fillLight.color.set(light.fill);
    this.fillLight.intensity = light.fillIntensity;
    this.renderer.toneMappingExposure = light.exposure;
    const floor = this.floor.material as THREE.ShadowMaterial;
    floor.color.set(light.shadow);
    floor.opacity = light.shadowOpacity;
  }

  /**
   * How far back the camera must sit for the block to fit the viewport.
   *
   * The narrow axis wins: a portrait phone is limited by its width, a desktop
   * by its height. Portrait screens also carry the HUD bar across the bottom,
   * so part of the height is reserved.
   */
  private fitDistance(): number {
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = this.camera.aspect || 1;
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    // Portrait puts the status panel across the bottom, so the block may only use
    // the upper part of the height; landscape loses a little to the footer.
    const usableV = aspect < 0.85 ? vFov * 0.68 : vFov * 0.92;
    const halfAngle = Math.min(usableV, hFov) / 2;
    return (this.blockRadius / Math.sin(halfAngle)) * 1.04;
  }

  /** Frame a block of the given dimensions and sit the floor under it. */
  fitBlock(w: number, h: number, d: number): void {
    // The block is centred on the origin. Drop the floor far enough below it
    // that the shadow spreads out and reads instead of hiding underneath.
    this.floor.position.y = -(h - 1) / 2 - 0.9;
    this.blockRadius = 0.5 * Math.hypot(w, h, d) + 0.5;

    const distance = this.fitDistance();
    const dir = new THREE.Vector3(0.8, 0.62, 1).normalize();
    this.camera.position.copy(dir.multiplyScalar(distance));
    this.camera.near = Math.max(0.1, distance * 0.02);
    this.camera.far = distance * 12;
    this.camera.updateProjectionMatrix();

    this.controls.target.set(0, 0, 0);
    this.controls.minDistance = distance * 0.45;
    this.controls.maxDistance = distance * 2.2;
    this.controls.update();

    // Keep the shadow frustum snug around the block for crisp edges.
    const span = Math.max(w, h, d) * 1.15 + 2;
    const shadowCam = this.keyLight.shadow.camera;
    shadowCam.left = -span;
    shadowCam.right = span;
    shadowCam.top = span;
    shadowCam.bottom = -span;
    shadowCam.updateProjectionMatrix();
  }

  resize(): void {
    const canvas = this.renderer.domElement;
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    // Refit on resize without stealing the player's orbit angle: only push the
    // camera back if the new viewport would crop the block.
    const needed = this.fitDistance();
    const offset = this.camera.position.clone().sub(this.controls.target);
    if (offset.length() < needed) {
      offset.setLength(needed);
      this.camera.position.copy(this.controls.target).add(offset);
      this.controls.update();
    }
    this.controls.minDistance = needed * 0.45;
    this.controls.maxDistance = needed * 2.2;
  }

  render(): void {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Whether a drag may turn the block. Carving claims the drag for the length of
   * one gesture, so the camera must stand down and let go again on release.
   */
  setDragOrbits(orbits: boolean): void {
    this.controls.enableRotate = orbits;
  }

  /** Turn the camera one step around the block, for keyboard players. */
  orbitBy(yawRadians: number, pitchRadians: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta += yawRadians;
    spherical.phi = THREE.MathUtils.clamp(
      spherical.phi + pitchRadians,
      this.controls.minPolarAngle,
      this.controls.maxPolarAngle,
    );
    this.camera.position.copy(this.controls.target).add(
      new THREE.Vector3().setFromSpherical(spherical),
    );
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.environment.dispose();
    this.floor.geometry.dispose();
    (this.floor.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
