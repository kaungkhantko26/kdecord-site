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
  const files = releaseFiles("0.2.16", process.platform, process.arch);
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
    const stage = await stageUpdate({app:{getPath:()=>exe},next:{version:"0.2.16",name:files.name,size,digest:"sha256:"+digest},platform:process.platform,arch:process.arch,request});
    assert.strictEqual(stage.target, target);
    assert.strictEqual(await fs.readFile(path.join(target,"keep.txt"),"utf8"), "previous application");
    const pkg = path.join(stage.stage, process.platform === "darwin" ? "Contents/Resources/app/package.json" : "resources/app/package.json");
    assert.strictEqual(JSON.parse(await fs.readFile(pkg,"utf8")).version, "0.2.16");
    console.log("PASS: actual signed native artifact downloaded, extracted and validated without changing installed files.");
    if (process.platform === "win32") {
      // The actual native helper executes only a harmless OS utility in this fixture.
      await fs.copyFile(path.join(process.env.SystemRoot,"System32","where.exe"), path.join(stage.stage,"Kdecord.exe"));
      const { spawn } = require("node:child_process");
      const bootstrap=path.join(stage.staging,"bootstrap.ps1");
      await fs.writeFile(bootstrap,`param([int]$ParentPid,[string]$Helper,[string]$Target,[string]$Stage,[string]$Old,[string]$Log)
$ErrorActionPreference='Stop'
function Quote([string]$s) { return '"' + $s + '"' }
$ps=Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
$helperArgs=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',(Quote $Helper),$ParentPid,(Quote $Target),(Quote $Stage),(Quote $Old),(Quote $Log))
'Bootstrap started' | Out-File -FilePath $Log -Append
$p=Start-Process -FilePath $ps -ArgumentList $helperArgs -WorkingDirectory (Split-Path $Helper) -WindowStyle Hidden -PassThru
("Started helper PID " + $p.Id) | Out-File -FilePath $Log -Append
`);
      const code='const {execFile}=require("child_process");const path=require("path");const s=JSON.parse(process.argv[1]);const ps=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");execFile(ps,["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",path.join(s.staging,"bootstrap.ps1"),String(process.pid),s.helper,s.target,s.stage,s.old,s.log],{windowsHide:true},(err,stdout,stderr)=>{if(err){console.error(err,stdout,stderr);process.exit(1)}process.exit(0)});';
      const parent=spawn(process.execPath,["-e",code,JSON.stringify(stage),path.join(packageDir,"install-update.cjs")],{stdio:"inherit",windowsHide:true});
      const parentStatus=await new Promise((resolve,reject)=>{parent.once("exit",resolve);parent.once("error",reject)});
      assert.strictEqual(parentStatus,0);
      let completed=false;
      for(let i=0;i<35;i++){
        await new Promise(r=>setTimeout(r,1000));
        try{
          const installed=JSON.parse(await fs.readFile(path.join(target,"resources/app/package.json"),"utf8"));
          if(installed.version==="0.2.16" && await fs.readFile(path.join(stage.old,"keep.txt"),"utf8")==="previous application"){completed=true;break;}
        }catch{}
      }
      if(!completed)console.error((await fs.readFile(stage.log).catch(()=>Buffer.from("(no helper log)"))).toString("utf16le"));
      assert(completed,"Native Windows updater helper did not replace application and preserve backup after parent exited");
      console.log("PASS: native Windows helper replaced isolated install after parent exited and retained backup.");
    }
  } finally { await fs.rm(fixture, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
})().catch(e=>{ console.error(e); process.exit(1); });