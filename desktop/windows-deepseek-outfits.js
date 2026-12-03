import { Quaternion, Vector3 } from 'three';
import { aimLimb, worldDirection } from './limb-ik.js';

const outfitNames = new Set(['DeepSeek — Rainbow Tide Swimwear', 'DeepSeek — Pearl Lace']);
const referenceOutfits = new Set([
  'DeepSeek - Rainbow Tide Reference V2 Windows', 'DeepSeek - Pearl Lace Reference V2 Windows',
]);
const resting = new Set(['idle', 'idle-look', 'idle-shift', 'wave', 'nod', 'happy', 'sad', 'laugh',
  'angry', 'kiss', 'pose-heart', 'talk-natural', 'talk-lively', 'talk-thoughtful']);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const gaussian = (value, center, width) => Math.exp(-(((value - center) / width) ** 2));

// Transfer palm roll to the forearm without moving the wrist or changing the
// hand's world orientation. Large hand-only twists collapse linear skin blends.
export function shareWristTwist(lower, hand, rest) {
  const axis = hand.getWorldPosition(new Vector3()).sub(lower.getWorldPosition(new Vector3())).normalize();
  if (axis.lengthSq() < .5) return;
  const goal = hand.getWorldQuaternion(new Quaternion());
  const parent = hand.parent.getWorldQuaternion(new Quaternion());
  const localAxis = axis.clone().applyQuaternion(parent.clone().invert());
  const delta = hand.quaternion.clone().multiply(rest.clone().invert()).normalize();
  if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
  const projected = delta.x * localAxis.x + delta.y * localAxis.y + delta.z * localAxis.z;
  const angle = 2 * Math.atan2(projected, delta.w);
  if (Math.abs(angle) < 1e-5) return;
  const world = new Quaternion().setFromAxisAngle(axis, angle * .8)
    .multiply(lower.getWorldQuaternion(new Quaternion()));
  lower.quaternion.copy(lower.parent.getWorldQuaternion(new Quaternion()).invert().multiply(world));
  lower.updateWorldMatrix(true, true);
  hand.quaternion.copy(hand.parent.getWorldQuaternion(new Quaternion()).invert().multiply(goal));
  hand.updateWorldMatrix(true, true);
}

// Painted skin is unlit. Add broad anatomical tones in bind space so highlights
// and soft knee creases follow the mesh through every pose, including stockings.
export function shadeOutfitLegs(vrm) {
  const point = new Vector3(), normal = new Vector3();
  vrm.scene.updateWorldMatrix(true, true);
  vrm.scene.traverse(mesh => {
    if (!mesh.isSkinnedMesh || !/^(Skin \||White stockings with floral cuffs)/u.test(mesh.material?.name)) return;
    const { position, normal: normals, color, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !normals || !color || !skinIndex || !skinWeight) return;
    const legs = ['right', 'left'].map((side, index) => {
      const bones = ['UpperLeg', 'LowerLeg', 'Foot'].map(part => vrm.humanoid.getRawBoneNode(side + part));
      if (bones.some(bone => !bone)) return;
      const [hip, knee, ankle] = bones.map(bone => mesh.worldToLocal(bone.getWorldPosition(new Vector3())));
      const axis = ankle.clone().sub(hip).normalize();
      const length = hip.distanceTo(knee) + knee.distanceTo(ankle);
      const front = new Vector3(0, 0, 1).transformDirection(vrm.scene.matrixWorld)
        .transformDirection(mesh.matrixWorld.clone().invert());
      const outward = new Vector3().crossVectors(axis, front).normalize().multiplyScalar(index ? -1 : 1);
      return { knee, axis, length, front, outward, indices: bones.map(bone => mesh.skeleton.bones.indexOf(bone)) };
    }).filter(Boolean);
    const painted = color.clone();
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      normal.fromBufferAttribute(normals, i).normalize();
      let tone = 1;
      for (const leg of legs) {
        let weight = 0;
        for (let slot = 0; slot < 4; slot++) {
          if (leg.indices.includes(skinIndex.getComponent(i, slot))) weight += skinWeight.getComponent(i, slot);
        }
        if (weight < .01) continue;
        const height = point.clone().sub(leg.knee).dot(leg.axis) / leg.length;
        const front = Math.max(0, normal.dot(leg.front));
        const inner = Math.max(0, -normal.dot(leg.outward));
        const side = 1 - Math.abs(normal.dot(leg.front));
        const knee = front * (.15 * gaussian(height, .035 + .02 * (1 - front), .025)
          + .055 * gaussian(height, -.065, .04) - .03 * gaussian(height, -.005, .024));
        const contour = .075 * side + .045 * inner + .035 * Math.max(0, -normal.dot(leg.front));
        const calf = .035 * side * gaussian(height, .20, .18);
        tone -= weight * (knee + contour + calf);
      }
      tone = clamp(tone, .73, 1.025);
      painted.setXYZ(i, color.getX(i) * tone, color.getY(i) * (tone - (1 - tone) * .025),
        color.getZ(i) * (tone + (1 - tone) * .04));
    }
    mesh.geometry.setAttribute('color', painted);
  });
}

