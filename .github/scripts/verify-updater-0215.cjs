"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { createHash } = require("node:crypto");
const { Readable } = require("node:stream");
const path = require("node:path");
(async () => {
  const [packageDir, installer, checksum, signature, temp] = process.argv.slice(2);
  const { stageUpdate, launchInstaller } = require(path.join(packageDir, "install-update.cjs"));
  const { releaseFiles } = require(path.join(packageDir, "download-update.cjs"));
  const files = releaseFiles("0.2.15", process.platform, process.arch);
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
    const stage = await stageUpdate({app:{getPath:()=>exe},next:{version:"0.2.15",name:files.name,size,digest:"sha256:"+digest},platform:process.platform,arch:process.arch,request});
    assert.strictEqual(stage.target, target);
    assert.strictEqual(await fs.readFile(path.join(target,"keep.txt"),"utf8"), "previous application");
    const pkg = path.join(stage.stage, process.platform === "darwin" ? "Contents/Resources/app/package.json" : "resources/app/package.json");
    assert.strictEqual(JSON.parse(await fs.readFile(pkg,"utf8")).version, "0.2.15");
    console.log("PASS: actual signed native artifact downloaded, extracted and validated without changing installed files.");
    if (process.platform === "win32") {
      // Exercise the actual helper on the isolated fixture. Replace the staged GUI
      // executable with a harmless OS utility so CI does not need an interactive desktop.
      await fs.copyFile(path.join(process.env.SystemRoot,"System32","where.exe"), path.join(stage.stage,"Kdecord.exe"));
      let quit = false, output = "", exited = null;
      const { spawn } = require("node:child_process");
      const parent = spawn(process.execPath,["-e","setTimeout(()=>{},3000)"],{stdio:"ignore",windowsHide:true});
      await new Promise((resolve,reject)=>{parent.once("spawn",resolve);parent.once("error",reject)});
      await launchInstaller({ app:{quit:()=>{quit=true}}, platform:"win32", staged:stage, pid:parent.pid, spawnImpl:(cmd,args,opts)=>{ console.log("Launching helper",cmd,args); const p=spawn(cmd,args,{...opts,detached:false,stdio:["ignore","pipe","pipe"]}); p.stdout.on("data",b=>output+=b);p.stderr.on("data",b=>output+=b);p.on("exit",(code,signal)=>{exited={code,signal};console.log("Helper exited",exited,output);});return p;} });
      assert(quit);
      let completed = false;
      for (let i=0; i<12; i++) {
        await new Promise(r=>setTimeout(r,1000));
        try {
          const installed = JSON.parse(await fs.readFile(path.join(target,"resources/app/package.json"),"utf8"));
          if(installed.version==="0.2.15" && await fs.readFile(path.join(stage.old,"keep.txt"),"utf8")==="previous application"){completed=true;break;}
        } catch {}
        if(exited && exited.code!==0)break;
      }
      if (!completed) {
        console.error("helper diagnostics",exited,output,await fs.readFile(stage.log,"utf8").catch(()=>"(no helper log)"), stage);
        for(const dir of [fixture,target,stage.staging,stage.old,stage.stage]) console.error(dir,await fs.readdir(dir).catch(e=>e.message));
        console.error("installed package",await fs.readFile(path.join(target,"resources/app/package.json"),"utf8").catch(e=>e.message));
        console.error("previous marker",await fs.readFile(path.join(stage.old,"keep.txt"),"utf8").catch(e=>e.message));
      }
      assert(completed, "Windows helper did not replace the isolated install and preserve the previous files");
      console.log("PASS: native Windows helper replaced isolated install and retained backup.");
    }
  } finally { await fs.rm(fixture, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
})().catch(e=>{ console.error(e); process.exit(1); });