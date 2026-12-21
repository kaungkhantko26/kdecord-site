"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { createHash } = require("node:crypto");
const { Readable } = require("node:stream");
const path = require("node:path");
(async () => {
  const [packageDir, installer, checksum, signature, temp] = process.argv.slice(2);
  const { stageUpdate } = require(path.join(packageDir, "install-update.cjs"));
  const { releaseFiles } = require(path.join(packageDir, "download-update.cjs"));
  const files = releaseFiles("0.2.14", process.platform, process.arch);
  assert(files);
  const checksumText = await fs.readFile(checksum, "utf8");
  const sig = await fs.readFile(signature);
  const digest = checksumText.split(/\s+/)[0];
  const size = (await fs.stat(installer)).size;
  const fixture = await fs.mkdtemp(path.join(temp, "kdecord-native-"));
  const target = path.join(fixture, process.platform === "darwin" ? "Kdecord.app" : "Kdecord");
  const exe = process.platform === "darwin" ? path.join(target, "Contents/MacOS/Electron") : path.join(target, "Kdecord.exe");
  await fs.mkdir(path.dirname(exe), { recursive: true });
  await fs.writeFile(path.join(target, "keep.txt"), "previous application");
  const request = async url => {
    if (url === files.checksum) return new Response(checksumText);
    if (url === files.checksum+".sig") return new Response(sig);
    if (url === files.installer) return new Response(Readable.toWeb(createReadStream(installer)));
    throw new Error("Unexpected request: " + url);
  };
  try {
    const stage = await stageUpdate({app:{getPath:()=>exe},next:{version:"0.2.14",name:files.name,size,digest:"sha256:"+digest},platform:process.platform,arch:process.arch,request});
    assert.strictEqual(stage.target, target);
    assert.strictEqual(await fs.readFile(path.join(target,"keep.txt"),"utf8"), "previous application");
    const pkg = path.join(stage.stage, process.platform === "darwin" ? "Contents/Resources/app/package.json" : "resources/app/package.json");
    assert.strictEqual(JSON.parse(await fs.readFile(pkg,"utf8")).version, "0.2.14");
    console.log("PASS: actual signed native artifact downloaded, extracted and validated without changing installed files.");
  } finally { await fs.rm(fixture, { recursive: true, force: true }); }
})().catch(e=>{ console.error(e); process.exit(1); });