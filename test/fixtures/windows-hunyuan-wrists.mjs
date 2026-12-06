import assert from 'node:assert/strict';
import { app, BrowserWindow, protocol } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , root, profile] = process.argv;
const { windowsMotionParameters } = await import(pathToFileURL(join(root, 'desktop/windows-motion-config.js')).href);
const motionTemplate = JSON.parse(await readFile(join(root, 'config/windows-motion.json'), 'utf8'));
const motionProfiles = Object.fromEntries(Object.keys(motionTemplate.motions).map(id => [id, windowsMotionParameters(id)]));
app.setPath('userData', profile);
protocol.registerSchemesAsPrivileged([{ scheme: 'va-wrists', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }]);
const html = `<!doctype html><style>#stage{width:320px;height:480px}</style>
<script type="importmap">{"imports":{"three":"/three/three.module.js","three/addons/":"/three/addons/"}}</script>
<div id="stage"></div><script type="module">
import {loadAvatar} from '/avatar.js';import {Quaternion,Vector3} from 'three';
const motionProfiles = ${JSON.stringify(motionProfiles)};
window.clock=10000;Object.defineProperty(performance,'now',{value:()=>window.clock});
window.verify=async name=>{
 const avatar=await loadAvatar(document.getElementById('stage'),{url:'/models/'+name+'.vrm',format:'vrm',builtIn:false,platform:'win32',motionProfiles});
 const d=avatar.diagnostic;d.renderer.setAnimationLoop(null);
 if(!d.windowsHands)throw Error('V3 wrist controller is missing');
 const draw=seconds=>{window.clock+=seconds*1000;d.draw(window.clock);};
 const fingers={};
 d.vrm.scene.traverse(bone=>{
   for(const side of ['right','left']){
     if(bone.name.toLowerCase().endsWith(side+'handmiddle1')) fingers[side]=bone;
   }
 });
 let maxStretchWristBend=0;
 const stretchHeight={};
 const head=d.vrm.humanoid.getRawBoneNode('head');
 avatar.play({motion:'idle-stretch',seconds:3.6,face:{}});
 for(let frame=1;frame<24;frame++){
   draw(.15);
   for(const side of ['right','left']){
     const wrist=d.vrm.humanoid.getRawBoneNode(side+'Hand').getWorldPosition(new Vector3());
     const elbow=d.vrm.humanoid.getRawBoneNode(side+'LowerArm').getWorldPosition(new Vector3());
     const middle=fingers[side].getWorldPosition(new Vector3());
     maxStretchWristBend=Math.max(maxStretchWristBend,wrist.clone().sub(elbow).angleTo(middle.sub(wrist)));
     if(frame===12)stretchHeight[side]=wrist.y-head.getWorldPosition(new Vector3()).y;
   }
 }
 avatar.play();draw(.6);
 let calls=0,maxPositionError=0,maxFacingError=0;
 const stabilize=d.windowsHands.stabilizeWrists;
 d.windowsHands.stabilizeWrists=amount=>{
   const before=['right','left'].map(side=>({hand:d.rig[side+'Wrist'],
     position:d.rig[side+'Wrist'].getWorldPosition(new Vector3()),
     facing:d.rig[side+'Wrist'].getWorldQuaternion(new Quaternion())}));
   stabilize(amount);calls++;
   for(const {hand,position,facing} of before){
     maxPositionError=Math.max(maxPositionError,hand.getWorldPosition(new Vector3()).distanceTo(position));
     maxFacingError=Math.max(maxFacingError,hand.getWorldQuaternion(new Quaternion()).angleTo(facing));
   }
 };
 avatar.play({motion:'wave',seconds:3,face:{}});draw(.6);draw(.3);
 const ordinaryCalls=calls;
 avatar.play({motion:'wave',seconds:3,face:{},bones:{rightWrist:[10,20,30]}});draw(.6);draw(.3);
 const customCalls=calls-ordinaryCalls;
 avatar.play();draw(.8);draw(.3);
 const result={name,textureWarning:avatar.textureWarning,ordinaryCalls,customCalls,resumedCalls:calls-ordinaryCalls,
   maxPositionError,maxFacingError,maxStretchWristBend,stretchHeight};
 avatar.dispose();return result;
};window.ready=true;</script>`;

