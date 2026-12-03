import assert from 'node:assert/strict';
import { app, BrowserWindow, protocol } from 'electron';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , root, profile] = process.argv;
const { windowsMotionParameters } = await import(pathToFileURL(join(root, 'desktop/windows-motion-config.js')).href);
const motionTemplate = JSON.parse(await readFile(join(root, 'config/windows-motion.json'), 'utf8'));
const motionProfiles = Object.fromEntries(Object.keys(motionTemplate.motions).map(id => [id, windowsMotionParameters(id)]));
app.setPath('userData', profile);
protocol.registerSchemesAsPrivileged([{ scheme: 'va-recovery', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }]);
const html = `<!doctype html><style>#stage{width:300px;height:400px}</style>
<script type="importmap">{"imports":{"three":"/three/three.module.js","three/addons/":"/three/addons/"}}</script>
<div id="stage"></div><script type="module">
import {loadAvatar} from '/avatar.js'; import {actions} from '/actions.js';
const motionProfiles = ${JSON.stringify(motionProfiles)};
window.clock=10000;Object.defineProperty(performance,'now',{value:()=>window.clock});
window.verify=async id=>{
 const avatar=await loadAvatar(document.getElementById('stage'),{url:'/models/'+id+'.vrm',format:'vrm',builtIn:true,platform:'win32',motionProfiles});
 const d=avatar.diagnostic;d.renderer.setAnimationLoop(null);
 const joints=['hips',...['right','left'].flatMap(s=>['Leg','Knee','Foot'].map(p=>s+p))];
 const draw=seconds=>{window.clock+=seconds*1000;d.draw(window.clock);d.modelRoot.updateMatrixWorld(true);};
 draw(.1);const rest=Object.fromEntries(joints.map(j=>[j,d.rig[j].quaternion.clone()]));
 const origin=d.modelRoot.position.clone(),results=[];
 for(const action of ['dance-side','dance-twist','dance-spin'])for(const finish of ['natural','stop']){
   avatar.play({motion:action,seconds:actions[action].seconds,animation:actions[action].animation,face:{}});
   draw(.3);draw(.6);draw(.3);
   if(finish==='stop')avatar.play();else draw(actions[action].seconds-1.2+.01);
   for(let frame=0;frame<12;frame++)draw(.25);
   const angles=Object.fromEntries(joints.map(j=>[j,d.rig[j].quaternion.angleTo(rest[j])]));
   results.push({action,finish,angles,position:d.modelRoot.position.distanceTo(origin)});
 }
 avatar.dispose();return results;
};window.ready=true;</script>`;

void app.whenReady().then(async () => {
  await mkdir(profile, { recursive: true });
  const { repairWindowsModelLegs } = await import(pathToFileURL(join(root, 'desktop/windows-model-bindings.js')).href);
  protocol.handle('va-recovery', async request => {
    const path = decodeURIComponent(new URL(request.url).pathname.slice(1));
    if (!path) return new Response(html, { headers: { 'Content-Type': 'text/html' } });
    const id = /^models\/([\w\u4e00-\u9fff]+)\.vrm$/.exec(path)?.[1];
    const file = id ? join(root, 'assets/models/ai-girls', id, 'model.vrm')
      : path === 'three/three.module.js' ? join(root, 'node_modules/three/build/three.module.js')
      : path.startsWith('three/addons/') ? join(root, 'node_modules/three/examples/jsm', path.slice(13))
      : path === 'vendor/three-vrm.js' ? join(root, 'node_modules/@pixiv/three-vrm/lib/three-vrm.module.js')
      : path.startsWith('config/') ? join(root, path)
      : join(root, 'desktop', path);
    try {
      let bytes = await readFile(file);
      if (id) bytes = repairWindowsModelLegs(bytes);
      if (path === 'avatar.js') bytes = Buffer.from(bytes.toString().replaceAll('\r\n', '\n')
        .replace('  return {\n    textureWarning,', '  return {\n    diagnostic: { renderer, rig, modelRoot, draw },\n    textureWarning,'));
      return new Response(bytes, { headers: { 'Content-Type': id ? 'model/gltf-binary' : path.endsWith('.json') ? 'application/json' : 'text/javascript' } });
    } catch { return new Response(null, { status: 404 }); }
  });
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  try {
    await window.loadURL('va-recovery://desktop/');
    for (let i = 0; i < 100 && !await window.webContents.executeJavaScript('!!window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 50));
    const report = {};
    for (const id of ['05_GLM_V1', '02_Claude_V3', '03_GPT_V2', '04_Gemini_V2', '08_Kimi_V1', '09_MiniMax_V2']) {
      const results = await window.webContents.executeJavaScript(`verify(${JSON.stringify(id)})`);
      report[id] = results;
      for (const result of results) {
        assert.ok(result.position < 1e-6, `${id} ${result.action} ${result.finish}: root position did not recover`);
        for (const [joint, angle] of Object.entries(result.angles)) assert.ok(angle < 1e-6,
          `${id} ${result.action} ${result.finish}: ${joint} retained ${(angle * 180 / Math.PI).toFixed(2)} degrees`);
      }
    }
    await writeFile(join(profile, 'result.json'), JSON.stringify(report));
    console.log('Six models recover hips, knees and ankles after natural completion and manual stop.');
    app.exit(0);
  } catch (error) {
    await writeFile(join(profile, 'result.json'), JSON.stringify({ error: error.stack }));
    console.error(error); app.exit(1);
  }
});
