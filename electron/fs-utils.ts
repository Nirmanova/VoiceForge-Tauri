import * as fs from "fs";
import * as path from "path";
import { app } from "electron";

export async function readAudioFile(filePath: string): Promise<ArrayBuffer> {
  const buf = await fs.promises.readFile(filePath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

export async function saveAudioFile(
  buffer: Buffer,
  filename: string
): Promise<string> {
  const dir = path.join(app.getPath("userData"), "recordings");
  await fs.promises.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, filename);
  await fs.promises.writeFile(filePath, buffer);
  return filePath;
}
