import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import { cardByRank, type Rank } from '@love-letter/engine';
import { ARMS, FIELD } from '../Shield';

/** Everything in the world is painted: flat manuscript colours with an ink line. */
export const INK = '#1b1a18';
export const PARCH = '#f6ecd6';
export const LAPIS = '#23418c';
export const VERM = '#c43a26';
export const GOLD = '#dba936';

type Ctx = CanvasRenderingContext2D;

function canvas(w: number, h: number, draw: (c: Ctx) => void): CanvasTexture {
  const el = document.createElement('canvas');
  el.width = w; el.height = h;
  draw(el.getContext('2d')!);
  const t = new CanvasTexture(el);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export const image = (src: string) => new Promise<HTMLImageElement>((ok, no) => {
  const i = new Image();
  i.onload = () => ok(i); i.onerror = no; i.src = src;
});

/** Small repeatable noise, so the stones look the same on every visit. */
export function rng(seed: number) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

function checker(c: Ctx, x: number, y: number, w: number, h: number) {
  const cols = [VERM, GOLD, LAPIS, GOLD];
  const n = Math.round(w / h);
  for (let i = 0; i < n; i++) { c.fillStyle = cols[i % 4]!; c.fillRect(x + (w / n) * i, y, w / n + 1, h); }
  c.fillStyle = LAPIS; c.fillRect(x, y - 3, w, 4);
}

/** Where the figure stands in each picture, as a fraction, so the crop keeps the face. */
const FOCUS: Record<string, [number, number]> = {
  guard: [0.6, 0.6], priest: [0.5, 0.3], baron: [0.6, 0.55], handmaid: [1, 0.45],
  prince: [1, 0.45], king: [0.5, 0.3], countess: [0.5, 0.7], princess: [0.5, 0.7],
};

export async function cardFace(rank: Rank): Promise<CanvasTexture> {
  const def = cardByRank(rank);
  const img = await image(`/cards/${def.id}-960.webp`);
  return canvas(640, 896, (c) => {
    c.fillStyle = PARCH; c.fillRect(0, 0, 640, 896);
    const x = 26, y = 26, w = 588, h = 738;
    c.save();
    c.beginPath(); c.roundRect(x, y, w, h, 18); c.clip();
    const s = Math.max(w / img.width, h / img.height);
    const [fx, fy] = FOCUS[def.id]!;
    c.drawImage(img, x + (w - img.width * s) * fx, y + (h - img.height * s) * fy, img.width * s, img.height * s);
    checker(c, x, y + h - 30, w, 30);
    c.restore();
    c.strokeStyle = LAPIS; c.lineWidth = 7; c.beginPath(); c.roundRect(x, y, w, h, 18); c.stroke();
    c.fillStyle = PARCH; c.beginPath(); c.roundRect(0, 0, 150, 160, [0, 0, 26, 0]); c.fill();
    c.fillStyle = '#172c63'; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.font = "800 158px 'Grenze Gotisch'"; c.fillText(String(rank), 80, 134);
    c.font = "700 100px 'Grenze Gotisch'"; c.fillText(def.name, 320, 856);
  });
}

export const cardBack = () => canvas(640, 896, (c) => {
  c.fillStyle = LAPIS; c.fillRect(0, 0, 640, 896);
  c.save(); c.beginPath(); c.roundRect(38, 38, 564, 820, 22); c.clip();
  c.strokeStyle = 'rgba(255,255,255,.13)'; c.lineWidth = 6;
  for (let i = -900; i < 900; i += 62) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 900, 900); c.moveTo(i + 900, 0); c.lineTo(i, 900); c.stroke(); }
  c.restore();
  c.strokeStyle = GOLD; c.lineWidth = 11; c.beginPath(); c.roundRect(38, 38, 564, 820, 22); c.stroke();
  letter(c, 150, 335, 340, 226);
});

function letter(c: Ctx, x: number, y: number, w: number, h: number, seal = VERM) {
  c.lineJoin = 'round'; c.lineWidth = w / 26; c.strokeStyle = '#172c63';
  c.fillStyle = PARCH; c.fillRect(x, y, w, h); c.strokeRect(x, y, w, h);
  c.beginPath(); c.moveTo(x, y + h); c.lineTo(x + w * 0.4, y + h * 0.45); c.moveTo(x + w, y + h); c.lineTo(x + w * 0.6, y + h * 0.45);
  c.moveTo(x, y); c.lineTo(x + w / 2, y + h * 0.62); c.lineTo(x + w, y); c.stroke();
  const k = w / 100, cx = x + w / 2, cy = y + h * 0.56;
  c.fillStyle = seal; c.beginPath(); c.moveTo(cx, cy + 20 * k);
  c.bezierCurveTo(cx - 34 * k, cy - 6 * k, cx - 16 * k, cy - 26 * k, cx, cy - 10 * k);
  c.bezierCurveTo(cx + 16 * k, cy - 26 * k, cx + 34 * k, cy - 6 * k, cx, cy + 20 * k); c.fill();
}
export const envelope = () => canvas(320, 220, (c) => letter(c, 8, 8, 304, 204));

export const shieldFace = (seat: number) => canvas(512, 608, (c) => {
  const a = ARMS[seat % 4]!;
  c.scale(16, 16);
  c.fillStyle = a.field; c.fillRect(0, 0, 32, 38);
  c.fillStyle = a.charge; c.fill(new Path2D(a.d));
  c.strokeStyle = INK; c.lineWidth = 3.4; c.lineJoin = 'round'; c.stroke(new Path2D(FIELD));
});

