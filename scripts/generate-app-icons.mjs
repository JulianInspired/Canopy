// Draws Canopy's home-screen icons from the mark in src/components/shell/logo.tsx.
// Run after changing the mark:  node scripts/generate-app-icons.mjs
//
//   public/icons/icon-192.png, icon-512.png   the mark itself (Android, install prompts)
//   public/icons/icon-maskable-512.png        full-bleed, leaf inside Android's safe circle
//   src/app/apple-icon.png                    180×180, full-bleed (iOS rounds the corners)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const logo = fs.readFileSync(path.join(root, "src/components/shell/logo.tsx"), "utf8");
const LOGO_PATH = logo.match(/LOGO_PATH\s*=\s*\n?\s*"([^"]+)"/)?.[1];
if (!LOGO_PATH) throw new Error("Couldn't find LOGO_PATH in logo.tsx");

const SIDE = 60.82; // the mark's square, in its own units
const INK = "#1F1F1E";
const CREAM = "#FAF9F6";
// The first subpath is the rounded square; the rest are the leaf and dots cut out of it.
const cut = LOGO_PATH.indexOf("Z") + 1;
const LEAF_AND_DOTS = LOGO_PATH.slice(cut);

/** The mark as drawn in the app: ink square, leaf and dots showing the cream behind. */
const markSvg = (size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${SIDE} ${SIDE}">
    <rect x="2" y="2" width="${SIDE - 4}" height="${SIDE - 4}" rx="17" fill="${CREAM}"/>
    <path d="${LOGO_PATH}" fill="${INK}"/>
  </svg>`;

/** Full-bleed ink with a cream leaf, scaled to `scale` of the side so the platform's mask can't clip it. */
const bleedSvg = (size, scale) => {
  const offset = (SIDE * (1 - scale)) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${SIDE} ${SIDE}">
    <rect width="${SIDE}" height="${SIDE}" fill="${INK}"/>
    <path d="${LEAF_AND_DOTS}" fill="${CREAM}" transform="translate(${offset} ${offset}) scale(${scale})"/>
  </svg>`;
};

const out = async (svg, file) => {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  await sharp(Buffer.from(svg)).png().toFile(target);
  console.log("wrote", file);
};

await out(markSvg(192), "public/icons/icon-192.png");
await out(markSvg(512), "public/icons/icon-512.png");
await out(bleedSvg(512, 0.62), "public/icons/icon-maskable-512.png");
await out(bleedSvg(180, 0.74), "src/app/apple-icon.png");
