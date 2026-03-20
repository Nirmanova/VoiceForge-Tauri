import pngToIco from "png-to-ico";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const buildDir = path.join(root, "build");
const pngPath = path.join(buildDir, "icon.png");
const icoPath = path.join(buildDir, "icon.ico");
const sourcePng = path.join(root, "public", "icon-512.png");

async function main() {
  if (!fs.existsSync(buildDir)) fs.mkdirSync(buildDir, { recursive: true });
  if (!fs.existsSync(sourcePng)) {
    console.error("public/icon-512.png not found.");
    process.exit(1);
  }
  fs.copyFileSync(sourcePng, pngPath);
  console.log("Copied public/icon-512.png to build/icon.png");
  const buf = await pngToIco(pngPath);
  fs.writeFileSync(icoPath, buf);
  console.log("Created build/icon.ico");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
