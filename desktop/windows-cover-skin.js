import { Color, Float32BufferAttribute, MathUtils, SRGBColorSpace, TextureLoader, Vector3 } from 'three';
import { coverHairRegion, installCoverHairShader } from './windows-cover-hair.js';

const fade = (a, b, value) => MathUtils.smoothstep(value, a, b);

// Orthographic reference bounds, in the original head's bind space. Static
// coordinates follow the existing facial morphs instead of sliding on screen.
export function coverFaceProjection(point) {
  const mask = (1 - fade(.075, .092, Math.abs(point.x))) * fade(.998, 1.020, point.y)
    * (1 - fade(1.176, 1.202, point.y)) * fade(.078, .106, point.z);
  return [(point.x + .12) / .24, (point.y - .98) / .24, mask];
}

export function coverFaceVitalityMask(point) {
  const x = Math.abs(point.x);
  const face = (1 - fade(.073, .091, x)) * fade(.995, 1.023, point.y)
    * (1 - fade(1.164, 1.192, point.y)) * fade(.075, .110, point.z);
  const eye = 1 - fade(.80, 1.18, Math.hypot((x - .050) / .039, (point.y - 1.111) / .027));
  const mouth = 1 - fade(.80, 1.20, Math.hypot(point.x / .036, (point.y - 1.042) / .013));
  const skin = face * (1 - eye) * (1 - mouth);
  const cheek = Math.exp(-2 * (((x - .047) / .033) ** 2 + ((point.y - 1.072) / .027) ** 2));
  return [skin, skin * cheek];
}

export function coverNeckMask(point) {
  const width = MathUtils.lerp(.064, .075, fade(.970, 1.000, point.y));
  // The mandible rises toward both cheeks. A horizontal cutoff misses the
  // dark side edges while a uniformly higher cutoff would cross the lips.
  const jawTop = 1.006 + Math.abs(point.x) * .48;
  const front = MathUtils.lerp(-.005, .065, fade(.990, 1.020, point.y));
  return (1 - fade(jawTop, jawTop + .010, point.y)) * fade(.944, .955, point.y)
    * (1 - fade(width, width + .008, Math.abs(point.x))) * fade(front - .010, front + .005, point.z);
}

function skinSamples(mesh) {
  const image = mesh.material.map.image;
  if (!image || !mesh.geometry.attributes.uv) return;
  let pixels = image.data;
  if (!pixels) {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    context.drawImage(image, 0, 0);
    pixels = context.getImageData(0, 0, image.width, image.height).data;
  }
  const uv = mesh.geometry.attributes.uv, samples = new Float32Array(uv.count * 3), color = new Color();
  const channels = pixels.length / (image.width * image.height);
  for (let i = 0; i < uv.count; i++) {
    const x = MathUtils.clamp(Math.round(uv.getX(i) * (image.width - 1)), 0, image.width - 1);
    const y = MathUtils.clamp(Math.round(uv.getY(i) * (image.height - 1)), 0, image.height - 1);
    const offset = (y * image.width + x) * channels;
    color.setRGB(pixels[offset] / 255, pixels[offset + 1] / 255, pixels[offset + 2] / 255, SRGBColorSpace);
    samples.set([color.r, color.g, color.b], i * 3);
  }
  return samples;
}

function nearbySkinColors(position, masks, samples, fallback, face) {
  const colors = new Float32Array(position.count * 3), valid = [];
  for (let i = 0; i < position.count; i++) {
    colors.set([fallback.r, fallback.g, fallback.b], i * 3);
    if (!samples || Math.max(masks[i * 3], masks[i * 3 + 1]) < .1) continue;
    const [r, g, b] = samples.subarray(i * 3, i * 3 + 3);
    if (Math.min(r - g, r - b) > (face ? .03 : .18) && r > (face ? .75 : .55)
        && (face ? (g > .55 && r - g < .25 && .2126 * r + .7152 * g + .0722 * b > .65)
          : (.2126 * r + .7152 * g + .0722 * b > .52))) valid.push(i);
  }
  if (!valid.length) return colors;
  const distances = new Float64Array(8), nearest = new Int32Array(8);
  for (let i = 0; i < position.count; i++) {
    if (Math.max(masks[i * 3], masks[i * 3 + 1]) < .01) continue;
    distances.fill(Infinity); nearest.fill(-1);
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    for (const j of valid) {
      const distance = (x - position.getX(j)) ** 2 + (y - position.getY(j)) ** 2 + (z - position.getZ(j)) ** 2;
      if (distance >= distances[7]) continue;
      let k = 7;
      while (k > 0 && distance < distances[k - 1]) {
        distances[k] = distances[k - 1]; nearest[k] = nearest[k - 1]; k--;
      }
      distances[k] = distance; nearest[k] = j;
    }
    let total = 0, r = 0, g = 0, b = 0;
    for (let k = 0; k < 8 && nearest[k] >= 0; k++) {
      const weight = 1 / Math.max(distances[k], 1e-6), offset = nearest[k] * 3;
      total += weight; r += samples[offset] * weight; g += samples[offset + 1] * weight; b += samples[offset + 2] * weight;
    }
    colors.set([.85 * r / total + .15 * fallback.r, .85 * g / total + .15 * fallback.g,
      .85 * b / total + .15 * fallback.b], i * 3);
  }
  return colors;
}

