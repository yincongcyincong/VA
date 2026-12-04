"""Correct the exposed GPT forearm bulge without changing sleeves or hands.

Usage: python scripts/repair-gpt-arm-contour.py INPUT.vrm OUTPUT.vrm
Requires numpy and Pillow, supplied by the local Hunyuan Python environment.
"""
import argparse
import hashlib
import importlib.util
import io
from pathlib import Path

import numpy as np
from PIL import Image


def smooth(value):
    t = np.clip(value, 0, 1)
    return t * t * (3 - 2 * t)


def repair(source, output):
    spec = importlib.util.spec_from_file_location('vrm', Path(__file__).with_name('hunyuan-vrm.py'))
    vrm = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(vrm)
    raw = source.read_bytes()
    asset = vrm.Glb(raw)
    gltf = asset.g
    extension = gltf['extensions']['VRMC_vrm']
    if extension['meta']['name'] != 'GPT':
        raise ValueError('This correction only supports the bundled GPT export')
    if gltf.get('extras', {}).get('vaArmContourRepair'):
        raise ValueError('GPT arm contours have already been corrected')
    human = extension['humanoid']['humanBones']
    primitive = gltf['meshes'][0]['primitives'][0]
    attrs = primitive['attributes']
    points = asset.read(attrs['POSITION'])
    if len(points) != 64111:
        raise ValueError('The GPT body topology differs from the supported V2 export')
    normals = asset.read(attrs['NORMAL'])
    joints = asset.read(attrs['JOINTS_0']).astype(int)
    weights = asset.read(attrs['WEIGHTS_0'])
    palette = gltf['skins'][0]['joints']
    texture = gltf['materials'][primitive['material']]['emissiveTexture']['index']
    image = gltf['images'][gltf['textures'][texture]['source']]
    view = gltf['bufferViews'][image['bufferView']]
    start = view.get('byteOffset', 0)
    pixels = np.array(Image.open(io.BytesIO(asset.binary[start:start + view['byteLength']])).convert('RGB'))
    uv = asset.read(attrs['TEXCOORD_0'])
    colors = pixels[np.clip((uv[:, 1] * pixels.shape[0]).astype(int), 0, pixels.shape[0] - 1),
                    np.clip((uv[:, 0] * pixels.shape[1]).astype(int), 0, pixels.shape[1] - 1)].astype(float)
    # The exposed skin is warm pink; the adjacent sleeves and hair are blue-white.
    skin = ((colors[:, 0] - colors[:, 2] > 8) & (colors[:, 0] - colors[:, 1] > 5)
            & (colors[:, 0] > 140))
    seam_points = np.round(points, 6)

    def descendants(i):
        found = {i}
        for child in gltf['nodes'][i].get('children', []):
            found.update(descendants(child))
        return found

    moved, rebound = set(), set()
    for side, sign, elbow in [('left', 1, .19770), ('right', -1, .22010)]:
        arm_nodes = descendants(human[side + 'UpperArm']['node'])
        arm_weights = np.array([joint in arm_nodes for joint in palette])[joints] * weights
        arm_mass = arm_weights.sum(1)
        region = (skin & (points[:, 0] * sign > .125) & (points[:, 0] * sign < .34)
                  & (points[:, 1] > .17) & (points[:, 1] < .305)
                  & (points[:, 2] > .06) & (points[:, 2] < .16))
        # Apply the same correction to UV-seam duplicates to keep the mesh joined.
        keys = {tuple(p) for p in seam_points[region & (arm_mass > .6)]}
        selected = np.array([tuple(p) in keys for p in seam_points])
        clean = selected & (points[:, 0] * sign < .31) & (arm_mass > .6) & (arm_mass < .99999)
        weights[clean] = arm_weights[clean] / arm_mass[clean, None]
        rebound.update(np.flatnonzero(clean).tolist())

        def deform(values):
            result = values.copy()
            t = (values[:, 0] * sign - elbow) / .11214
            progress = np.clip(t, 0, 1)
            center_y = .238 + .004 * progress
            radius_y, radius_z = .014 - .003 * progress, .0175 - .004 * progress
            dy, dz = values[:, 1] - center_y, values[:, 2] - .11013
            radius = np.sqrt((dy / radius_y) ** 2 + (dz / radius_z) ** 2)
            # Keep a small positive radial derivative instead of flattening skin
            # onto a hard shell. Fade smoothly into the upper arm and wrist.
            scale = np.where(radius > 1, (1 + .08 * (radius - 1)) / np.maximum(radius, 1e-9), 1)
            fade = smooth((t + .40) / .35) * (1 - smooth((t - .85) / .20))
            factor = 1 + (scale - 1) * fade
            result[:, 1] = center_y + dy * factor
            result[:, 2] = .11013 + dz * factor
            return result

        original = points[selected].astype(float)
        changed = np.max(abs(deform(original) - original), axis=1) > 1e-7
        indices = np.flatnonzero(selected)[changed]
        original = original[changed]
        jacobian = np.empty((len(original), 3, 3))
        for axis in range(3):
            delta = np.zeros(3)
            delta[axis] = 1e-5
            jacobian[:, :, axis] = (deform(original + delta) - deform(original - delta)) / 2e-5
        transformed = np.linalg.solve(jacobian.transpose(0, 2, 1), normals[indices, :, None])[:, :, 0]
        transformed /= np.linalg.norm(transformed, axis=1, keepdims=True)
        normals[indices] = transformed
        points[indices] = deform(original)
        moved.update(indices.tolist())

    for target in primitive.get('targets', []):
        if 'POSITION' in target and np.any(asset.read(target['POSITION'])[list(moved)]):
            raise ValueError('An unexpected arm morph requires a matching deformation')
    asset.replace(attrs['POSITION'], points)
    asset.replace(attrs['NORMAL'], normals)
    asset.replace(attrs['WEIGHTS_0'], weights)
    gltf.setdefault('extras', {})['vaArmContourRepair'] = {
        'version': 1, 'sourceSha256': hashlib.sha256(raw).hexdigest(),
        'skinVertices': len(moved), 'reboundVertices': len(rebound),
        'topologyUvsMaterialsPreserved': True,
    }
    asset.save(output)
    print(f'GPT: corrected {len(moved)} skin vertices and {len(rebound)} bindings; {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    repair(args.input, args.output)
