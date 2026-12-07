/**
 * The sticky 3D retro computer: GLB + a live canvas screen, a floppy that slides into the slot, a coin that drops
 * into the top, all driven by P (viewports scrolled past the top of the panels).
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MEDIA } from "./media";

/** The site's one face (read from the page, so the canvas matches it), never heavier than 400. */
const font = (w: number, px: number) =>
  `${Math.min(w, 400)} ${px}px ${(typeof document !== "undefined" && getComputedStyle(document.body).fontFamily) || "monospace"}`;

export interface Scene {
  update(P: number, dt: number, t: number): void;
  resize(): void;
  dispose(): void;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);

/** P keyframes: rotY, rotX, y, scale. */
const KEYS: [number, number, number, number, number][] = [
  [0, -0.78, 0.16, 0, 0.94],
  [1, -0.55, 0.2, 0, 1.0],
  [2, 0.38, 0.12, 0, 1.0],
  [3, -0.22, 0.42, -0.02, 1.0],
  [4.6, -1.05, 0.18, 0.2, 0.96],
];
function keyAt(P: number) {
  if (P <= KEYS[0][0]) return KEYS[0].slice(1);
  for (let i = 0; i < KEYS.length - 1; i++) {
    const [a, ...va] = KEYS[i];
    const [b, ...vb] = KEYS[i + 1];
    if (P <= b) {
      const f = smooth((P - a) / (b - a));
      return va.map((v, k) => v + (vb[k] - v) * f);
    }
  }
  return KEYS[KEYS.length - 1].slice(1);
}

type Mode = "load" | "logo" | "coin";

function drawScreen(g: CanvasRenderingContext2D, mode: Mode, t: number, glitch: number, facts: { listed: string }) {
  const W = 640;
  const H = 400;
  g.save();
  g.clearRect(0, 0, W, H);
  g.beginPath();
  g.roundRect(6, 6, W - 12, H - 12, 46);
  g.clip();
  const bg = g.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, W * 0.7);
  bg.addColorStop(0, "#4a1a06");
  bg.addColorStop(1, "#120400");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#ffb36b";
  g.shadowColor = "#ff5a10";
  g.shadowBlur = 14;
  g.textBaseline = "alphabetic";

  if (mode === "load") {
    g.textAlign = "left";
    g.font = font(700, 42);
    g.fillText("> LOAD JP MARKET", 104, 140);
    g.fillText("> READY", 104, 200);
    if (Math.floor(t * 2) % 2 === 0) g.fillRect(106, 228, 24, 8);
    g.globalAlpha = 0.7;
    g.font = font(500, 20);
    g.fillText(`DSK EDINET_01  ${facts.listed} OK`, 106, 318);
    g.globalAlpha = 1;
  } else if (mode === "logo") {
    g.textAlign = "center";
    g.font = font(700, 82);
    g.fillText("> x402_", W / 2, 205);
    g.globalAlpha = 0.75;
    g.font = font(500, 22);
    g.fillText("AI AGENT × ONCHAIN", W / 2, 252);
    g.globalAlpha = 1;
    g.save();
    g.translate(W / 2 - (4 * 22 + 3 * 10) / 2, 287);
    g.transform(1, 0, -0.5, 1, 0, 0);
    for (let i = 0; i < 4; i++) g.fillRect(i * 32 + 13, 0, 22, 26);
    g.restore();
  } else {
    // pixel flames
    g.shadowBlur = 0;
    const cols = 22;
    const cell = 13;
    const x0 = W / 2 - (cols * cell) / 2;
    const base = 330;
    for (let i = 0; i < cols; i++) {
      const d = (i - (cols - 1) / 2) / ((cols - 1) / 2);
      const h = Math.max(0, Math.round((1 - d * d) * (9 + 3 * Math.sin(9 * t + 1.7 * i) + 2 * Math.sin(13.3 * t + 0.6 * i))));
      for (let j = 0; j < h; j++) {
        const f = j / Math.max(1, h);
        g.fillStyle = f < 0.35 ? "#ffd27a" : f < 0.7 ? "#ff8a3d" : "#d8380c";
        g.fillRect(x0 + i * cell, base - (j + 1) * cell, cell - 1, cell - 1);
      }
    }
    // 14×13 pixel coin with a "$" mark
    const px = 12;
    const cw = 14;
    const ch = 13;
    const cx0 = W / 2 - (cw * px) / 2;
    const cy0 = 108 + Math.round(Math.sin(t * 4) * 2);
    const MARK = ["..#..", ".####", "#.#..", ".###.", "..#.#", "####.", "..#.."];
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const dx = (x - (cw - 1) / 2) / (cw / 2);
        const dy = (y - (ch - 1) / 2) / (ch / 2);
        const r = Math.hypot(dx, dy);
        if (r > 1) continue;
        let c = r > 0.8 ? "#c2500e" : "#ffb347";
        if (r <= 0.8 && dx < -0.2 && dy < -0.2) c = "#fff0c9";
        const mx = x - 4;
        const my = y - 3;
        if (MARK[my]?.[mx] === "#") c = "#c2500e";
        g.fillStyle = c;
        g.fillRect(cx0 + x * px, cy0 + y * px, px, px);
      }
    }
    g.fillStyle = "#ffb36b";
    g.shadowBlur = 14;
    g.textAlign = "center";
    g.font = font(700, 26);
    g.fillText("1 CALL  0.005 USDC", W / 2, 352);
  }

  // scanlines, vignette, glitch
  g.shadowBlur = 0;
  g.fillStyle = "rgba(0,0,0,.35)";
  const off = (t * 30) % 4;
  for (let y = -4 + off; y < H; y += 4) g.fillRect(0, y, W, 1.6);
  const v = g.createRadialGradient(W / 2, H / 2, W * 0.25, W / 2, H / 2, W * 0.62);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(1, "rgba(0,0,0,.6)");
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
  if (glitch > 0.02) {
    g.fillStyle = `rgba(255,138,61,${0.55 * glitch})`;
    for (let i = 0; i < 10; i++) g.fillRect(Math.random() * W * 0.4, Math.random() * H, W * (0.3 + Math.random() * 0.6), 2 + Math.random() * 10);
  }
  g.restore();
}

