import { Color, MathUtils, SRGBColorSpace } from 'three';

// Shadow, middle and highlight samples from the supplied VA cover reference.
export const coverHairPalette = {
  shadow: [85, 134, 158], middle: [157, 198, 214], highlight: [208, 231, 235],
};
const colors = Object.fromEntries(Object.entries(coverHairPalette).map(([name, rgb]) =>
  [name, new Color().setRGB(...rgb.map(value => value / 255), SRGBColorSpace)]));
const fade = (a, b, value) => MathUtils.smoothstep(value, a, b);

export function coverHairRegion(point) {
  const x = Math.min(Math.abs(point.x - .050), Math.abs(point.x + .050)) / .039;
  const y = (point.y - 1.111) / .027;
  const eye = (1 - fade(.80, 1.15, Math.hypot(x, y))) * fade(.090, .115, point.z);
  return 1 - eye;
}

export function coverHairWeight(color) {
  return fade(.030, .100, color.b - color.r) * fade(.003, .025, color.b - color.g);
}

export function gradeCoverHair(color, region = 1) {
  const light = .2126 * color.r + .7152 * color.g + .0722 * color.b;
  const graded = light < .58 ? colors.shadow.clone().lerp(colors.middle, MathUtils.clamp((light - .12) / .46, 0, 1))
    : colors.middle.clone().lerp(colors.highlight, MathUtils.clamp((light - .58) / .35, 0, 1));
  const gradedLight = .2126 * graded.r + .7152 * graded.g + .0722 * graded.b;
  graded.multiplyScalar(light * .92 / Math.max(gradedLight, .0001));
  return color.clone().lerp(graded, coverHairWeight(color) * region);
}

export function installCoverHairShader(shader) {
  shader.uniforms.vaHairShadow = { value: colors.shadow };
  shader.uniforms.vaHairMiddle = { value: colors.middle };
  shader.uniforms.vaHairHighlight = { value: colors.highlight };
  shader.vertexShader = 'attribute float vaHairRegion;\nvarying float vVaHairRegion;\n' + shader.vertexShader;
  shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\nvVaHairRegion = vaHairRegion;');
  shader.fragmentShader = 'uniform vec3 vaHairShadow;\nuniform vec3 vaHairMiddle;\nuniform vec3 vaHairHighlight;\nvarying float vVaHairRegion;\n' + shader.fragmentShader;
  shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
    #include <map_fragment>
    float vaHairLight = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 vaHairLow = mix(vaHairShadow, vaHairMiddle, clamp((vaHairLight - 0.120) / 0.460, 0.0, 1.0));
    vec3 vaHairHigh = mix(vaHairMiddle, vaHairHighlight, clamp((vaHairLight - 0.580) / 0.350, 0.0, 1.0));
    vec3 vaHairColor = mix(vaHairLow, vaHairHigh, step(0.580, vaHairLight));
    // Keep the original painted light/shadow contrast instead of flattening
    // every dark hair cavity to the darkest palette swatch.
    vaHairColor *= vaHairLight * 0.920 / max(dot(vaHairColor, vec3(0.2126, 0.7152, 0.0722)), 0.0001);
    float vaHairAmount = smoothstep(0.030, 0.100, diffuseColor.b - diffuseColor.r)
      * smoothstep(0.003, 0.025, diffuseColor.b - diffuseColor.g)
      * vVaHairRegion * (1.0 - vVaSkinRepair.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, vaHairColor, clamp(vaHairAmount, 0.0, 1.0));
  `);
}
