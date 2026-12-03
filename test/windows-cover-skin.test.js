import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bone, BufferGeometry, DataTexture, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { coverFaceProjection, coverFaceVitalityMask, coverHandMask, coverNeckMask, repairWindowsCoverSkin } from '../desktop/windows-cover-skin.js';

test('face detail projection stays registered to the bind-space face and fades before side hair and the neck', () => {
  assert.deepEqual(coverFaceProjection(new Vector3(0, 1.10, .13)), [.5, (1.10 - .98) / .24, 1]);
  for (const point of [new Vector3(.13, 1.10, .13), new Vector3(0, .98, .13), new Vector3(0, 1.10, -.03)]) {
    assert.equal(coverFaceProjection(point)[2], 0);
  }
});

test('face warmth covers both cheeks while leaving eyes, mouth, side curls and costume clear', () => {
  for (const side of [-1, 1]) {
    const cheek = coverFaceVitalityMask(new Vector3(side * .047, 1.072, .125));
    assert.ok(cheek[0] > .99 && cheek[1] > .99);
    assert.equal(coverFaceVitalityMask(new Vector3(side * .050, 1.111, .124))[0], 0);
  }
  for (const point of [new Vector3(.012, 1.042, .15), new Vector3(.07, 1.035, .025), new Vector3(0, .94, .1)]) {
    assert.deepEqual(coverFaceVitalityMask(point), [0, 0]);
  }
});

test('cover skin masks cover the lower jaw and fingertips while excluding the mouth, hair and cuffs', () => {
  assert.ok(coverNeckMask(new Vector3(0, .974, .035)) > .99);
  assert.ok(coverNeckMask(new Vector3(0, 1.000, .135)) > .99);
  // Actual points picked from the rendered dark mandible, rather than only
  // the central neck. Both lie above the old horizontal correction cutoff.
  for (const sign of [-1, 1]) {
    assert.ok(coverNeckMask(new Vector3(sign * .04751, 1.01817, .104)) > .99);
    assert.ok(coverNeckMask(new Vector3(sign * .07077, 1.03507, .08249)) > .99);
  }
  assert.equal(coverNeckMask(new Vector3(.0121, 1.04021, .14976)), 0, 'the mouth must remain outside the jaw patch');
  assert.equal(coverNeckMask(new Vector3(.07, 1.035, .025)), 0, 'side curls behind the jaw must retain their hair colour');
  for (const point of [new Vector3(0, 1.028, .155), new Vector3(.16, 1, .1), new Vector3(0, .8, 0), new Vector3(0, .98, -.1)]) {
    assert.equal(coverNeckMask(point), 0);
  }
  const wrist = new Vector3(-.438, .292, .029), tip = new Vector3(-.496, .133, .064);
  assert.equal(coverHandMask(wrist, wrist, tip), 0);
  assert.ok(coverHandMask(wrist.clone().lerp(tip, .15), wrist, tip) > .75,
    'bare wrist and palm must not be excluded with the cuff');
  assert.ok(coverHandMask(tip, wrist, tip) > .99);
  assert.equal(coverHandMask(new Vector3(.496, .133, .064), wrist, tip), 0);
});

function fixture() {
  const scene = new Group(), wrist = new Bone(), tip = new Bone();
  wrist.position.set(-.438, .292, .029); tip.position.set(-.496, .133, .064);
  scene.add(wrist, tip);
  const texture = new DataTexture(new Uint8Array([240, 200, 190, 180, 155, 164, 245, 210, 195]), 3, 1);
  const make = (name, points) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, -1, 0, 0, 0, 1], 3));
    geometry.setAttribute('uv', new Float32BufferAttribute([0, 0, .5, 0, 1, 0], 2));
    geometry.morphAttributes.position = [geometry.attributes.position.clone()];
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ map: texture }));
    mesh.name = name; scene.add(mesh); return mesh;
  };
  const body = make('Body_1', [-.438, .292, .029, -.496, .133, .064, -.50, .11, .06]);
  const head = make('Head', [0, 1.028, .155, 0, .98, .04, .01, .975, .04]);
  const vrm = { meta: { name: 'VA 封面角色', version: 'Hunyuan3D-2mv' }, scene,
    humanoid: { getRawBoneNode: name => name === 'rightHand' ? wrist : name === 'rightMiddleDistal' ? tip : undefined } };
  return { vrm, body, head, texture };
}

test('the Windows cover patch samples local skin without modifying texture pixels, geometry or facial morphs', async () => {
  const { vrm, body, head, texture } = fixture();
  const originalPixels = texture.image.data.slice();
  const original = [body, head].map(mesh => ({ material: mesh.material, position: mesh.geometry.attributes.position,
    uv: mesh.geometry.attributes.uv, morph: mesh.geometry.morphAttributes.position[0] }));
  await repairWindowsCoverSkin(vrm, { faceTexture: texture });
  for (const [i, mesh] of [body, head].entries()) {
    assert.notEqual(mesh.material, original[i].material);
    assert.equal(mesh.material.map, texture);
    assert.equal(mesh.geometry.attributes.position, original[i].position);
    assert.equal(mesh.geometry.attributes.uv, original[i].uv);
    assert.equal(mesh.geometry.morphAttributes.position[0], original[i].morph);
    assert.ok([...mesh.geometry.attributes.vaSkinColor.array].every(Number.isFinite));
    const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <map_fragment>\n#include <color_fragment>' };
    mesh.material.onBeforeCompile(shader);
    assert.ok(shader.vertexShader.includes('vVaSkinRepair = vaSkinRepair'));
    assert.ok(shader.fragmentShader.includes('diffuseColor.rgb = mix'));
    const material = mesh.material;
    await repairWindowsCoverSkin(vrm);
    assert.equal(mesh.material, material);
  }
  assert.deepEqual(texture.image.data, originalPixels);
  assert.equal(body.geometry.attributes.vaSkinRepair.getX(0), 0);
  assert.ok([...body.geometry.attributes.vaFaceVitality.array].every(value => value === 0));
  assert.ok([...body.geometry.attributes.vaFaceDetail.array].every(value => value === 0));
  const faceShader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <map_fragment>\n#include <color_fragment>' };
  head.material.onBeforeCompile(faceShader);
  assert.equal(faceShader.uniforms.vaFaceDetailMap.value, texture);
  assert.equal(head.material.vaFaceDetailMap, texture);
  assert.ok(faceShader.fragmentShader.includes('max(vaDetailHair, vaPaintHair) * vVaHairRegion'));
  assert.ok(body.geometry.attributes.vaSkinRepair.getX(1) > .99);
  assert.equal(head.geometry.attributes.vaSkinRepair.getY(0), 0);
  assert.ok(head.geometry.attributes.vaSkinRepair.getY(1) > .99);
  const handColor = body.geometry.attributes.vaSkinColor;
  assert.ok(handColor.getX(1) - handColor.getY(1) > .2 && handColor.getX(1) - handColor.getZ(1) > .2,
    'warm grey hand outlines must not be recycled as replacement skin');
});

test('legacy covers and other avatars retain their original materials', async () => {
  for (const meta of [{ name: 'DeepSeek', version: 'Hunyuan3D-2mv' }, { name: 'VA 封面角色', version: '1.0' }]) {
    const { vrm, body, head } = fixture(); vrm.meta = meta;
    const materials = [body.material, head.material];
    await repairWindowsCoverSkin(vrm);
    assert.equal(body.material, materials[0]); assert.equal(head.material, materials[1]);
    assert.equal(head.geometry.attributes.vaSkinRepair, undefined);
  }
});