void app.whenReady().then(async () => {
  protocol.handle('va-wrists', async request => {
    const path = decodeURIComponent(new URL(request.url).pathname.slice(1));
    if (path.includes('..') || path.includes('\\')) return new Response(null, { status: 404 });
    if (!path) return new Response(html, { headers: { 'Content-Type': 'text/html' } });
    const name = /^models\/(swimwear|pearl-lace)\.vrm$/.exec(path)?.[1];
    const file = name ? root.endsWith('.asar')
      ? join(root, 'assets/models/ai-girls', name === 'swimwear' ? '13_DeepSeek泳装混元_V3' : '14_DeepSeek珍珠白蕾丝内衣混元_V3', 'model.vrm')
      : join(root, 'assets/optional-models/deepseek-hunyuan-v3',
        name === 'swimwear' ? 'DeepSeek-Swimwear-Hunyuan-V3.vrm' : 'DeepSeek-Pearl-Lace-Hunyuan-V3.vrm')
      : path === 'three/three.module.js' ? join(root, 'node_modules/three/build/three.module.js')
      : path.startsWith('three/addons/') ? join(root, 'node_modules/three/examples/jsm', path.slice(13))
      : path === 'vendor/three-vrm.js' ? join(root, 'node_modules/@pixiv/three-vrm/lib/three-vrm.module.js')
      : path === 'config/action-presets.json' || path.startsWith('config/model-actions/') ? join(root, path)
      : /^[\w-]+\.js$/u.test(path) ? join(root, 'desktop', path) : undefined;
    if (!file) return new Response(null, { status: 404 });
    try {
      let bytes = await readFile(file);
      if (path === 'avatar.js') {
        const source = bytes.toString().replaceAll('\r\n', '\n');
        const marker = '  return {\n    textureWarning,';
        if (!source.includes(marker)) throw Error('Missing diagnostic injection point');
        bytes = Buffer.from(source.replace(marker,
          '  return {\n    diagnostic: {renderer,rig,draw,windowsHands,vrm},\n    textureWarning,'));
      }
      return new Response(bytes, { headers: { 'Content-Type': name ? 'model/gltf-binary' : path.endsWith('.json') ? 'application/json' : 'text/javascript' } });
    } catch { return new Response(null, { status: 404 }); }
  });
  const window = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, contextIsolation: true, backgroundThrottling: false,
  } });
  try {
    await window.loadURL('va-wrists://desktop/');
    for (let i = 0; i < 100 && !await window.webContents.executeJavaScript('!!window.ready'); i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const report = [];
    for (const name of ['swimwear', 'pearl-lace']) {
      const result = await window.webContents.executeJavaScript(`verify(${JSON.stringify(name)})`);
      report.push(result);
      assert.equal(result.textureWarning, false);
      for (const side of ['right', 'left']) assert.ok(result.stretchHeight[side] > 0, name + ' wrist did not reach above the head');
      assert.ok(result.maxStretchWristBend < Math.PI / 9, name + ' stretched with a bent wrist');
      assert.equal(result.ordinaryCalls, 2);
      assert.equal(result.customCalls, 0);
      assert.equal(result.resumedCalls, 2);
      assert.ok(result.maxPositionError < 1e-6, name + ' wrist moved');
      assert.ok(result.maxFacingError < 1e-6, name + ' palm changed direction');
    }
    await writeFile(join(profile, 'result.json'), JSON.stringify(report));
    console.log('Both V3 models stabilize wrists and preserve custom bone poses.');
    app.exit(0);
  } catch (error) {
    await writeFile(join(profile, 'result.json'), JSON.stringify({ error: error.stack }));
    console.error(error); app.exit(1);
  }
});