function floppyLabel(listed: string) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 264;
  const g = c.getContext("2d")!;
  g.fillStyle = "#1c1a19";
  g.fillRect(0, 0, 256, 264);
  g.fillStyle = "#8d877f"; // metal shutter
  g.fillRect(70, 0, 116, 84);
  g.fillStyle = "#2a2725";
  g.fillRect(150, 14, 22, 56);
  g.fillStyle = "#ff8a3d"; // label
  g.fillRect(24, 110, 208, 140);
  g.fillStyle = "#f2ede6";
  g.fillRect(24, 110, 208, 34);
  g.fillStyle = "#101010";
  g.font = font(400, 26);
  g.fillText("x402", 36, 137);
  g.font = font(400, 24);
  g.fillText("EDINET_01", 36, 186);
  g.font = font(400, 20);
  g.fillText(`${listed}  LISTED`, 36, 226);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.rotation = Math.PI;
  tex.center.set(0.5, 0.5);
  return tex;
}

export function createScene(canvas: HTMLCanvasElement, opts: { reduced: boolean; listed?: string }): Scene {
  const listed = (opts.listed ?? "3812").replace(/,/g, "");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.55;

  const key = new THREE.DirectionalLight(0xffe1c4, 2.4);
  key.position.set(-1.6, 2.4, 2.2);
  const rim = new THREE.DirectionalLight(0xff8a3d, 2.2);
  rim.position.set(2.2, 1.2, -1.8);
  const fill = new THREE.DirectionalLight(0xff9d5c, 0.6);
  fill.position.set(1.5, -0.4, 2);
  scene.add(key, rim, fill, new THREE.AmbientLight(0x6b3a20, 0.6));

  const camera = new THREE.PerspectiveCamera(26, 1, 0.01, 50);
  const pc = new THREE.Group();
  pc.rotation.order = "YXZ";
  const raw = new THREE.Group();
  raw.position.set(0.004, -0.2985, -0.045);
  pc.add(raw);
  scene.add(pc);

  // live screen
  const sc = document.createElement("canvas");
  sc.width = 640;
  sc.height = 400;
  const sg = sc.getContext("2d")!;
  const screenTex = new THREE.CanvasTexture(sc);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  screenTex.anisotropy = 4;
  const sgeo = new THREE.PlaneGeometry(0.43, 0.252, 24, 16);
  const v0 = -0.01;
  const posAttr = sgeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const u = posAttr.getX(i);
    const v = posAttr.getY(i);
    posAttr.setZ(i, 0.0958 - 0.66 * u * u - 0.87 * (v + v0 + 0.028) ** 2 + 0.0035);
  }
  sgeo.translate(0, v0, 0);
  sgeo.computeVertexNormals();
  const screen = new THREE.Mesh(sgeo, new THREE.MeshBasicMaterial({ map: screenTex, transparent: true, toneMapped: false }));
  screen.rotation.x = -0.199;
  screen.visible = false;
  raw.add(screen);
  const glow = new THREE.PointLight(0xff6a1a, 0.45, 1.4, 1.6);
  raw.add(glow);

  // floppy
  const floppy = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.0045, 0.116), [
    new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 0.55 }),
    new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 0.55 }),
    new THREE.MeshStandardMaterial({ map: floppyLabel(listed), roughness: 0.55 }),
    new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 0.55 }),
    new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 0.55 }),
    new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 0.55 }),
  ]);
  floppy.rotation.order = "YXZ";
  raw.add(floppy);

  // coin + slot
  const coin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.042, 0.008, 40),
    new THREE.MeshStandardMaterial({ color: 0xffc35a, metalness: 1, roughness: 0.28, emissive: 0x3a1200 }),
  );
  coin.rotation.x = Math.PI / 2;
  const coinPivot = new THREE.Group();
  coinPivot.add(coin);
  coinPivot.visible = false;
  raw.add(coinPivot);
  const slot = new THREE.Group();
  slot.add(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.004, 0.03), new THREE.MeshStandardMaterial({ color: 0x8d877f, roughness: 0.6 })));
  const hole = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.005, 0.011), new THREE.MeshBasicMaterial({ color: 0x050505 }));
  slot.add(hole);
  slot.visible = false;
  raw.add(slot);
  let topY = 0.597;

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.load(
    MEDIA.pc,
    (gltf) => {
      raw.add(gltf.scene);
      gltf.scene.updateMatrixWorld(true);
      // find the screen glass centre (front) and the top height with raycasts in raw space
      const rc = new THREE.Raycaster();
      raw.updateMatrixWorld(true);
      const inv = raw.matrixWorld.clone().invert();
      const o = new THREE.Vector3(-0.02, 2, -0.12).applyMatrix4(raw.matrixWorld);
      rc.set(o, new THREE.Vector3(0, -1, 0).transformDirection(raw.matrixWorld));
      const hit = rc.intersectObject(gltf.scene, true)[0];
      if (hit) topY = hit.point.clone().applyMatrix4(inv).y;
      slot.position.set(-0.02, topY + 0.001, -0.12);
      slot.visible = true;
      const box = new THREE.Box3().setFromObject(gltf.scene).applyMatrix4(inv);
      const cy = box.min.y + (box.max.y - box.min.y) * 0.64;
      screen.position.set(-0.004, cy, 0);
      glow.position.set(-0.004, cy - 0.05, 0.35);
      screen.visible = true;
    },
    undefined,
    () => {
      /* the model could not be fetched: the stage still shows the CRT glass */
    },
  );

  const resize = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const mobile = innerWidth <= 990;
    const dist = mobile ? (camera.aspect >= 1 ? 2.75 : 3.0) : camera.aspect < 0.75 ? 3.45 : 3.05;
    camera.position.set(0, 0.34 * dist, dist);
    camera.lookAt(0, mobile ? -0.02 : -0.03, 0);
    camera.updateProjectionMatrix();
  };
  resize();

  const cur = { ry: KEYS[0][1], rx: KEYS[0][2], y: 0, s: KEYS[0][4], f: 0, c: 0 };
  let mode: Mode = "load";
  let glitch = 0;
  let lastDraw = 0;

  return {
    update(P, dt, t) {
      const [ry, rx, y, s] = keyAt(P);
      const k = 1 - (1 - 0.085) ** (dt / 16.7);
      const k2 = 1 - (1 - 0.085 * 1.3) ** (dt / 16.7);
      cur.ry += (ry - cur.ry) * k;
      cur.rx += (rx - cur.rx) * k;
      cur.y += (y - cur.y) * k;
      cur.s += (s - cur.s) * k;
      const fT = P < 0.55 ? 0 : P < 1 ? ((P - 0.55) / 0.45) * 0.5 : P < 1.6 ? 0.5 + ((P - 1) / 0.6) * 0.5 : 1;
      cur.f += (fT - cur.f) * k2;
      const cT = clamp01((P - 2.35) / 0.65);
      cur.c += (cT - cur.c) * k2;

      const idle = opts.reduced ? 0 : 1;
      pc.rotation.set(cur.rx, cur.ry, 0.012 * Math.sin(0.9 * t) * idle);
      pc.position.y = cur.y + 0.012 * Math.sin(1.4 * t) * idle;
      pc.scale.setScalar(cur.s);

      // floppy
      const f = cur.f;
      const h = 1 - clamp01(2 * f);
      const ins = clamp01(2 * (f - 0.5));
      floppy.position.set(0.205, 0.054 + 0.13 * h + 0.008 * Math.sin(2 * t) * h * idle, 0.43 + 0.058 + 0.16 * h - 0.136 * ins);
      floppy.rotation.set(0.55 * h, -0.35 * h, 0.12 * h);
      floppy.visible = f < 0.995;

      // coin
      const c = cur.c;
      coinPivot.visible = c > 0.001 && c < 0.995;
      coinPivot.position.set(-0.02, topY + 0.042 + 0.3 * (1 - c * c) - 0.05 * c, -0.12);
      coinPivot.rotation.y = 6 * (1 - c);

      // screen mode
      const next: Mode = P >= 2.6 ? "coin" : P >= 1.55 ? "logo" : "load";
      if (next !== mode) {
        mode = next;
        glitch = 1;
      }
      glitch *= 0.9;
      glow.intensity = 0.45 + 0.1 * Math.sin(7 * t) + glitch * 0.8;
      if (t - lastDraw > 1 / 24 || glitch > 0.05) {
        lastDraw = t;
        drawScreen(sg, mode, t, glitch, { listed });
        screenTex.needsUpdate = true;
      }
      renderer.render(scene, camera);
    },
    resize,
    dispose() {
      renderer.dispose();
      pmrem.dispose();
      env.dispose();
      screenTex.dispose();
    },
  };
}