export function coverHandMask(point, wrist, tip) {
  const axis = tip.clone().sub(wrist), length = axis.length();
  if (length < 1e-5) return 0;
  axis.divideScalar(length);
  const delta = point.clone().sub(wrist), along = delta.dot(axis);
  const across = Math.sqrt(Math.max(0, delta.lengthSq() - along * along));
  return fade(length * .02, length * .20, along) * (1 - fade(length * 1.30, length * 1.50, along))
    * (1 - fade(length * .45, length * .75, across));
}

// The Hunyuan cover contains neutral atlas fill on its fingertips and lower
// neck, plus a hard baked jaw shadow. Correct only these skin regions in bind
// space, keeping the texture, UVs, geometry, rig and facial morphs intact.
export async function repairWindowsCoverSkin(vrm, { faceTexture } = {}) {
  if (vrm?.meta?.name !== 'VA 封面角色' || vrm.meta.version !== 'Hunyuan3D-2mv') return;
  const body = vrm.scene.getObjectByName('Body_1'), head = vrm.scene.getObjectByName('Head');
  if (!body?.isMesh || !head?.isMesh) return;
  if (!head.material?.userData.vaCoverSkin && !faceTexture && typeof document !== 'undefined') {
    faceTexture = await new TextureLoader().loadAsync(new URL('./windows-cover-face.png', import.meta.url).href);
    faceTexture.colorSpace = SRGBColorSpace;
    faceTexture.anisotropy = 4;
  }
  vrm.scene.updateWorldMatrix(true, true);
  for (const [mesh, face] of [[body, false], [head, true]]) {
    const { position, normal } = mesh.geometry.attributes;
    if (!position || !normal || !mesh.material?.isMeshBasicMaterial || !mesh.material.map ||
        mesh.material.userData.vaCoverSkin) continue;
    const hands = face ? [] : ['right', 'left'].flatMap(side => {
      const wrist = vrm.humanoid.getRawBoneNode(side + 'Hand');
      const tip = vrm.humanoid.getRawBoneNode(side + 'MiddleDistal');
      return wrist && tip ? [{ wrist: mesh.worldToLocal(wrist.getWorldPosition(new Vector3())),
        tip: mesh.worldToLocal(tip.getWorldPosition(new Vector3())) }] : [];
    });
    const values = new Float32Array(position.count * 3), hair = new Float32Array(position.count),
      vitality = new Float32Array(position.count * 2), detail = new Float32Array(position.count * 3), point = new Vector3();
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      hair[i] = face ? coverHairRegion(point) : 0;
      if (face) vitality.set(coverFaceVitalityMask(point), i * 2);
      if (face) detail.set(coverFaceProjection(point), i * 3);
      values[i * 3] = face ? 0 : Math.max(0, ...hands.map(({ wrist, tip }) => coverHandMask(point, wrist, tip)));
      values[i * 3 + 1] = face ? coverNeckMask(point) : 0;
      values[i * 3 + 2] = face ? .97 - .10 * Math.max(0, -normal.getY(i))
        : .98 - .08 * Math.max(0, -normal.getZ(i));
    }
    const skin = face ? new Color().setRGB(.941, .855, .839, SRGBColorSpace)
      : new Color().setRGB(.890, .714, .682, SRGBColorSpace);
    const samples = skinSamples(mesh);
    mesh.geometry.setAttribute('vaSkinRepair', new Float32BufferAttribute(values, 3));
    mesh.geometry.setAttribute('vaHairRegion', new Float32BufferAttribute(hair, 1));
    mesh.geometry.setAttribute('vaFaceVitality', new Float32BufferAttribute(vitality, 2));
    mesh.geometry.setAttribute('vaFaceDetail', new Float32BufferAttribute(detail, 3));
    mesh.geometry.setAttribute('vaSkinColor', new Float32BufferAttribute(
      nearbySkinColors(position, values, samples, skin, face), 3));
    const material = mesh.material = mesh.material.clone();
    // Keep the supplemental texture owned by the material for normal disposal.
    if (face && faceTexture) material.vaFaceDetailMap = faceTexture;
    material.userData.vaCoverSkin = true;
    material.onBeforeCompile = shader => {
      shader.uniforms.vaCoverSkin = { value: skin };
      shader.uniforms.vaFacePeach = { value: new Color().setRGB(.98, .73, .68, SRGBColorSpace) };
      shader.uniforms.vaFaceBlush = { value: new Color().setRGB(.94, .46, .49, SRGBColorSpace) };
      shader.vertexShader = 'attribute vec2 vaFaceVitality;\nvarying vec2 vVaFaceVitality;\n' + shader.vertexShader;
      shader.vertexShader = 'attribute vec3 vaSkinRepair;\nattribute vec3 vaSkinColor;\nvarying vec3 vVaSkinRepair;\nvarying vec3 vVaSkinColor;\nvarying float vVaCoverHeight;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvVaSkinRepair = vaSkinRepair;\nvVaSkinColor = vaSkinColor;\nvVaCoverHeight = position.y;\nvVaFaceVitality = vaFaceVitality;');
      shader.fragmentShader = 'uniform vec3 vaFacePeach;\nuniform vec3 vaFaceBlush;\nvarying vec2 vVaFaceVitality;\n' + shader.fragmentShader;
      shader.fragmentShader = 'uniform vec3 vaCoverSkin;\nvarying vec3 vVaSkinRepair;\nvarying vec3 vVaSkinColor;\nvarying float vVaCoverHeight;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        float vaWarm = min(diffuseColor.r - diffuseColor.g, diffuseColor.r - diffuseColor.b);
        float vaNeutral = 1.0 - smoothstep(0.025, 0.100, vaWarm);
        // The hand atlas also contains warm grey painted finger outlines.
        // They require a separate threshold from the face and blue hair.
        float vaHandStain = 1.0 - smoothstep(0.120, 0.200, vaWarm);
        // Preserve the blue hair where it borders the jaw and collar.
        vaNeutral *= smoothstep(-0.100, -0.055, diffuseColor.r - diffuseColor.b);
        float vaLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        vaHandStain = max(vaHandStain, (1.0 - smoothstep(0.380, 0.580, vaLuma)) * 0.95);
        float vaDark = (1.0 - smoothstep(0.500, 0.700, vaLuma))
          * smoothstep(0.020, 0.070, diffuseColor.r - diffuseColor.b);
        float vaNeck = (1.0 - smoothstep(0.985, 1.002, vVaCoverHeight))
          * smoothstep(0.020, 0.080, diffuseColor.r - diffuseColor.b) * 0.85;
        float vaMix = max(vVaSkinRepair.x * vaHandStain,
          vVaSkinRepair.y * max(vaNeutral, max(vaDark, vaNeck)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vVaSkinColor * vVaSkinRepair.z, clamp(vaMix, 0.0, 1.0));
        // Warm only light skin. Cyan hair, green eyes and dark facial lines
        // stay untouched; the bind-space mask excludes the eyes and mouth.
        float vaFaceSkin = smoothstep(0.015, 0.060, diffuseColor.r - diffuseColor.g)
          * smoothstep(0.020, 0.080, diffuseColor.r - diffuseColor.b)
          * smoothstep(0.300, 0.550, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vaFacePeach, vVaFaceVitality.x * vaFaceSkin * 0.065);
        diffuseColor.rgb = mix(diffuseColor.rgb, vaFaceBlush, vVaFaceVitality.y * vaFaceSkin * 0.160);
      `);
      installCoverHairShader(shader);
      if (face && faceTexture) {
        shader.uniforms.vaFaceDetailMap = { value: faceTexture };
        shader.vertexShader = 'attribute vec3 vaFaceDetail;\nvarying vec3 vVaFaceDetail;\n' + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\nvVaFaceDetail = vaFaceDetail;');
        shader.fragmentShader = 'uniform sampler2D vaFaceDetailMap;\nvarying vec3 vVaFaceDetail;\n' + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
          vec4 vaDetail = texture2D(vaFaceDetailMap, vVaFaceDetail.xy);
          // The texture's sRGB GPU format decodes into the working color space.
          float vaDetailHair = smoothstep(0.025, 0.080, diffuseColor.b - diffuseColor.r)
            * smoothstep(0.003, 0.025, diffuseColor.b - diffuseColor.g);
          float vaPaintHair = smoothstep(0.025, 0.080, vaDetail.b - vaDetail.r)
            * smoothstep(0.003, 0.025, vaDetail.b - vaDetail.g);
          // Blue-grey eyelid pixels are part of the face, not cyan hair.
          float vaDetailMix = vVaFaceDetail.z * (1.0 - max(vaDetailHair, vaPaintHair) * vVaHairRegion);
          diffuseColor.rgb = mix(diffuseColor.rgb, vaDetail.rgb, vaDetailMix);
          #include <color_fragment>
        `);
      }
    };
    material.customProgramCacheKey = () => 'windows-hunyuan-cover-face-v6-' + Boolean(face && faceTexture);
  }
}
