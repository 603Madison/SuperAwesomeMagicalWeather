// Writes public/icon.png: the app's mark (day sky, sun, three-lobe cloud) as a
// hand-encoded PNG, so the placeholder needs no downloads or image libraries.
// Run with: node scripts/make-icon.mjs
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 128;
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const SKY_TOP = hex("#2F7BE0"); // ui/WeatherColors.kt clear-day gradient
const SKY_BOT = hex("#6FB7F2");
const SUN = hex("#FFC83D"); // ui/WeatherIcon.kt Sun
const CLOUD = hex("#F4F7FB"); // ui/WeatherIcon.kt onDark cloud light lobe

const px = (x, y) => {
  const t = y / (SIZE - 1);
  let [r, g, b] = SKY_TOP.map((c, i) => Math.round(c + (SKY_BOT[i] - c) * t));
  const disc = (cx, cy, rad) => (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad;
  if (disc(48, 44, 21)) [r, g, b] = SUN; // sun peeking above the cloud
  // Three-lobe cloud on a rounded base, like WeatherIcon.kt's cloud().
  if (disc(44, 86, 18) || disc(68, 78, 22) || disc(90, 88, 15)) [r, g, b] = CLOUD;
  if (y >= 84 && y <= 104 && x >= 30 && x <= 102) [r, g, b] = CLOUD;
  return [r, g, b, 255];
};

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  const row = Buffer.from(Array.from({ length: SIZE }, (_, x) => px(x, y)).flat());
  row.copy(raw, y * (SIZE * 4 + 1), 0, SIZE * 4); // filter byte 0 stays at each row start
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]);

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icon.png");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`wrote ${out} (${png.length} bytes)`);
