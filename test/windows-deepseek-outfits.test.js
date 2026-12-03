import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bone, BufferGeometry, Float32BufferAttribute, Group, MeshBasicMaterial, Quaternion,
  Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { createWindowsDeepSeekOutfits, shadeOutfitLegs, shareWristTwist } from '../desktop/windows-deepseek-outfits.js';
import { compilePerformance } from '../desktop/performance-config.js';

test('forearm roll preserves palm orientation and wrist location while removing the crushing hand twist', () => {
  for (const sign of [-1, 1]) for (const angle of [-2.2, 1.9]) {
    const root = new Group(), lower = new Bone(), hand = new Bone();
    root.rotation.set(.2, -.35, .1); root.add(lower); lower.add(hand);
    lower.rotation.set(.5, .1, .7);
    hand.position.set(sign * .28, 0, 0);
    const rest = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), .12);
    hand.quaternion.setFromAxisAngle(new Vector3(sign, 0, 0), angle).multiply(rest);
    const location = hand.getWorldPosition(new Vector3());
    const facing = hand.getWorldQuaternion(new Quaternion());
    shareWristTwist(lower, hand, rest);
    assert.ok(hand.getWorldPosition(new Vector3()).distanceTo(location) < 1e-8);
    assert.ok(hand.getWorldQuaternion(new Quaternion()).angleTo(facing) < 1e-7);
    assert.ok(hand.quaternion.angleTo(rest) < Math.abs(angle) * .21);
  }
});

function fixture(materialName = 'Skin | layered anime painted shading') {
  const scene = new Group(), rig = {}, bones = {};
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    const hip = new Bone(), knee = new Bone(), foot = new Bone();
    scene.add(hip); hip.add(knee); knee.add(foot);
    hip.position.set(sign * .2, 2, 0); knee.position.y = foot.position.y = -.8;
    Object.assign(rig, { [side + 'Leg']: hip, [side + 'Knee']: knee, [side + 'Foot']: foot });
    Object.assign(bones, { [side + 'UpperLeg']: hip, [side + 'LowerLeg']: knee, [side + 'Foot']: foot });
  }
  const geometry = new BufferGeometry();
  // Kneecap, soft fold below it, inner contour, and a non-leg vertex.
  geometry.setAttribute('position', new Float32BufferAttribute([-.2, 1.2, .1, -.2, 1.144, .1, -.1, 1.2, 0, 0, 2.4, .1], 3));
  geometry.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1], 3));
  geometry.setAttribute('color', new Float32BufferAttribute(Array(12).fill(.8), 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(Array(4).fill([0, 0, 0, 0]).flat(), 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0], 4));
  const material = new MeshBasicMaterial({ vertexColors: true }); material.name = materialName;
  const mesh = new SkinnedMesh(geometry, material); scene.add(mesh);
  mesh.bind(new Skeleton(Object.values(bones)));
  const vrm = { scene, meta: { name: 'DeepSeek — Rainbow Tide Swimwear' }, humanoid: { getRawBoneNode: name => bones[name] } };
  return { scene, rig, mesh, vrm };
}

test('anatomical shades define the knee and inner contour on both skin and stockings without recoloring non-leg vertices', () => {
  for (const name of ['Skin | layered anime painted shading', 'White stockings with floral cuffs']) {
    const { vrm, mesh } = fixture(name);
    const original = mesh.geometry.attributes.color.clone();
    shadeOutfitLegs(vrm);
    const painted = mesh.geometry.attributes.color;
    assert.ok(painted.getX(1) < painted.getX(0) - .04);
    assert.ok(painted.getX(2) < painted.getX(0) - .04);
    assert.equal(painted.getX(3), original.getX(3));
    assert.ok([...painted.array].every(value => Number.isFinite(value) && value > .5 && value < 1));
  }
  const { vrm, mesh } = fixture('Toon face 4');
  const original = mesh.geometry.attributes.color;
  shadeOutfitLegs(vrm);
  assert.equal(mesh.geometry.attributes.color, original);
});

