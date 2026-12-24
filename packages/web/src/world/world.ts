import {
  AmbientLight, BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide,
  EdgesGeometry, Euler, ExtrudeGeometry, Group, LineBasicMaterial, LineSegments, MathUtils, Mesh, MeshBasicMaterial, MeshLambertMaterial,
  PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, Quaternion, RingGeometry, Scene, ShadowMaterial, Shape, ShapeGeometry, SphereGeometry,
  SRGBColorSpace, Texture, TubeGeometry, Vector3, WebGLRenderer, type Material, type Object3D,
} from 'three';
import type { Rank } from '@love-letter/engine';
import * as paint from './paint';

/**
 * The page lays itself out with CSS; the world stands real things in the places the page leaves empty.
 * An element with data-slot="x" is a place. Cards face the viewer in it, or lie on the ground under it;
 * shields and the tower are planted where its bottom edge meets the ground.
 */
export type Pose =
  | { on: 'slot'; slot: string; lean?: number; tilt?: boolean }     // facing the viewer
  | { on: 'ground'; slot: string; level: number; turn?: number; faceUp: boolean }
  | { on: 'seat'; id: string; i: number; shown?: boolean }          // stood beside a shield, back to the viewer
  | { on: 'aim'; id: string }                                       // hovering in front of a shield
  | { on: 'stair'; rank: Rank };                                    // winding up the tower

export interface CardSpec {
  key: string;
  rank: Rank | null;
  pose: Pose;
  /** Cards this one may already be, in order of preference; '*' takes any card no longer wanted. */
  was?: string[];
  delay?: number;
  dim?: boolean;
  /** Chosen: rimmed in vermilion. */
  lit?: boolean;
}

export interface SeatSpec {
  id: string; arms: number; tokens: number;
  out?: boolean; guarded?: boolean; thinking?: boolean; choosable?: boolean; chosen?: boolean;
  /** Own seat: has a basket on the tower but no shield on the ground. */
  mine?: boolean;
}

const CW = 1, CH = 1.4, CT = 0.022;
const TOWER_H = 9.15;
const DECK = 4.6;
const ROPE_LOW = 0.75, ROPE_HIGH = 3.0, ROPE_Z = 2.1;
const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp = MathUtils.clamp;

interface Place { p: Vector3; q: Quaternion; s: number }
const place = (): Place => ({ p: new Vector3(), q: new Quaternion(), s: 1 });

interface CardObj {
  key: string; rank: Rank | null; pose: Pose; id: string;
  node: Group; face: MeshLambertMaterial; shadow: Mesh; rim: Mesh;
  from: Place; at: Place; t: number; wait: number; dur: number; gone: boolean; dim: boolean;
  tx: number; ty: number;
}
interface SeatObj {
  spec: SeatSpec; order: number;
  shield: Group; body: Group; wall: Group; ring: Mesh;
  basket: Group; rope: Mesh; knots: Mesh[]; wheel: Object3D;
  drop: number; fall: number; fallV: number; wallUp: number; height: number; base: Place;
}

export class World {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(34, 1, 0.5, 160);
  private cards = new Map<string, CardObj>();
  private leaving = new Set<CardObj>();
  private seats = new Map<string, SeatObj>();
  private goal = 7;
  private tower = new Group();
  private stones = new Group();
  private ropes = new Group();
  private towerAt = place();
  private towerSet = false;
  private faces = new Map<Rank, Texture>();
  private tex!: { back: Texture; shadow: Texture; arms: Texture[]; weave: Texture; envelope: Texture };
  private geo!: { front: BufferGeometry; edge: BufferGeometry; shield: BufferGeometry; shieldFace: BufferGeometry; shadow: BufferGeometry };
  private mat!: { ink: LineBasicMaterial; parch: Material; back: Material; side: Material[]; wood: Material; stone: Material; ring: MeshBasicMaterial; shadow: Material; knot: Material };
  private sun = new DirectionalLight('#fff4dc', 2.1);
  private sky = new AmbientLight('#ffffff', 2.15);
  private glow = new MeshBasicMaterial({ color: '#22315c' });
  private awakeUntil = 0;
  private raf = 0;
  private last = 0;
  private slots = new Map<string, HTMLElement>();
  private rect = { left: 0, top: 0, width: 1, height: 1 };
  private spinTo = 8;
  private spin = 1;
  private pointer = { x: -1e4, y: -1e4 };
  private held: { key: string; x: number; y: number } | null = null;
  private still = window.matchMedia('(prefers-reduced-motion: reduce)');