export function createWindowsDeepSeekOutfits(vrm, rig, model) {
  const name = vrm?.meta?.metaVersion === '0' ? vrm.meta.title : vrm?.meta?.name;
  const reference = referenceOutfits.has(name);
  if (!reference && !outfitNames.has(name)) return;
  // V2 already has its painted skin and reference proportions. Only share the
  // wrist roll; the legacy recolouring and contrapposto belong to V1 alone.
  if (!reference) shadeOutfitLegs(vrm);
  const arms = ['right', 'left'].map((side, index) => ({ side, sign: index ? 1 : -1,
    upper: rig[side + 'Arm'], lower: rig[side + 'Elbow'], hand: rig[side + 'Wrist'] }))
    .filter(({ lower, hand }) => lower && hand)
    .map(arm => ({ ...arm, rest: arm.hand.quaternion.clone() }));
  const saved = new Map();
  const remember = bone => { if (bone && !saved.has(bone)) saved.set(bone, bone.quaternion.clone()); };
  const legs = ['right', 'left'].map(side => {
    const hip = rig[side + 'Leg'], knee = rig[side + 'Knee'], ankle = rig[side + 'Foot'];
    if (!hip || !knee || !ankle) return;
    return { side, hip, knee, ankle, length: worldDirection(hip, knee).length() + worldDirection(knee, ankle).length(),
      anchor: ankle.getWorldPosition(new Vector3()), ground: ankle.getWorldQuaternion(new Quaternion()) };
  }).filter(Boolean);
  const legLength = legs.length === 2 ? (legs[0].length + legs[1].length) / 2 : 0;
  return {
    reset() {
      for (const [bone, rotation] of saved) bone.quaternion.copy(rotation);
      saved.clear();
    },
    stance(action, speaking = false) {
      if (reference || legLength < 1e-5 || !resting.has(action)) return;
      const scale = legLength;
      model.rotation.y += .22;
      model.position.x += scale * .035;
      model.position.y -= scale * .012;
      if (rig.torso) rig.torso.rotation.z += .025;
      if (rig.chest) rig.chest.rotation.z -= .035;
      for (const side of ['right', 'left']) {
        remember(rig[side + 'Leg']); remember(rig[side + 'Knee']); remember(rig[side + 'Foot']);
      }
      return { right: [-.028, 0, -.015, 0], left: [.055, 0, .055, 0],
        heading: { right: -.07, left: .12 } };
    },
    plant(feet) {
      const facing = new Vector3(0, 0, 1).applyQuaternion(model.getWorldQuaternion(new Quaternion()));
      for (const { side, hip, knee, ankle, anchor, ground } of legs) {
        const target = new Vector3(...feet[side].slice(0, 3)).multiplyScalar(legLength).add(anchor);
        if (!aimLimb(hip, knee, ankle, target, facing)) continue;
        const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), feet.heading[side]);
        ankle.quaternion.copy(ankle.parent.getWorldQuaternion(new Quaternion()).invert().multiply(yaw).multiply(ground));
      }
    },
    wrists() {
      for (const { lower, hand, rest } of arms) {
        remember(lower); remember(hand);
        shareWristTwist(lower, hand, rest);
      }
    },
  };
}