test('both outfits get a turned, asymmetric grounded stance and can restore edited joints before a clip', () => {
  const { actions } = compilePerformance({});
  for (const name of ['DeepSeek — Rainbow Tide Swimwear', 'DeepSeek — Pearl Lace']) {
    const { vrm, scene, rig } = fixture(); vrm.meta.name = name;
    const outfit = createWindowsDeepSeekOutfits(vrm, rig, scene);
    const original = Object.values(rig).map(bone => bone.quaternion.clone());
    const stance = action => actions[action].animation.outfitStance ? outfit.stance() : undefined;
    const feet = stance('idle');
    outfit.plant(feet);
    assert.equal(scene.rotation.y, .22);
    assert.notEqual(feet.right[2], feet.left[2]);
    for (const side of ['right', 'left']) {
      assert.ok(Math.abs(rig[side + 'Foot'].getWorldPosition(new Vector3()).y - .4) < 1e-5);
      assert.ok(rig[side + 'Knee'].quaternion.angleTo(new Quaternion()) > .05);
    }
    outfit.reset();
    Object.values(rig).forEach((bone, i) => assert.ok(bone.quaternion.angleTo(original[i]) < 1e-7));
    assert.equal(stance('dance-spin'), undefined);
    assert.equal(stance('pose-hero'), undefined);
  }
  const { vrm, rig, scene } = fixture(); vrm.meta.name = 'DeepSeek';
  const colors = scene.children.at(-1).geometry.attributes.color;
  assert.equal(createWindowsDeepSeekOutfits(vrm, rig, scene), undefined);
  assert.equal(scene.children.at(-1).geometry.attributes.color, colors);
});

test('reference V2 outfits stabilize wrists without repainting skin or changing the reference stance', () => {
  for (const name of ['DeepSeek - Rainbow Tide Reference V2 Windows', 'DeepSeek - Pearl Lace Reference V2 Windows']) {
    const { vrm, scene, rig, mesh } = fixture('Skin | painted from DeepSeek concept views');
    vrm.meta.name = name;
    const arms = ['right', 'left'].map((side, i) => {
      const sign = i ? 1 : -1, upper = new Bone(), lower = new Bone(), hand = new Bone();
      scene.add(upper); upper.add(lower); lower.add(hand);
      upper.position.set(sign * .2, 2.4, 0); lower.position.x = sign * .3; hand.position.x = sign * .25;
      upper.rotation.set(.2, -.3, sign * .4); lower.rotation.set(.1, .2, -.1);
      Object.assign(rig, { [side + 'Arm']: upper, [side + 'Elbow']: lower, [side + 'Wrist']: hand });
      return { sign, lower, hand };
    });
    const colors = mesh.geometry.attributes.color, painted = colors.array.slice();
    const position = scene.position.clone(), rotation = scene.quaternion.clone();
    const outfit = createWindowsDeepSeekOutfits(vrm, rig, scene);
    assert.ok(outfit, name + ' has no Windows wrist controller');
    assert.equal(outfit.stance('idle'), undefined);
    assert.equal(outfit.stance('dance-spin'), undefined);
    assert.equal(mesh.geometry.attributes.color, colors);
    assert.deepEqual(colors.array, painted);
    assert.ok(scene.position.equals(position));
    assert.ok(scene.quaternion.angleTo(rotation) < 1e-7);
    const before = arms.map(({ sign, lower, hand }) => {
      hand.quaternion.setFromAxisAngle(new Vector3(sign, 0, 0), 1.9);
      return { lower: lower.quaternion.clone(), hand: hand.quaternion.clone(),
        location: hand.getWorldPosition(new Vector3()), facing: hand.getWorldQuaternion(new Quaternion()) };
    });
    outfit.wrists();
    arms.forEach(({ lower, hand }, i) => {
      assert.ok(hand.getWorldPosition(new Vector3()).distanceTo(before[i].location) < 1e-8);
      assert.ok(hand.getWorldQuaternion(new Quaternion()).angleTo(before[i].facing) < 1e-7);
      assert.ok(hand.quaternion.angleTo(new Quaternion()) < .4);
      assert.ok(lower.quaternion.angleTo(before[i].lower) > 1.4);
    });
    outfit.reset();
    arms.forEach(({ lower, hand }, i) => {
      assert.ok(lower.quaternion.angleTo(before[i].lower) < 1e-7);
      assert.ok(hand.quaternion.angleTo(before[i].hand) < 1e-7);
    });
  }
});
