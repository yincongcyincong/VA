import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { actions, facePresets } from './actions.js';
import { danceMotion } from './dance-motion.js';
import { disposeModel, loadModel } from './model-loaders.js';
import { blendMouthMotion, createSpeechMotion, smoothMouthWeight } from './speech-motion.js';
import { armBindDrop, createHandGestures, handTiming } from './hand-gestures.js';
import { createFootwork } from './footwork.js';
import { createAnimationTimeline } from './animation-timeline.js';
import { compileAnimation } from './motion-rig.js';

const smooth = value => {
  const t = THREE.MathUtils.clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};

function visibleBounds(mesh) {
  const bounds = new THREE.Box3();
  const vertex = new THREE.Vector3();
  const { groups, index, attributes } = mesh.geometry;
  for (const group of groups) {
    if (!mesh.material[group.materialIndex].visible) continue;
    for (let i = group.start; i < group.start + group.count; i++) {
      bounds.expandByPoint(vertex.fromBufferAttribute(attributes.position, index.getX(i)));
    }
  }
  return bounds;
}

const idleDefaults = { motion: 'idle', seconds: 0, face: {}, animation: actions.idle.animation };
const hasMotionTracks = animation => Boolean(animation?.body || animation?.signals || animation?.dance || animation?.hand);
const deepSeekOutfits = new Set([
  'DeepSeek — Rainbow Tide Swimwear', 'DeepSeek — Pearl Lace',
  'DeepSeek - Rainbow Tide Reference V2 Windows', 'DeepSeek - Pearl Lace Reference V2 Windows',
]);
const weightFor = (map, name) => map && Object.hasOwn(map, name) ? map[name] : undefined;
const pmxSpeech = ['まばたき', 'あ', 'お'];
const pmxSmiles = ['にやり', '笑い', '喜び'];
const basicPmxMorphs = new Set([...pmxSpeech, ...Object.values(facePresets).flatMap(face => Object.keys(face.pmx ?? {}))]);
const humanoid = {
  head: 'head', chest: 'chest', torso: 'spine', hips: 'hips', rightArm: 'rightUpperArm', leftArm: 'leftUpperArm',
  rightElbow: 'rightLowerArm', leftElbow: 'leftLowerArm', rightWrist: 'rightHand', leftWrist: 'leftHand',
  rightLeg: 'rightUpperLeg', leftLeg: 'leftUpperLeg', rightKnee: 'rightLowerLeg', leftKnee: 'leftLowerLeg',
  rightFoot: 'rightFoot', leftFoot: 'leftFoot',
};