/** The tower wall, unrolled: courses of stone, a few of them painted, with a door and arrow slits. */
export const masonry = () => canvas(2048, 1536, (c) => {
  const r = rng(77);
  c.fillStyle = '#ecdcb8'; c.fillRect(0, 0, 2048, 1536);
  const rows = 14, rh = 1536 / rows;
  for (let j = 0; j < rows; j++) {
    const n = 16, bw = 2048 / n;
    for (let i = -1; i < n; i++) {
      const x = i * bw + (j % 2) * bw / 2, t = r();
      c.fillStyle = t > 0.93 ? '#d9907c' : t > 0.86 ? '#a9c4b0' : t > 0.8 ? '#e2bd62' : t > 0.45 ? '#ecdcb8' : '#e2cfa5';
      c.fillRect(x, j * rh, bw, rh);
      c.strokeStyle = 'rgba(27,26,24,.72)'; c.lineWidth = 6;
      c.strokeRect(x + (r() - 0.5) * 3, j * rh + (r() - 0.5) * 3, bw, rh);
    }
  }
  const arch = (x: number, y: number, w: number, h: number, fill: string) => {
    c.beginPath(); c.moveTo(x - w / 2, y); c.lineTo(x - w / 2, y - h + w / 2);
    c.quadraticCurveTo(x - w / 2, y - h, x, y - h - w * 0.16); c.quadraticCurveTo(x + w / 2, y - h, x + w / 2, y - h + w / 2);
    c.lineTo(x + w / 2, y); c.closePath();
    c.lineWidth = 34; c.strokeStyle = GOLD; c.stroke(); c.lineWidth = 8; c.strokeStyle = INK; c.stroke();
    c.fillStyle = fill; c.fill();
  };
  arch(1024, 1536, 260, 330, VERM);
  c.strokeStyle = INK; c.lineWidth = 7;
  for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(1024 + i * 44, 1536); c.lineTo(1024 + i * 44, 1250 + Math.abs(i) * 24); c.stroke(); }
  for (const [x, y] of [[1024, 760], [300, 1000], [640, 420], [1420, 480], [1760, 900], [120, 420]] as const) arch(x, y, 80, 170, '#22315c');
});

export const band = () => {
  const t = canvas(1024, 64, (c) => { checker(c, 0, 4, 1024, 60); c.fillStyle = INK; c.fillRect(0, 0, 1024, 6); c.fillRect(0, 58, 1024, 6); });
  t.wrapS = RepeatWrapping; t.repeat.x = 2;
  return t;
};

export const tiles = () => canvas(1024, 512, (c) => {
  c.fillStyle = VERM; c.fillRect(0, 0, 1024, 512);
  c.strokeStyle = 'rgba(27,20,18,.75)'; c.lineWidth = 6;
  for (let j = 0; j < 7; j++) for (let i = -1; i < 24; i++) {
    const x = i * 43 + (j % 2) * 21, y = j * 73;
    if ((i * 7 + j * 3) % 11 === 0) { c.fillStyle = GOLD; } else c.fillStyle = (i + j) % 3 ? '#c43a26' : '#ad2f1e';
    c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 44); c.arc(x + 21, y + 44, 21, Math.PI, 0, true); c.lineTo(x + 43, y); c.fill(); c.stroke();
  }
});

export const weave = () => canvas(512, 256, (c) => {
  c.fillStyle = '#c08a3a'; c.fillRect(0, 0, 512, 256);
  c.lineWidth = 5; c.strokeStyle = INK;
  for (let j = 0; j < 5; j++) for (let i = 0; i < 16; i++) {
    c.fillStyle = (i + j) % 2 ? '#d9a84f' : '#a8722b';
    c.beginPath(); c.roundRect(i * 32, j * 52 - 2, 32, 52, 10); c.fill(); c.stroke();
  }
});

export const rose = () => canvas(128, 128, (c) => {
  c.translate(64, 64);
  c.lineWidth = 6; c.strokeStyle = '#6b140c'; c.fillStyle = '#cf3322';
  for (let i = 0; i < 5; i++) { c.rotate(Math.PI * 2 / 5); c.beginPath(); c.arc(0, -30, 25, 0, 7); c.fill(); c.stroke(); }
  c.fillStyle = GOLD; c.beginPath(); c.arc(0, 0, 15, 0, 7); c.fill(); c.stroke();
});

/** The Princess herself, cut out of folio 217r with a margin of parchment, in a 1000-wide space. */
const CUT: [number, number][] = [[335, 400], [345, 380], [420, 366], [500, 376], [590, 408], [665, 455], [660, 490], [630, 520], [575, 612],
  [556, 660], [600, 705], [650, 750], [664, 680], [690, 672], [700, 690], [735, 640], [760, 655], [795, 680], [772, 725], [780, 760], [762, 822], [735, 865],
  [760, 900], [782, 965], [770, 1010], [800, 1090], [838, 1200], [880, 1310], [925, 1412], [285, 1412], [276, 1140], [235, 1150], [208, 1100], [204, 900],
  [198, 830], [212, 760], [250, 690], [300, 640], [304, 590], [322, 490], [342, 470]];
export const princessOutline = CUT.map(([x, y]) => [(x - 560) / 1046, (1412 - y) / 1046] as const);
export const princessImage = async () => {
  const img = await image('/cards/princess-960.webp');
  // Cropped to the outline's bounds so the texture maps 1:1 onto it.
  return canvas(727, 1046, (c) => c.drawImage(img, -198, -366, 1000, 1428));
};

export const softShadow = () => canvas(128, 176, (c) => {
  // Drawn off to the side so only its shadow lands here: Safari has no canvas filter.
  c.shadowColor = '#04120c'; c.shadowBlur = 20; c.shadowOffsetX = 400;
  c.fillStyle = '#000'; c.beginPath(); c.roundRect(-380, 20, 88, 136, 10); c.fill();
});