  private constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.camera.position.set(0, 9, 12);
    this.camera.rotation.x = MathUtils.degToRad(-24);
    this.camera.updateMatrixWorld();
  }

  static async create(canvas: HTMLCanvasElement): Promise<World> {
    const w = new World(canvas);
    await Promise.all([document.fonts.load("800 60px 'Grenze Gotisch'"), document.fonts.load("700 60px 'Grenze Gotisch'")]).catch(() => {});
    const ranks: Rank[] = [1, 2, 3, 4, 5, 6, 7, 8];
    const [faces, princess] = await Promise.all([Promise.all(ranks.map(paint.cardFace)), paint.princessImage()]);
    faces.forEach((f, i) => w.faces.set(ranks[i]!, f));
    w.build(princess);
    new ResizeObserver(() => w.resize()).observe(canvas);
    new MutationObserver(() => w.theme()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('scroll', () => w.wake(300), { capture: true, passive: true });
    window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { w.pointer.x = e.clientX; w.pointer.y = e.clientY; w.wake(500); } }, { passive: true });
    w.theme(); w.resize();
    return w;
  }

  // ---- what the page asks for -------------------------------------------------

  setCards(specs: CardSpec[]): void {
    const wanted = new Set(specs.map((s) => s.key));
    const spare = new Map([...this.cards].filter(([k]) => !wanted.has(k)));
    const take = (names: string[] | undefined) => {
      for (const n of names ?? []) {
        const k = n === '*' ? spare.keys().next().value : n;
        const c = k !== undefined ? spare.get(k) : undefined;
        if (c) { spare.delete(k!); this.cards.delete(k!); return c; }
      }
      return undefined;
    };
    for (const s of specs) {
      let c = this.cards.get(s.key) ?? take(s.was);
      if (!c) { c = this.makeCard(s); }
      c.key = s.key;
      this.cards.set(s.key, c);
      const id = JSON.stringify(s.pose);
      if (c.rank !== s.rank) { c.rank = s.rank; this.setFace(c); }
      c.dim = !!s.dim; c.rim.visible = !!s.lit;
      if (id !== c.id) {
        c.from.p.copy(c.at.p); c.from.q.copy(c.at.q); c.from.s = c.at.s;
        c.t = 0; c.wait = s.delay ?? 0; c.id = id; c.dur = 0.55;
      }
      c.pose = s.pose;
    }
    for (const [k, c] of spare) {
      this.cards.delete(k);
      c.gone = true; c.t = 0; c.from.s = c.at.s; this.leaving.add(c);
    }
    this.wake(1400);
  }

  setSeats(specs: SeatSpec[], goal: number): void {
    const ids = new Set(specs.map((s) => s.id));
    for (const [id, s] of this.seats) if (!ids.has(id)) { this.scene.remove(s.shield); this.ropes.remove(s.basket, s.rope, s.wheel, ...s.knots); this.seats.delete(id); }
    specs.forEach((spec, i) => {
      let s = this.seats.get(spec.id);
      if (s && s.spec.arms !== spec.arms) { this.scene.remove(s.shield); this.ropes.remove(s.basket, s.rope, s.wheel, ...s.knots); s = undefined; }
      if (!s) { s = this.makeSeat(spec); this.seats.set(spec.id, s); }
      s.spec = spec; s.order = i;
    });
    if (goal !== this.goal || [...this.seats.values()].some((s) => s.knots.length !== goal)) {
      this.goal = goal;
      for (const s of this.seats.values()) {
        this.ropes.remove(...s.knots);
        s.knots = Array.from({ length: goal }, () => { const m = new Mesh(new SphereGeometry(0.085, 10, 8), this.mat.knot); m.castShadow = true; this.ropes.add(m); return m; });
      }
    }
    this.wake(2600);
  }

  /** Turn the stair so this rank faces the viewer. */
  climb(rank: number): void { this.spinTo = clamp(rank, 0.6, 8.4); this.wake(1500); }

  /** Carry a card under the finger, or let go with null. */
  carry(key: string | null, x = 0, y = 0): void {
    if (key === null) {
      const c = this.held && this.cards.get(this.held.key);
      if (c) { c.from.p.copy(c.at.p); c.from.q.copy(c.at.q); c.from.s = c.at.s; c.t = 0; c.wait = 0; c.dur = 0.35; }
      this.held = null;
    } else this.held = { key, x, y };
    this.wake(900);
  }

  wake(ms: number): void {
    this.awakeUntil = Math.max(this.awakeUntil, performance.now() + ms);
    if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); }
  }

  // ---- places -------------------------------------------------------------------

  private slot(name: string): DOMRect | null {
    let el = this.slots.get(name);
    if (!el?.isConnected) {
      el = document.querySelector<HTMLElement>(`[data-slot="${name}"]`) ?? undefined;
      if (!el) return null;
      this.slots.set(name, el);
    }
    const r = el.getBoundingClientRect();
    return r.width ? r : null;
  }

  private ray(px: number, py: number): Vector3 {
    const v = new Vector3((px - this.rect.left) / this.rect.width * 2 - 1, 1 - (py - this.rect.top) / this.rect.height * 2, 0.5);
    return v.unproject(this.camera).sub(this.camera.position).normalize();
  }

  private ground(px: number, py: number): Vector3 {
    const d = this.ray(px, py);
    return d.multiplyScalar(-this.camera.position.y / Math.min(d.y, -0.02)).add(this.camera.position);
  }

  /** World units per pixel at a point. */
  private unit(p: Vector3): number {
    const z = -p.clone().applyMatrix4(this.camera.matrixWorldInverse).z;
    return 2 * z * Math.tan(MathUtils.degToRad(this.camera.fov / 2)) / this.rect.height;
  }

  /** Plant something of a given natural height so it exactly fills the slot, foot on the ground. */
  private plant(r: DOMRect, natural: number, out: Place): Place {
    const x = r.left + r.width / 2;
    out.p.copy(this.ground(x, r.bottom));
    const d = this.ray(x, r.top);
    const k = (out.p.z - this.camera.position.z) / d.z;
    out.s = Math.max(0.05, (this.camera.position.y + d.y * k) / natural);
    out.q.identity();
    return out;
  }

  private facing(x: number, y: number, w: number, depth: number, rx: number, ry: number, rz: number, out: Place): Place {
    const d = this.ray(x, y);
    const fwd = new Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    out.p.copy(this.camera.position).addScaledVector(d, depth / d.dot(fwd));
    out.q.copy(this.camera.quaternion).multiply(new Quaternion().setFromEuler(new Euler(rx, ry, rz)));
    out.s = w * this.unit(out.p) / CW;
    return out;
  }

  private find(c: CardObj, out: Place): boolean {
    const pose = c.pose;
    if (pose.on === 'slot') {
      const r = this.slot(pose.slot);
      if (!r) return false;
      let gx = 0, gy = 0;
      if (pose.tilt) {
        const nx = (this.pointer.x - r.left) / r.width * 2 - 1, ny = (this.pointer.y - r.top) / r.height * 2 - 1;
        if (Math.abs(nx) < 1.15 && Math.abs(ny) < 1.15) { gx = ny * 0.24; gy = nx * 0.3; } else gy = (r.left + r.width / 2 < this.rect.left + this.rect.width / 2 ? 1 : -1) * 0.13;
      }
      c.tx += (gx - c.tx) * 0.16; c.ty += (gy - c.ty) * 0.16;
      this.facing(r.left + r.width / 2, r.top + r.height / 2, r.width, 6, c.tx, c.ty, pose.lean ?? 0, out);
      return true;
    }
    if (pose.on === 'ground') {
      const r = this.slot(pose.slot);
      if (!r) return false;
      out.p.copy(this.ground(r.left + r.width / 2, r.top + r.height / 2));
      out.s = r.width * this.unit(out.p) / CW;
      out.p.y = (0.02 + pose.level * CT * 1.6) * out.s;
      out.q.setFromEuler(new Euler(pose.faceUp ? -Math.PI / 2 : Math.PI / 2, 0, (pose.turn ?? 0) * (pose.faceUp ? 1 : -1)));
      return true;
    }
    if (pose.on === 'stair') {
      const a = (pose.rank - this.spin) * 0.74;
      const rad = 2.0, s = this.towerAt.s;
      const h = 1.75 + (pose.rank - 1) * 0.215;
      out.p.set(Math.sin(a) * rad, h, Math.cos(a) * rad).multiplyScalar(s).add(this.towerAt.p);
      const front = Math.max(0, Math.cos(a));
      out.q.setFromEuler(new Euler(-0.32 * front, a, 0, 'YXZ'));
      out.s = s * (1.2 + 0.85 * front ** 6);
      return true;
    }
    const s = this.seats.get(pose.id);
    if (!s) return false;
    const b = s.base;
    if (pose.on === 'aim') {
      out.p.copy(b.p).add(new Vector3(-0.5 * b.s, 1.25 * b.s, 0.7 * b.s));
      out.q.copy(this.camera.quaternion).multiply(new Quaternion().setFromEuler(new Euler(0.1, -0.35, 0.12)));
      out.s = b.s * 0.85;
      return true;
    }
    const side = 0.98 + pose.i * 0.3;
    out.s = b.s * (pose.shown ? 1.15 : 0.72);
    out.p.copy(b.p).add(new Vector3(side * b.s, 0.7 * out.s, (pose.shown ? 0.5 : 0.1 - pose.i * 0.12) * b.s));
    out.q.setFromEuler(new Euler(-0.18, pose.shown ? -0.12 : Math.PI - 0.35, 0, 'YXZ'));
    return true;
  }

  // ---- every frame -----------------------------------------------------------------

  private frame = (now: number) => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const jump = this.still.matches;
    let busy = now < this.awakeUntil;
    const r = this.canvas.getBoundingClientRect();
    this.rect = { left: r.left, top: r.top, width: r.width || 1, height: r.height || 1 };

    // Tower
    const tr = this.slot('tower');
    this.tower.visible = !!tr;
    if (tr) {
      const goal = this.plant(tr, TOWER_H, place());
      const k = !this.towerSet || jump ? 1 : 1 - Math.exp(-dt * 4.5);
      this.towerAt.p.lerp(goal.p, k); this.towerAt.s += (goal.s - this.towerAt.s) * k;
      this.towerSet = true;
      this.tower.position.copy(this.towerAt.p); this.tower.scale.setScalar(this.towerAt.s);
      if (this.towerAt.p.distanceTo(goal.p) > 0.01) busy = true;
    }
    const spinK = jump ? 1 : 1 - Math.exp(-dt * 5);
    this.spin += (this.spinTo - this.spin) * spinK;
    const onStair = [...this.cards.values()].some((c) => c.pose.on === 'stair');
    const turnTo = onStair ? -(this.spin - 8) * 0.74 : 0;
    this.stones.rotation.y += (turnTo - this.stones.rotation.y) * (onStair ? 1 : spinK);
    if (Math.abs(this.spin - this.spinTo) > 0.003) busy = true;

    // Shields and baskets
    const n = this.seats.size;
    this.ropes.visible = n > 0;
    for (const s of this.seats.values()) {
      const sp = s.spec;
      const box = sp.mine ? null : this.slot(`seat:${sp.id}`);
      s.shield.visible = !!box;
      if (box) {
        this.plant(box, 1.62, s.base);
        s.drop = jump ? 1 : Math.min(1, s.drop + dt * 1.9);
        const fallen = sp.out ? 1 : 0;
        if (fallen) { s.fallV += dt * 13 * (0.12 + s.fall); s.fall += s.fallV * dt; if (s.fall > 1) { s.fall = 1; s.fallV *= -0.28; } } else { s.fallV = 0; s.fall += (0 - s.fall) * (1 - Math.exp(-dt * 6)); }
        if (jump) s.fall = fallen;
        const settle = s.drop < 1 ? (1 - bounce(s.drop)) * 5 : 0;
        const ponder = sp.thinking && !jump ? Math.abs(Math.sin(now / 330)) * 0.16 : 0;
        const beckon = sp.choosable && !jump ? (sp.chosen ? 0.22 : 0.07 + Math.sin(now / 260 + s.order) * 0.05) : 0;
        s.shield.position.copy(s.base.p); s.shield.scale.setScalar(s.base.s);
        s.body.position.y = settle + ponder + beckon;
        s.body.rotation.x = -0.14 - s.fall * 1.42;
        s.body.rotation.z = sp.thinking && !jump ? Math.sin(now / 330) * 0.07 : 0;
        s.body.rotation.y = s.order % 2 ? 0.1 : -0.1;
        s.wallUp += ((sp.guarded && !sp.out ? 1 : 0) - s.wallUp) * (jump ? 1 : 1 - Math.exp(-dt * 7));
        s.wall.visible = s.wallUp > 0.02; s.wall.scale.y = Math.max(0.01, s.wallUp);
        s.ring.visible = !!sp.choosable; s.ring.scale.setScalar(sp.chosen ? 1.22 : 1);
        if (sp.thinking || sp.choosable || s.drop < 1 || Math.abs(s.fall - fallen) > 0.002 || Math.abs(s.fallV) > 0.1 && fallen) busy = true;
      }
      const top = sp.tokens / this.goal;
      const before = s.height;
      const step = jump ? 1 : dt * 0.34;
      s.height += clamp(top - s.height, -step * 3, step);
      if (Math.abs(top - s.height) > 0.001) busy = true;
      const gap = 1.16;
      const x = (s.order - (n - 1) / 2) * gap;
      const y = ROPE_LOW + s.height * (ROPE_HIGH - ROPE_LOW);
      const swing = (s.height - before) / Math.max(dt, 0.001) * Math.sin(now / 160) * 0.22;
      s.basket.position.set(x, y, ROPE_Z); s.basket.rotation.z = swing; s.basket.rotation.y = 0;
      const len = DECK + 0.02 - (y + 1.02);
      s.rope.position.set(x, y + 1.02 + len / 2, ROPE_Z); s.rope.scale.y = Math.max(0.01, len);
      s.wheel.position.set(x, DECK + 0.1, ROPE_Z); s.wheel.rotation.x -= (s.height - before) * 24;
      s.knots.forEach((k, i) => {
        const ky = ROPE_LOW + ((i + 1) / this.goal) * (ROPE_HIGH - ROPE_LOW) + 1.02;
        k.position.set(x, ky, ROPE_Z); k.visible = ky > y + 1.1;
      });
    }

    // Cards
    const tmp = place();
    for (const c of this.cards.values()) {
      if (this.held?.key === c.key) {
        const w = this.slot(`h:${c.key}`)?.width ?? 110;
        this.facing(this.held.x, this.held.y - w * 0.5, w * 0.92, 5.2, 0, 0, 0, tmp);
        const k = 1 - Math.exp(-dt * 20);
        const vx = clamp((tmp.p.x - c.at.p.x) * 1.4, -0.6, 0.6), vy = clamp((tmp.p.y - c.at.p.y) * 1.4, -0.6, 0.6);
        tmp.q.multiply(new Quaternion().setFromEuler(new Euler(-vy, vx, -vx * 0.35)));
        c.at.p.lerp(tmp.p, k); c.at.q.slerp(tmp.q, k); c.at.s += (tmp.s - c.at.s) * k;
        busy = true;
      } else {
        if (c.wait > 0 && !jump) { c.wait -= dt; busy = true; this.put(c); continue; }
        if (!this.find(c, tmp)) { this.put(c); continue; }
        if (c.t < 1 && !jump) {
          c.t = Math.min(1, c.t + dt / c.dur);
          const e = ease(c.t), far = c.from.p.distanceTo(tmp.p);
          c.at.p.lerpVectors(c.from.p, tmp.p, e);
          c.at.p.y += Math.sin(Math.PI * e) * Math.min(1.3, far * 0.13);
          c.at.q.slerpQuaternions(c.from.q, tmp.q, e);
          c.at.s = c.from.s + (tmp.s - c.from.s) * e;
          busy = true;
        } else { c.t = 1; c.at.p.copy(tmp.p); c.at.q.copy(tmp.q); c.at.s = tmp.s; }
      }
      this.put(c);
    }
    for (const c of this.leaving) {
      c.t = jump ? 1 : c.t + dt / 0.22;
      c.at.s = c.from.s * Math.max(0, 1 - c.t);
      this.put(c); busy = true;
      if (c.t >= 1) { this.scene.remove(c.node); c.face.dispose(); this.leaving.delete(c); }
    }

    this.renderer.render(this.scene, this.camera);
    this.raf = busy ? requestAnimationFrame(this.frame) : 0;
  };

  private put(c: CardObj): void {
    c.node.position.copy(c.at.p); c.node.quaternion.copy(c.at.q); c.node.scale.setScalar(Math.max(0.0001, c.at.s));
    const floating = c.pose.on === 'slot' || this.held?.key === c.key;
    c.shadow.visible = floating;
    c.node.children.forEach((m) => { if (m !== c.shadow && m !== c.rim) m.castShadow = !floating; });
    c.face.color.setScalar(c.dim ? 0.5 : 1);
  }

  private resize(): void {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
    this.wake(400);
  }

  private theme(): void {
    const night = document.documentElement.dataset['theme'] === 'dark';
    this.sun.intensity = night ? 1.6 : 1.75; this.sun.color.set(night ? '#ffe3b8' : '#fff4dc');
    this.sky.intensity = night ? 1.85 : 1.95; this.sky.color.set(night ? '#d9e6ff' : '#ffffff');
    this.glow.color.set(night ? '#ffc95c' : '#22315c');
    this.wake(300);
  }

  // ---- making things ----------------------------------------------------------------

  private build(princess: Texture): void {
    const lam = (o: ConstructorParameters<typeof MeshLambertMaterial>[0]) => new MeshLambertMaterial(o);
    this.tex = { back: paint.cardBack(), shadow: paint.softShadow(), arms: [0, 1, 2, 3].map(paint.shieldFace), weave: paint.weave(), envelope: paint.envelope() };
    const none = new MeshBasicMaterial({ visible: false });
    const parch = lam({ color: '#d9c79c' });
    this.mat = {
      ink: new LineBasicMaterial({ color: paint.INK }), parch, back: lam({ map: this.tex.back }), side: [none, parch],
      wood: lam({ color: '#7d4a22' }), stone: lam({ color: '#ecdcb8' }), ring: new MeshBasicMaterial({ color: paint.VERM, transparent: true, opacity: 0.95, depthWrite: false }),
      shadow: new MeshBasicMaterial({ map: this.tex.shadow, transparent: true, opacity: 0.55, depthWrite: false }), knot: lam({ color: '#b98a45' }),
    };

    const card = new Shape(), r = 0.06, w = CW / 2, h = CH / 2;
    card.moveTo(-w + r, -h); card.lineTo(w - r, -h); card.quadraticCurveTo(w, -h, w, -h + r); card.lineTo(w, h - r); card.quadraticCurveTo(w, h, w - r, h);
    card.lineTo(-w + r, h); card.quadraticCurveTo(-w, h, -w, h - r); card.lineTo(-w, -h + r); card.quadraticCurveTo(-w, -h, -w + r, -h);
    const k = 1.62 / 36;
    const arms = new Shape();
    const sx = (x: number) => (x - 16) * k, sy = (y: number) => (36 - y) * k;
    arms.moveTo(sx(3), sy(3)); arms.lineTo(sx(29), sy(3)); arms.lineTo(sx(29), sy(17));
    arms.bezierCurveTo(sx(29), sy(26), sx(23), sy(32), sx(16), sy(35)); arms.bezierCurveTo(sx(9), sy(32), sx(3), sy(26), sx(3), sy(17)); arms.closePath();
    this.geo = {
      front: unwrap(new ShapeGeometry(card, 6), -w, -h, CW, CH),
      edge: new ExtrudeGeometry(card, { depth: CT, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -CT / 2),
      shield: new ExtrudeGeometry(arms, { depth: 0.16, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, -0.16),
      shieldFace: unwrap(new ShapeGeometry(arms, 16), sx(0), sy(38), 32 * k, 38 * k),
      shadow: new PlaneGeometry(1.36, 1.8),
    };

    this.scene.add(this.sky, this.sun, this.sun.target);
    this.sun.position.set(-13, 26, 16); this.sun.target.position.set(0, 0, -7);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.03; this.sun.shadow.radius = 3;
    Object.assign(this.sun.shadow.camera, { left: -17, right: 17, top: 24, bottom: -20, near: 2, far: 70 });
    const floor = new Mesh(new PlaneGeometry(200, 200), new ShadowMaterial({ color: '#04190f', opacity: 0.3 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    this.scene.add(floor);

    // The tower. Foot at 0, the Princess's floor at DECK, tip of the flag at TOWER_H.
    const solid = (g: BufferGeometry, m: Material | Material[], parent: Object3D, ink = 0) => {
      const o = new Mesh(g, m); o.castShadow = o.receiveShadow = true; parent.add(o);
      if (ink) o.add(new LineSegments(new EdgesGeometry(g, ink), this.mat.ink));
      return o;
    };
    const stoneTex = paint.masonry(), bandTex = paint.band();
    const wall = solid(new CylinderGeometry(1.22, 1.4, 4.2, 48, 1, true), lam({ map: stoneTex }), this.stones); wall.position.y = 2.1; wall.rotation.y = Math.PI;
    solid(new CylinderGeometry(1.72, 1.22, 0.4, 48), lam({ color: '#d8c391' }), this.stones, 30).position.y = DECK - 0.33;
    solid(new CylinderGeometry(1.76, 1.76, 0.24, 48), [lam({ map: bandTex }), this.mat.stone, this.mat.stone], this.stones).position.y = DECK - 0.05;
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * Math.PI * 2 + Math.PI / 16;
      const m = solid(new BoxGeometry(0.4, 0.36, 0.2), this.mat.stone, this.stones, 30);
      m.position.set(Math.sin(a) * 1.62, DECK + 0.24, Math.cos(a) * 1.62); m.rotation.y = a;
    }
    // Back wall and lit niche behind her, posts, roof, flag.
    const niche = new Mesh(new CylinderGeometry(1.08, 1.08, 2.7, 32, 1, true, Math.PI / 2, Math.PI), new MeshBasicMaterial({ side: DoubleSide })); niche.material = this.glow; this.glow.side = DoubleSide; niche.position.y = DECK + 1.38; this.tower.add(niche);
    for (const x of [-1.14, 1.14]) { const p = solid(new CylinderGeometry(0.09, 0.09, 2.75, 12), lam({ color: paint.GOLD }), this.tower); p.position.set(x * 1.06, DECK + 1.4, 0.35); }
    const eave = solid(new CylinderGeometry(1.42, 1.42, 0.15, 40), [lam({ map: bandTex }), this.mat.stone, this.mat.stone], this.tower); eave.position.y = DECK + 2.8;
    const roof = solid(new ConeGeometry(1.52, 1.15, 40, 1, true), lam({ map: paint.tiles() }), this.stones); roof.position.y = DECK + 3.43;
    const pole = solid(new CylinderGeometry(0.03, 0.03, 0.75, 6), this.mat.wood, this.tower); pole.position.y = DECK + 4.2;
    const flag = new Shape(); flag.moveTo(0, 0); flag.lineTo(0.75, -0.14); flag.lineTo(0, -0.32);
    const fl = solid(new ExtrudeGeometry(flag, { depth: 0.02, bevelEnabled: false }), lam({ color: paint.GOLD }), this.tower, 30); fl.position.y = DECK + 4.55;

    const body = new Shape(); paint.princessOutline.forEach(([x, y], i) => (i ? body.lineTo(x, y) : body.moveTo(x, y)));
    const xs = paint.princessOutline.map(([x]) => x), x0 = Math.min(...xs), x1 = Math.max(...xs);
    const lady = new Group();
    const front = new Mesh(unwrap(new ShapeGeometry(body), x0, 0, x1 - x0, 1), lam({ map: princess })); front.position.z = 0.021;
    const card3 = new Mesh(new ExtrudeGeometry(body, { depth: 0.04, bevelEnabled: false }).translate(0, 0, -0.02), this.mat.stone); card3.castShadow = true;
    lady.add(front, card3); lady.scale.setScalar(2.05); lady.position.set(0.05, DECK + 0.05, 1.05); lady.rotation.x = -0.06; this.tower.add(lady);

    // The beam the ropes run over.
    const beam = solid(new CylinderGeometry(0.08, 0.08, 4.4, 10), this.mat.wood, this.ropes); beam.rotation.z = Math.PI / 2; beam.position.set(0, DECK + 0.1, ROPE_Z);
    for (const x of [-1.1, 1.1]) solid(new BoxGeometry(0.12, 0.12, 1.3), this.mat.wood, this.ropes, 30).position.set(x, DECK - 0.02, 1.5);

    // The rose vine from the Countess's page.
    const pts = Array.from({ length: 40 }, (_, i) => { const t = i / 39, a = -1.3 - t * 6.4, y = 0.05 + t * 3.9, rad = 1.47 - y * 0.036 + Math.sin(i * 1.7) * 0.03; return new Vector3(Math.sin(a) * rad, y + Math.sin(i * 0.9) * 0.12, Math.cos(a) * rad); });
    const vine = solid(new TubeGeometry(new CatmullRomCurve3(pts), 160, 0.052, 6), lam({ color: '#2c6b43' }), this.stones); vine.receiveShadow = false;
    const roseMat = lam({ map: paint.rose(), transparent: true, alphaTest: 0.4, side: DoubleSide });
    pts.forEach((p, i) => {
      if (i % 3 !== 1) return;
      const f = new Mesh(new PlaneGeometry(0.46, 0.46), roseMat);
      f.position.copy(p).multiply(new Vector3(1.07, 1, 1.07)); f.position.y += 0.17 * (i % 2 ? 1 : -1);
      f.rotation.y = Math.atan2(p.x, p.z); this.stones.add(f);
    });
    this.tower.add(this.stones, this.ropes);
    this.scene.add(this.tower);
  }

  private makeCard(s: CardSpec): CardObj {
    const face = new MeshLambertMaterial();
    const node = new Group();
    const front = new Mesh(this.geo.front, face); front.position.z = CT / 2 + 0.001;
    const back = new Mesh(this.geo.front, this.mat.back); back.rotation.y = Math.PI; back.position.z = -CT / 2 - 0.001;
    const edge = new Mesh(this.geo.edge, this.mat.side);
    const shadow = new Mesh(this.geo.shadow, this.mat.shadow); shadow.position.set(0.03, -0.07, -0.09); shadow.renderOrder = -1;
    const rim = new Mesh(this.geo.front, this.mat.ring); rim.position.z = -0.03; rim.scale.set(1.075, 1.055, 1); rim.visible = false;
    node.add(front, back, edge, shadow, rim);
    this.scene.add(node);
    const c: CardObj = { key: s.key, rank: s.rank, pose: s.pose, id: '', node, face, shadow, rim, from: place(), at: place(), t: 1, wait: 0, dur: 0.55, gone: false, dim: false, tx: 0, ty: 0 };
    this.setFace(c);
    // A new card grows out of the place it is going to.
    if (this.find(c, c.at)) c.at.s *= 0.01; else c.at.s = 0.001;
    return c;
  }

  private setFace(c: CardObj): void {
    c.face.map = c.rank === null ? this.tex.back : this.faces.get(c.rank)!;
    c.face.needsUpdate = true;
  }

  private makeSeat(spec: SeatSpec): SeatObj {
    const arms = this.tex.arms[spec.arms % 4]!;
    const coat = () => {
      const g = new Group();
      const f = new Mesh(this.geo.shieldFace, new MeshLambertMaterial({ map: arms })); f.position.z = 0.004;
      const b = new Mesh(this.geo.shield, this.mat.wood); b.castShadow = f.receiveShadow = true;
      g.add(f, b); return g;
    };
    const shield = new Group(), body = new Group(), wall = new Group();
    body.add(coat()); shield.add(body, wall);
    for (let i = -3; i <= 3; i++) {
      const g = new BoxGeometry(0.31, i % 2 ? 0.5 : 0.7, 0.2); g.translate(0, i % 2 ? 0.25 : 0.35, 0);
      const m = new Mesh(g, this.mat.stone); m.castShadow = m.receiveShadow = true; m.add(new LineSegments(new EdgesGeometry(g), this.mat.ink));
      const a = i * 0.4; m.position.set(Math.sin(a) * 0.86, 0, Math.cos(a) * 0.7 - 0.2); m.rotation.y = a; wall.add(m);
    }
    const ring = new Mesh(new RingGeometry(0.98, 1.12, 48), this.mat.ring); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; shield.add(ring);
    this.scene.add(shield);

    const basket = new Group();
    const tub = new Mesh(new CylinderGeometry(0.4, 0.31, 0.46, 20, 1, true), new MeshLambertMaterial({ map: this.tex.weave, side: DoubleSide })); tub.position.y = 0.23; tub.castShadow = true;
    const rim = new Mesh(new CylinderGeometry(0.43, 0.43, 0.07, 20, 1, true), this.mat.wood); rim.position.y = 0.46;
    const letter = new Mesh(new BoxGeometry(0.62, 0.43, 0.04), [this.mat.stone, this.mat.stone, this.mat.stone, this.mat.stone, new MeshLambertMaterial({ map: this.tex.envelope }), this.mat.stone]);
    letter.position.set(0, 0.55, 0); letter.rotation.z = 0.09; letter.castShadow = true;
    const plate = coat(); plate.scale.setScalar(0.5); plate.position.set(0, -0.26, 0.47);
    basket.add(tub, rim, letter, plate); basket.scale.setScalar(1.45);
    const rope = new Mesh(new CylinderGeometry(0.03, 0.03, 1, 6), this.mat.knot); rope.castShadow = true;
    const wheel = new Mesh(new CylinderGeometry(0.2, 0.2, 0.12, 18), new MeshLambertMaterial({ color: new Color(paint.GOLD) })); wheel.geometry.rotateZ(Math.PI / 2);
    wheel.add(new LineSegments(new EdgesGeometry(wheel.geometry, 30), this.mat.ink)); wheel.castShadow = true;
    this.ropes.add(basket, rope, wheel);
    return { spec, order: 0, shield, body, wall, ring, basket, rope, knots: [], wheel, drop: 0, fall: spec.out ? 1 : 0, fallV: 0, wallUp: 0, height: spec.tokens / this.goal, base: place() };
  }
}

function bounce(t: number): number {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) { t -= 1.5 / d; return n * t * t + 0.75; }
  if (t < 2.5 / d) { t -= 2.25 / d; return n * t * t + 0.9375; }
  t -= 2.625 / d; return n * t * t + 0.984375;
}

/** Map a flat shape's texture onto its bounding box. */
function unwrap(g: BufferGeometry, x: number, y: number, w: number, h: number): BufferGeometry {
  const p = g.attributes['position']!, uv = g.attributes['uv']!;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - x) / w, (p.getY(i) - y) / h);
  return g;
}