export async function loadAvatar(stage, model) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  // Oversample the bundled VRM on standard-density displays, where thin edges are most visible.
  renderer.setPixelRatio(model.builtIn && model.format === 'vrm' ? 2 : Math.min(devicePixelRatio, 1.7));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 240);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minPolarAngle = 0.8;
  controls.maxPolarAngle = 1.82;
  controls.minDistance = 13;
  controls.maxDistance = 100;
  scene.add(new THREE.HemisphereLight(0xfff1db, 0xb5a5ce, 1.15));
  const key = new THREE.DirectionalLight(0xfff2da, 1.05);
  key.position.set(5, 16, 18);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffb693, 0.65);
  rim.position.set(-7, 16, -10);
  scene.add(rim);

  let asset;
  let modelRoot;
  const pmx = model.format === 'pmx';
  const bounds = new THREE.Box3();
  try {
    asset = await loadModel(model, renderer);
    let visible = false;
    asset.object.traverse(node => { if (node.isMesh && node.visible) visible = true; });
    bounds.copy(pmx ? visibleBounds(asset.object) : new THREE.Box3().setFromObject(asset.object));
    const size = bounds.getSize(new THREE.Vector3());
    if (!visible || bounds.isEmpty() || !Number.isFinite(size.lengthSq()) || !size.lengthSq()) {
      throw new Error('模型没有可显示的网格。');
    }
    if (pmx) {
      modelRoot = asset.object;
      scene.add(modelRoot);
    }
    else {
      const center = bounds.getCenter(new THREE.Vector3());
      const factor = 22 / Math.max(size.x, size.y, size.z);
      const wrapper = new THREE.Group();
      wrapper.position.set(-center.x * factor, -bounds.min.y * factor, -center.z * factor);
      wrapper.scale.setScalar(factor);
      wrapper.add(asset.object);
      scene.add(wrapper);
      bounds.setFromObject(wrapper);
      modelRoot = wrapper;
    }
  } catch (error) {
    if (asset) disposeModel(asset.object);
    controls.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    throw error;
  }
  const { object: mesh, textureWarning, clips, vrm, pmxMorphs, vrmExpressions, skirtMotion } = asset;
  const origin = modelRoot.position.clone();
  const coverAvatar = model.builtIn && vrm?.meta?.name === 'VA 封面角色';
  if (coverAvatar) camera.fov = 22;
  const portraitModel = pmx || Boolean(vrm);
  const head = vrm?.humanoid?.getNormalizedBoneNode('head');
  const chest = vrm?.humanoid?.getNormalizedBoneNode('chest') ?? vrm?.humanoid?.getNormalizedBoneNode('spine');
  const expressionManager = vrm?.expressionManager;
  const vrmMorphs = (expressionManager?.expressions ?? []).map(expression => expression.expressionName).filter(name => {
    if (!vrmExpressions) return true;
    const expression = vrmExpressions[name];
    return expression?.morphTargetBinds?.length || expression?.materialColorBinds?.length ||
      expression?.textureTransformBinds?.length;
  });
  const vrmMouthSync = vrmExpressions
    ? ['aa', 'ih', 'ou', 'ee', 'oh'].some(name => vrmExpressions[name]?.morphTargetBinds?.length)
    : vrmMorphs.includes('aa');
  const mixer = clips.length ? new THREE.AnimationMixer(mesh) : undefined;
  const defaultClip = clips.find(clip => /idle|stand|survey/i.test(clip.name)) ?? clips[0];
  let clipPlaying;
  let clipLength;
  function playClip(clip, seconds) {
    if (clipPlaying === clip && clip === defaultClip && !seconds && !clipLength) return;
    if (clipPlaying) mixer.clipAction(clipPlaying).stop();
    clipPlaying = clip;
    clipLength = seconds;
    if (!clip) return;
    const player = mixer.clipAction(clip).reset();
    player.clampWhenFinished = Boolean(seconds);
    if (seconds) player.setLoop(THREE.LoopOnce, 1).setDuration(seconds);
    else player.setLoop(THREE.LoopRepeat, Infinity).setEffectiveTimeScale(1);
    player.play();
  }
  playClip(defaultClip);
  const height = bounds.max.y - bounds.min.y;
  let portrait = false;
  function frame(targetCamera, closeup, portraitSpan = 0.56) {
    const aspect = targetCamera.aspect;
    const portraitView = closeup && portraitModel;
    const targetY = bounds.min.y + height * (portraitView ? 0.78 : 0.50);
    const width = bounds.max.x - bounds.min.x;
    const span = pmx
      ? height * (portraitView ? Math.max(portraitSpan, 0.41 / aspect) : Math.max(1.12, 0.79 / aspect))
      : portraitView ? Math.max(height * portraitSpan, width * 0.72 / aspect)
        : Math.max(height * 1.14, width * 1.14 / aspect);
    const depth = pmx ? 0 : (bounds.max.z - bounds.min.z) * 0.6;
    const distance = Math.max(2, span / (2 * Math.tan(THREE.MathUtils.degToRad(targetCamera.fov / 2))) + depth);
    const offset = coverAvatar ? 0 : distance;
    targetCamera.position.set(offset * 0.075, targetY + offset * 0.025, distance);
    targetCamera.lookAt(0, targetY, 0);
    targetCamera.updateProjectionMatrix();
    return targetY;
  }

  function view() {
    controls.target.set(0, frame(camera, portrait), 0);
    controls.update();
  }

  let sized = false;
  function resizeStage() {
    const { clientWidth, clientHeight } = stage;
    if (!clientWidth || !clientHeight) return;
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight, false);
    if (!sized) view();
    sized = true;
  }
  const resize = new ResizeObserver(resizeStage);
  resizeStage();

  const pmxBones = {
    head: '頭', chest: '上半身2', torso: '上半身', hips: '下半身', rightArm: '右腕',
    leftArm: '左腕', rightElbow: '右ひじ', rightWrist: '右手首', leftElbow: '左ひじ',
    leftWrist: '左手首', rightLeg: '右足D', leftLeg: '左足D',
    rightKnee: '右ひざD', leftKnee: '左ひざD',
    rightFoot: '右足首D', leftFoot: '左足首D',
  };
  const rig = Object.fromEntries(Object.entries(pmxBones).map(([key, name]) => [key, pmx
    ? mesh.skeleton?.getBoneByName(name) ?? mesh.skeleton?.getBoneByName(name.replace(/D$/u, ''))
    : vrm?.humanoid?.getNormalizedBoneNode(humanoid[key])]));
  if (vrm) {
    for (const side of ['right', 'left']) rig[side + 'Shoulder'] = vrm.humanoid.getNormalizedBoneNode(side + 'Shoulder');
  }
  const windowsDance = model.platform === 'win32' ? await import('./windows-dance-motion.js') : undefined;
  const windowsMotion = windowsDance ? await import('./windows-motion.js') : undefined;
  let motionProfiles = model.motionProfiles;
  const windowsParameters = () => windowsMotion.windowsMotionForModel(
    plan.parameters ?? motionProfiles?.[plan.motion] ?? motionProfiles?.idle, vrm?.meta?.name);
  const footwork = windowsDance ? windowsDance.createWindowsFootwork(rig, modelRoot) : createFootwork(rig, modelRoot);
  const supportedArmRig = Boolean(vrm && rig.leftArm && rig.rightArm);
  const macVrm = model.platform === 'darwin' && Boolean(vrm);
  const useGroundedFootwork = Boolean(windowsDance || macVrm);
  const stabilizeWrists = macVrm && deepSeekOutfits.has(vrm.meta?.name);
  const macDance = macVrm && footwork ? await import('./grounded-dance-motion.js') : undefined;
  const sampleDance = macDance?.groundedDanceMotion ?? danceMotion;
  const relaxWindowsArms = windowsDance && supportedArmRig
    ? (await import('./windows-relaxed-arms.js')).createWindowsRelaxedArms(rig, modelRoot) : undefined;
  const relaxMacArms = macVrm && supportedArmRig
    ? (await import('./relaxed-arms.js')).createRelaxedArms(rig, modelRoot) : undefined;
  const relaxArms = relaxWindowsArms ?? relaxMacArms;
  const windowsOutfit = windowsDance && vrm
    ? (await import('./windows-deepseek-outfits.js')).createWindowsDeepSeekOutfits(vrm, rig, modelRoot) : undefined;
  const proceduralIdle = supportedArmRig && !defaultClip;
  const rightBindDrop = vrm ? armBindDrop(rig.rightArm, rig.rightElbow) : 0;
  const leftBindDrop = vrm ? armBindDrop(rig.leftArm, rig.leftElbow) : 0;
  const fingerNames = { middle: '中指', index: '人指', ring: '薬指', little: '小指' };
  const findFinger = (side, finger, segment = 'Proximal') => {
    if (!pmx) return vrm?.humanoid?.getNormalizedBoneNode(side + finger[0].toUpperCase() + finger.slice(1) + segment);
    const name = (side === 'right' ? '右' : '左') + fingerNames[finger];
    return segment === 'Intermediate'
      ? mesh.skeleton?.getBoneByName(name + '２') ?? mesh.skeleton?.getBoneByName(name + '2')
      : mesh.skeleton?.getBoneByName(name + '１') ?? mesh.skeleton?.getBoneByName(name + '1');
  };
  const handGestures = windowsMotion ? undefined : createHandGestures(rig, modelRoot, findFinger);
  const windowsHands = windowsMotion
    ? (await import('./windows-hand-gestures.js')).createWindowsHandGestures(rig, modelRoot, findFinger) : undefined;
  const bones = new Map();
  const genericMorphs = new Map();
  mesh.traverse(node => {
    if (node.isBone && node.name) bones.set(node.name, node);
    if (pmx || vrm) return;
    for (const [name, index] of Object.entries(node.morphTargetDictionary ?? {})) {
      if (!genericMorphs.has(name)) genericMorphs.set(name, []);
      genericMorphs.get(name).push({ values: node.morphTargetInfluences, index, base: node.morphTargetInfluences[index] });
    }
  });
  for (const [key, bone] of Object.entries(rig)) {
    if (bone) bones.set(key, bone);
  }
  for (const [key, { node }] of Object.entries(vrm?.humanoid?.normalizedHumanBones ?? {})) {
    if (node && !bones.has(key)) bones.set(key, node);
  }
  function setPmxTargets(names = []) {
    if (!pmxMorphs) return;
    const needed = [...new Set([...basicPmxMorphs, ...names])].filter(name => pmxMorphs.has(name));
    if (needed.length === mesh.geometry.morphAttributes.position?.length &&
        needed.every(name => Object.hasOwn(mesh.morphTargetDictionary ?? {}, name))) return;
    const old = new Map(Object.entries(mesh.morphTargetDictionary ?? {}).map(([name, index]) =>
      [name, mesh.morphTargetInfluences[index]]));
    mesh.geometry.dispose();
    mesh.geometry.morphAttributes.position = needed.map(name => pmxMorphs.get(name));
    mesh.morphTargetDictionary = {};
    mesh.morphTargetInfluences = [];
    mesh.updateMorphTargets();
    for (const [name, index] of Object.entries(mesh.morphTargetDictionary)) {
      mesh.morphTargetInfluences[index] = old.get(name) ?? 0;
    }
  }
  setPmxTargets();
  const morph = (name, target, fade, dt) => {
    const index = mesh.morphTargetDictionary?.[name];
    if (index !== undefined) {
      const weights = mesh.morphTargetInfluences;
      weights[index] = name === 'あ' || name === 'お' ? smoothMouthWeight(weights[index], target, dt)
        : THREE.MathUtils.lerp(weights[index], target, fade);
    }
  };

  let idle = idleDefaults;
  let plan = idle;
  let sampleRig = compileAnimation(idle.animation);
  let idleMotion = false;
  let motionTransition;
  let lastCustomPose = new Map();
  let lastTimelineRoot;
  let animationTimeline;
  function restoreCustomPose() {
    for (const [bone, rotation] of lastCustomPose) bone.rotation.copy(rotation);
    lastCustomPose.clear();
    if (lastTimelineRoot) {
      modelRoot.position.copy(lastTimelineRoot.position);
      modelRoot.rotation.y = lastTimelineRoot.yaw;
      lastTimelineRoot = undefined;
    }
  }
  function rememberCustomBone(bone) {
    if (!lastCustomPose.has(bone)) lastCustomPose.set(bone, bone.rotation.clone());
  }
  const vrmRest = new Map(Object.values(rig).filter(Boolean).map(bone => [bone, bone.rotation.clone()]));
  const restArms = ['right', 'left'].flatMap(side => ['Shoulder', 'Arm', 'Elbow', 'Wrist']
    .map(joint => rig[side + joint])).filter(Boolean);
  let pmxHipsAnimated = false;
  let pmxFeetAnimated = false;
  const affectedMorphs = new Set();
  const affectedVrm = new Set();
  let procedural = false;
  const rotate = (key, x, y, z) => {
    if (!pmx && !procedural) return;
    const bone = rig[key] ?? bones.get(key);
    if (!bone) return;
    if (!rig[key]) rememberCustomBone(bone);
    bone.rotation.set(x, y, z);
  };
  let startedAt = 0;
  let speech;
  let speechGesture;
  let previousTime = performance.now() / 1000;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const neutralSpeech = createSpeechMotion('', 'natural', 0);
  function blendFromCurrentPose() {
    const yaw = modelRoot.rotation.y;
    const angleToFront = Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw)));
    motionTransition = {
      start: performance.now() / 1000, duration: windowsMotion
        ? Math.max(windowsParameters().transition.seconds, angleToFront * windowsParameters().transition.secondsPerRadian)
        : Math.max(.24, angleToFront * .4),
      position: modelRoot.position.clone(), yaw,
      rotations: [...vrmRest.keys()].map(bone => [bone, bone.quaternion.clone()]),
    };
  }
  function trackFace(face) {
    setPmxTargets(Object.keys(face?.pmx ?? {}));
    for (const name of Object.keys(face?.morphs ?? {})) affectedMorphs.add(name);
    for (const name of Object.keys(face?.vrm ?? {})) affectedVrm.add(name);
  }
  function setIdle(next = idleDefaults) {
    const wasIdle = plan === idle;
    idle = next;
    if (wasIdle) play();
  }
  function play(next = idle) {
    if (next === idle && plan === idle) return;
    // Use the last rendered pose when a gesture is interrupted or the move changes.
    if ((pmx || proceduralIdle) && !plan.clip && !next.clip && !plan.bones && !next.bones) {
      blendFromCurrentPose();
    } else motionTransition = undefined;
    idleMotion = false;
    handGestures?.reset();
    windowsHands?.reset();
    if (procedural && vrm) {
      for (const [bone, rest] of vrmRest) bone.rotation.copy(rest);
    }
    restoreCustomPose();
    plan = next;
    sampleRig = compileAnimation(plan.animation ?? undefined);
    animationTimeline = plan.timeline ? createAnimationTimeline(plan.timeline, bones) : undefined;
    startedAt = performance.now() / 1000;
    const style = windowsMotion ? windowsParameters().speechStyle : next.animation?.speechStyle;
    speechGesture = style && createSpeechMotion('', style, next.seconds, undefined, reducedMotion);
    trackFace(next === idle && speech?.face ? speech.face : next.face);
    const clip = next.clip && clips.find(item => item.name === next.clip);
    if (clip) playClip(clip, next.seconds);
    else if (vrm && (next.motion !== 'idle' || next.timeline || hasMotionTracks(next.animation))) playClip(undefined);
    else if (clipPlaying !== defaultClip || next === idle) playClip(defaultClip);
  }
  function stopIdleMotion() {
    if (idleMotion) play();
  }
  function draw(time, targetCamera = camera) {
    const now = time / 1000;
    const dt = Math.max(0, Math.min(now - previousTime, 0.1));
    previousTime = now;
    let elapsed = Math.max(0, now - startedAt);
    if (plan.seconds && elapsed >= plan.seconds) {
      if (plan === idle) {
        elapsed %= plan.seconds;
        startedAt = now - elapsed;
      } else {
        play();
        elapsed = 0;
      }
    }
    const { motion: action, seconds: length, clip, bones: offsets, timeline, armBase, wristRoll } = plan;
    const face = plan === idle && speech?.face ? speech.face : plan.face ?? {};
    const animation = plan.animation ?? {};
    const duration = windowsMotion ? windowsParameters().seconds : plan.motionSeconds ?? actions[action]?.seconds ?? 0;
    const motionTime = length ? elapsed * (duration || length) / length : 0;
    procedural = Boolean(vrm && !clip && (action !== 'idle' || proceduralIdle || timeline || hasMotionTracks(animation)));
    restoreCustomPose();
    windowsOutfit?.reset();
    mixer?.update(dt);
    if (useGroundedFootwork && (procedural || (windowsMotion && pmx))) {
      // Idle does not otherwise reset the hips or ankles. Reset before
      // blending so each frame interpolates toward rest, not the last frame.
      if (rig.hips) rig.hips.rotation.copy(vrmRest.get(rig.hips));
      footwork?.reset();
    }
    if (procedural) {
      rotate('rightShoulder', 0, 0, 0);
      rotate('leftShoulder', 0, 0, 0);
    }
    const actionStyle = windowsMotion ? windowsParameters().speechStyle : animation.speechStyle;
    const style = actionStyle ?? speech?.style;
    if (speech && (!speech.sample || style !== speech.sampleStyle)) {
      speech.sampleStyle = style;
      speech.sample = createSpeechMotion(speech.text, style, speech.duration, speech.level, reducedMotion);
    }
    const talking = speech ? speech.sample(now - speech.start) : neutralSpeech(0);
    // The mouth can keep moving during a deliberate pose, wave or dance.
    let gesture = (windowsMotion ? action === 'idle' : animation.liveSpeech) || actionStyle
      ? speech ? talking : speechGesture?.(elapsed) ?? neutralSpeech(0) : neutralSpeech(0);
    if (windowsMotion && (action === 'idle' || actionStyle)) {
      gesture = windowsMotion.sampleWindowsSpeech(windowsParameters(), style,
        speech ? now - speech.start : elapsed, speech ? speech.duration : length, reducedMotion);
    }
    const progress = length ? elapsed / length : 0;
    const [entry, exit] = animation.blend ?? [.38, .45];
    const restingArms = !clip && armBase === 'idle';
    let strength, laugh, chuckle, feet, outfitFeet;
    if (!windowsMotion) {
      const blend = (remaining, window) => window ? smooth(remaining / window) : 1;
      strength = length ? blend(elapsed, Math.min(entry, length / 3)) *
        blend(length - elapsed, Math.min(exit, length / 3)) : 0;
      const standing = animation.standing ? 1 : 1 - strength;
      const armRest = (supportedArmRig ? .65 * (1 - strength * (animation.armOpening ?? 0)) : 0) + .30 * standing;
      const breathing = reducedMotion ? 0 : Math.sin(now * 1.65) * 0.017;
      const thinking = actionStyle === 'thoughtful' ? Math.max(0, gesture.tilt) : 0;
      const dance = sampleDance(action, motionTime, strength, animation.strideScale ?? 1, footwork?.stance, animation, duration || length);
      const { sway, pulse, rightStep, leftStep, rightLift, leftLift } = dance;
      const timing = handTiming(animation.hand, motionTime, duration || length);
      const sampledRig = sampleRig.sample({
        ...timing, elapsed: motionTime, progress, strength, standing, armRest, armForward: .19 * standing,
        breathing, thinking, sway, pulse, rightStep, leftStep, rightLift, leftLift, danceYaw: dance.yaw,
        rightBindDrop, leftBindDrop, gesture_lean: gesture.lean, gesture_hand: gesture.hand,
        gesture_oppositeHand: gesture.oppositeHand, gesture_tilt: gesture.tilt, gesture_pitch: gesture.pitch,
      }, rotate);
      ({ laugh, chuckle } = sampledRig);
      feet = footwork && (pmx || procedural) ? dance.feet : undefined;
      const weightShift = feet ? feet.shift * footwork.legLength : 0;
      const kneeBend = feet ? feet.sink * footwork.legLength : 0;
      const forwardShift = feet ? feet.advance * footwork.legLength : 0;
      if (pmx || vrm) {
        modelRoot.position.set(origin.x + (feet ? weightShift : dance.x),
          origin.y + (feet ? -kneeBend : dance.y),
          origin.z + forwardShift);
        modelRoot.rotation.y = sampledRig.yaw;
      }
      if ((dance.offsets?.hips || pmxHipsAnimated) && rig.hips) rig.hips.rotation.copy(vrmRest.get(rig.hips));
      pmxHipsAnimated = Boolean(pmx && dance.offsets?.hips);
      if ((pmx || procedural) && dance.offsets) {
        for (const [joint, [pitch, yaw, roll]] of Object.entries(dance.offsets)) {
          const bone = rig[joint] ?? bones.get(joint);
          if (!bone) continue;
          if (!rig[joint]) rememberCustomBone(bone);
          const { rotation } = bone;
          rotation.set(rotation.x + pitch, rotation.y + yaw, rotation.z + roll);
        }
      }
      outfitFeet = procedural && !offsets && animation.outfitStance ? windowsOutfit?.stance() : undefined;
      if (restingArms) {
        rotate('rightArm', -.25, 0, 1.37 - rightBindDrop);
        rotate('leftArm', -.26, 0, -1.37 + leftBindDrop);
        rotate('rightElbow', .03, .16, 0);
        rotate('leftElbow', 0, -.13, 0);
        rotate('rightWrist', 0, 0, 0);
        rotate('leftWrist', 0, 0, 0);
        relaxArms?.('idle');
      } else if (procedural) {
        if (animation.bindArms && !speech) {
          for (const bone of restArms) bone.rotation.copy(vrmRest.get(bone));
        } else if (animation.relaxArms) relaxArms?.('idle', animation.relaxArms !== 'always' && Boolean(speech));
      }
    } else {
      const sample = windowsMotion.sampleWindowsMotion(windowsParameters(), elapsed, length, {
        now, armRig: Number(supportedArmRig), rightBindDrop, leftBindDrop,
        breathingEnabled: Number(!reducedMotion), gesturePitch: gesture.pitch, gestureTilt: gesture.tilt,
        gestureLean: gesture.lean, gestureHand: gesture.hand, gestureOppositeHand: gesture.oppositeHand,
      });
      strength = sample.strength;
      laugh = sample.inputs.laugh; chuckle = sample.inputs.chuckle;
      for (const [joint, [x, y, z]] of Object.entries(sample.rotations)) rotate(joint, x, y, z);
      feet = footwork && (pmx || procedural) && sample.profile.feet
        ? windowsMotion.sampleWindowsFeet(sample.profile.feet, sample.inputs.progress, strength,
          model.builtIn && Object.hasOwn(sample.profile.feet.modelStride, vrm?.meta?.name)
            ? sample.profile.feet.modelStride[vrm.meta.name] : 1, footwork.stance) : undefined;
      if (pmx || vrm) {
        modelRoot.position.set(origin.x + (feet ? feet.shift * footwork.legLength : sample.position[0]),
          origin.y + (feet ? -feet.sink * footwork.legLength : sample.position[1]),
          origin.z + (feet ? feet.advance * footwork.legLength : sample.position[2]));
        modelRoot.rotation.y = sample.yaw;
      }
      if (procedural && !speech && sample.profile.relaxedArms) {
        relaxWindowsArms?.(action, false, sample.profile.relaxedArms);
      }
      if (procedural && !offsets && sample.profile.posture && footwork) {
        const posture = sample.profile.posture;
        modelRoot.rotation.y += posture.yaw;
        modelRoot.position.add(new THREE.Vector3(...posture.position).multiplyScalar(footwork.legLength));
        for (const [joint, axes] of Object.entries(posture.rotations)) {
          const rotation = rig[joint]?.rotation;
          if (rotation) rotation.set(rotation.x + axes[0], rotation.y + axes[1], rotation.z + axes[2]);
        }
        feet ??= posture.feet;
      }
      if (restingArms) {
        const idleParameters = windowsMotion.windowsMotionForModel(motionProfiles.idle, vrm?.meta?.name);
        const idlePose = windowsMotion.sampleWindowsMotion(idleParameters, 0, 0, {
          armRig: Number(supportedArmRig), rightBindDrop, leftBindDrop,
        });
        for (const side of ['right', 'left']) {
          for (const joint of ['Arm', 'Elbow', 'Wrist']) rotate(side + joint, ...idlePose.rotations[side + joint]);
        }
        relaxWindowsArms?.('idle', false, idleParameters.relaxedArms);
      }
    }
    if (motionTransition) {
      const decay = 1 - smooth((now - motionTransition.start) / motionTransition.duration);
      if (decay === 0) motionTransition = undefined;
      else {
        modelRoot.position.lerp(motionTransition.position, decay);
        const turn = motionTransition.yaw - modelRoot.rotation.y;
        motionTransition.yawOffset ??= Math.atan2(Math.sin(turn), Math.cos(turn));
        modelRoot.rotation.y += motionTransition.yawOffset * decay;
        for (const [bone, rotation] of motionTransition.rotations) bone.quaternion.slerp(rotation, decay);
      }
    }
    if (feet) footwork.apply(feet);
    else if (outfitFeet) windowsOutfit.plant(outfitFeet);
    else if (pmxFeetAnimated) footwork.reset();
    pmxFeetAnimated = Boolean(pmx && feet);
    if (!clip && !restingArms) {
      if (windowsHands) windowsHands.apply(windowsParameters().hands, motionTime, strength, progress);
      else handGestures.apply(animation.hand, motionTime, strength, duration || length);
    }
    if (windowsHands && procedural && !offsets && windowsParameters().wristTwist) windowsHands.stabilizeWrists(windowsParameters().wristTwist);
    if (procedural && stabilizeWrists && !offsets) handGestures.stabilizeWrists();

    const fade = 1 - Math.exp(-dt * 19);
    const blinkTime = now % 4.6;
    const blink = Math.max(0, 1 - Math.abs(blinkTime - 0.14) / 0.14);
    const smiling = pmx ? pmxSmiles.some(name => weightFor(face.pmx, name) > 0) : weightFor(face.vrm, 'happy') > 0;
    const mouth = blendMouthMotion(talking, laugh, chuckle, smiling);
    const automaticPmx = { まばたき: reducedMotion || face.pmx?.笑い ? 0 : blink,
      あ: Math.max(0, mouth.open * .96 - mouth.round * .34), お: mouth.round * .52 + mouth.open * .09 };
    if (pmx) {
      for (const name of Object.keys(mesh.morphTargetDictionary ?? {})) {
        const weight = (weightFor(face.pmx, name) ?? 0) * (pmxSmiles.includes(name) ? mouth.smile : 1);
        morph(name, Math.max(weight, weightFor(automaticPmx, name) ?? 0), fade, dt);
      }
    }
    if (vrm) {
      if (!procedural && !clip) {
        head?.rotation.set(gesture.pitch, 0, gesture.tilt);
        if (chest && !mixer) chest.rotation.set(gesture.lean, gesture.hand * .12, -gesture.tilt * .3);
      }
      const automatic = { blink: reducedMotion ? 0 : blink,
        aa: Math.max(0, mouth.open * .92 - mouth.round * .3), oh: mouth.round * .5 };
      for (const name of new Set([...Object.keys(automatic), ...affectedVrm])) {
        const expression = expressionManager?.getExpression(name);
        if (!expression) continue;
        const target = weightFor(face.vrm, name);
        const weight = name === 'happy' && !expression.isBinary ? (target ?? 0) * mouth.smile : (target ?? 0);
        const value = Math.max(weight, weightFor(automatic, name) ?? 0);
        const previous = expressionManager.getValue(name) ?? 0;
        const blended = name === 'aa' || name === 'oh' ? smoothMouthWeight(previous, value, dt)
          : THREE.MathUtils.lerp(previous, value, fade);
        expressionManager.setValue(name, blended);
        if (target === undefined && blended < .001) affectedVrm.delete(name);
      }
    }
    if (animationTimeline) {
      const fadeIn = timeline.fadeIn ?? Math.min(entry, length / 3);
      const fadeOut = timeline.fadeOut ?? Math.min(exit, length / 3);
      const weight = (fadeIn ? smooth(elapsed / fadeIn) : 1) *
        (fadeOut ? smooth((length - elapsed) / fadeOut) : 1);
      const offset = animationTimeline.apply(progress, weight, rememberCustomBone);
      if (offset) {
        lastTimelineRoot = { position: modelRoot.position.clone(), yaw: modelRoot.rotation.y };
        modelRoot.position.x += offset.x * height;
        modelRoot.position.y += offset.y * height;
        modelRoot.position.z += offset.z * height;
        modelRoot.rotation.y += THREE.MathUtils.degToRad(offset.w);
      }
    }
    if (!clip && wristRoll && strength) {
      for (const key of ['rightElbow', 'leftElbow', 'rightWrist', 'leftWrist']) {
        if (rig[key]) rememberCustomBone(rig[key]);
      }
      (windowsHands ?? handGestures).stabilizeWrists(strength * wristRoll);
    }
    for (const [name, angles] of Object.entries(offsets ?? {})) {
      const bone = bones.get(name);
      if (!bone) continue;
      rememberCustomBone(bone);
      bone.rotation.x += THREE.MathUtils.degToRad(angles[0]) * strength;
      bone.rotation.y += THREE.MathUtils.degToRad(angles[1]) * strength;
      bone.rotation.z += THREE.MathUtils.degToRad(angles[2]) * strength;
    }
    for (const name of affectedMorphs) {
      const target = weightFor(face.morphs, name);
      const tracks = genericMorphs.get(name) ?? [];
      for (const { values, index, base } of tracks) {
        values[index] = THREE.MathUtils.lerp(values[index], target ?? base, fade);
      }
      if (target === undefined && tracks.every(({ values, index, base }) => Math.abs(values[index] - base) < .001)) {
        affectedMorphs.delete(name);
      }
    }
    skirtMotion?.(dt, procedural);
    vrm?.update(dt);
    controls.update();
    renderer.render(scene, targetCamera);
  }
  function dispose() {
    renderer.setAnimationLoop(null);
    resize.disconnect();
    controls.dispose();
    mixer?.stopAllAction();
    disposeModel(mesh);
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }
  try {
    const size = 128;
    const probe = new THREE.WebGLRenderTarget(size, size);
    try {
      const targetCamera = camera.clone();
      targetCamera.aspect = 1;
      frame(targetCamera, false);
      renderer.setRenderTarget(probe);
      draw(performance.now(), targetCamera);
      const pixels = new Uint8Array(size * size * 4);
      renderer.readRenderTargetPixels(probe, 0, 0, size, size, pixels);
      if (!pixels.some((value, index) => index % 4 === 3 && value > 16)) {
        throw new Error('没有渲染出可见的模型。');
      }
    } finally {
      renderer.setRenderTarget(null);
      probe.dispose();
    }
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    textureWarning,
    ...(windowsMotion ? { setWindowsMotionProfiles(profiles) { motionProfiles = profiles; } } : {}),
    media: {
      modelKey: (model.builtIn ? 'builtin:' : '') + (vrm?.meta?.name ?? vrm?.meta?.title ?? model.name),
      mode: pmx ? 'pmx' : vrm ? 'vrm' : clips.length ? 'clips' : 'static',
      animationCount: clips.length,
      clips: clips.filter(clip => clip.name && clip.duration > 0).slice(0, 256).map(clip => clip.name),
      bones: [...bones.keys()].slice(0, 1024),
      morphs: [...(pmxMorphs?.keys() ?? (vrm ? vrmMorphs : genericMorphs.keys()))].slice(0, 512),
      footwork: Boolean(footwork),
      groundedFootwork: useGroundedFootwork,
      motions: Object.entries(actions).filter(([, { animation }]) =>
        animation.requires.every(name => bones.has(name)) &&
        (!(animation.requiresFootwork || (useGroundedFootwork && animation.dance?.ground)) || footwork))
        .map(([id]) => id),
      mouthSync: pmx ? Object.hasOwn(mesh.morphTargetDictionary ?? {}, 'あ') : vrmMouthSync,
    },
    mount() {
      stage.prepend(renderer.domElement);
      resizeStage();
      resize.observe(stage);
      draw(performance.now());
      renderer.setAnimationLoop(time => draw(time));
    },
    play,
    setIdle,
    playIdleMotion(next) {
      if (plan !== idle || speech || reducedMotion) return false;
      play(next);
      idleMotion = true;
      return true;
    },
    stopIdleMotion,
    speak(text, style, durationMs, audioLevel, face) {
      stopIdleMotion();
      speech = { start: performance.now() / 1000, text, style, duration: durationMs / 1000, level: audioLevel, face };
      if (plan === idle && face) trackFace(face);
    },
    stopSpeaking() {
      if (speech && (pmx || proceduralIdle) && !plan.clip && !plan.bones &&
          (plan.motion === 'idle' || plan.animation?.speechStyle)) blendFromCurrentPose();
      if (plan === idle && speech?.face) trackFace(idle.face);
      speech = undefined;
    },
    showPortrait(closeup) {
      portrait = closeup;
      view();
    },
    dispose,
    hits(clientX, clientY) {
      const canvas = renderer.domElement;
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor((clientX - rect.left) / rect.width * canvas.width);
      const y = canvas.height - 1 - Math.floor((clientY - rect.top) / rect.height * canvas.height);
      if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return false;
      draw(performance.now());
      const gl = renderer.getContext();
      const pixel = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return pixel[3] > 16;
    },
    capture(selfie = false) {
      if (!selfie) {
        draw(performance.now());
        return renderer.domElement.toDataURL('image/png');
      }
      const size = renderer.getSize(new THREE.Vector2());
      const ratio = renderer.getPixelRatio();
      const snapshot = camera.clone();
      snapshot.aspect = 780 / 1040;
      frame(snapshot, true, 0.70);
      renderer.setPixelRatio(1);
      renderer.setSize(780, 1040, false);
      try {
        draw(performance.now(), snapshot);
        return renderer.domElement.toDataURL('image/png');
      } finally {
        renderer.setPixelRatio(ratio);
        renderer.setSize(size.x, size.y, false);
        draw(performance.now());
      }
    },
  };
}
