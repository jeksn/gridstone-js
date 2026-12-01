import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/**
 * Everything three.js needs that is not the cubes themselves: renderer, scene,
 * lights, shadow-catching floor and the orbit camera.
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
  /** Bounding radius of the current block, for camera fitting. */
  private blockRadius = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene.background = new THREE.Color('#101319');
    this.scene.fog = new THREE.Fog('#101319', 18, 40);

    // A neutral room gives the stone something to reflect, so the cubes read as
    // solid material without shipping an HDRI file.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.22;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    this.camera.position.set(6, 6, 8);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 0.9;
    this.controls.enablePan = false;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.88;
    // Right-drag is reserved for the alternate tool, so it must not pan.
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: null,
    };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

    this.keyLight = this.addLights();

    // A dim, lit stage floor. It has to be a real surface, not a
    // ShadowMaterial: a black shadow over a near-black backdrop is invisible.
    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(34, 64),
      new THREE.MeshStandardMaterial({
        color: '#242b36',
        roughness: 0.95,
        metalness: 0,
      }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  private addLights(): THREE.DirectionalLight {
    const hemi = new THREE.HemisphereLight('#cdd9ff', '#20242c', 0.3);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight('#fff6e8', 2.6);
    // From the side of the camera so the cast shadow lands beside the block
    // instead of hiding behind it.
    key.position.set(8, 12, 2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    const cam = key.shadow.camera;
    cam.near = 1;
    cam.far = 40;
    this.scene.add(key);

    // A cool rim from behind separates the block from the dark stage.
    const rim = new THREE.DirectionalLight('#7f9dff', 0.55);
    rim.position.set(-7, 4, -8);
    this.scene.add(rim);

    return key;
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
    const usableV = aspect < 0.85 ? vFov * 0.62 : vFov;
    const halfAngle = Math.min(usableV, hFov) / 2;
    return (this.blockRadius / Math.sin(halfAngle)) * 1.08;
  }

  /** Frame a block of the given dimensions and sit the floor under it. */
  fitBlock(w: number, h: number, d: number): void {
    // The block is centred on the origin. Drop the floor far enough below it
    // that the shadow spreads out and reads instead of hiding underneath.
    this.floor.position.y = -(h - 1) / 2 - 0.9;
    this.blockRadius = 0.5 * Math.hypot(w, h, d) + 0.5;

    const distance = this.fitDistance();
    const dir = new THREE.Vector3(0.85, 0.72, 1).normalize();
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

  dispose(): void {
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.environment.dispose();
    this.floor.geometry.dispose();
    (this.floor.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
