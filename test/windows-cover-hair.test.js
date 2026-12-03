import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Color, SRGBColorSpace, Vector3 } from 'three';
import { coverHairRegion, coverHairWeight, gradeCoverHair, installCoverHairShader } from '../desktop/windows-cover-hair.js';

const rgb = (r, g, b) => new Color().setRGB(r / 255, g / 255, b / 255, SRGBColorSpace);
const light = c => .2126 * c.r + .7152 * c.g + .0722 * c.b;

test('reference hair grading adds cyan while retaining the ordering and depth of painted shadows', () => {
  const source = [rgb(95, 130, 160), rgb(180, 205, 225), rgb(225, 240, 248)];
  const graded = source.map(color => gradeCoverHair(color));
  for (let i = 0; i < source.length; i++) {
    assert.ok(coverHairWeight(source[i]) > .99);
    assert.ok(graded[i].b > graded[i].g && graded[i].g > graded[i].r);
    assert.ok(Math.abs(light(graded[i]) - light(source[i]) * .92) < 1e-6);
  }
  assert.ok(light(graded[0]) < light(graded[1]) && light(graded[1]) < light(graded[2]));
  assert.ok(graded[1].r / graded[1].g < source[1].r / source[1].g);
});

test('skin, teal irises, pearls and pure white glints keep their original colours', () => {
  for (const color of [rgb(242, 216, 212), rgb(70, 180, 165), rgb(235, 230, 220), rgb(255, 255, 255)]) {
    assert.equal(coverHairWeight(color), 0);
    assert.ok(gradeCoverHair(color).equals(color));
  }
  assert.equal(coverHairRegion(new Vector3(-.0507, 1.10735, .12323)), 0);
  assert.equal(coverHairRegion(new Vector3(.04809, 1.10826, .12417)), 0);
  assert.equal(coverHairRegion(new Vector3(0, 1.28, .12)), 1);
  const sclera = rgb(180, 205, 225);
  assert.ok(gradeCoverHair(sclera, 0).equals(sclera));
});

test('the hair shader uses reference palette uniforms and excludes the corrected jaw', () => {
  const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <map_fragment>' };
  installCoverHairShader(shader);
  assert.ok(shader.uniforms.vaHairMiddle.value.g > shader.uniforms.vaHairMiddle.value.r);
  assert.ok(shader.fragmentShader.includes('(1.0 - vVaSkinRepair.y)'));
  assert.ok(shader.vertexShader.includes('vVaHairRegion = vaHairRegion'));
});
