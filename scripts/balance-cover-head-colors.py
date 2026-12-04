"""Balance the cover avatar's cool hair and warm skin using glTF vertex colors.

Usage: python scripts/balance-cover-head-colors.py INPUT.vrm OUTPUT.vrm
Requires numpy and Pillow, available in the local Hunyuan environment.
Original texture images, mesh, rig, facial morphs and materials remain intact.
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


def balance(source, output):
    spec = importlib.util.spec_from_file_location('vrm', Path(__file__).with_name('hunyuan-vrm.py'))
    vrm = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(vrm)
    raw = source.read_bytes()
    asset = vrm.Glb(raw)
    gltf = asset.g
    if gltf['extensions']['VRMC_vrm']['meta']['name'] != 'VA 封面角色':
        raise ValueError('Only the shared VA cover avatar is supported')
    if gltf.get('extras', {}).get('vaHeadColorBalance'):
        raise ValueError('The cover head colors have already been balanced')
    head = next(node for node in gltf['nodes'] if node.get('name') == 'Head')
    primitive = gltf['meshes'][head['mesh']]['primitives'][0]
    attrs = primitive['attributes']
    points = asset.read(attrs['POSITION'])
    uv = asset.read(attrs['TEXCOORD_0'])
    if len(points) != 83377 or 'COLOR_0' in attrs:
        raise ValueError('The head differs from the supported four-view Hunyuan export')
    material = gltf['materials'][primitive['material']]
    texture = material['pbrMetallicRoughness']['baseColorTexture']['index']
    image = gltf['images'][gltf['textures'][texture]['source']]
    view = gltf['bufferViews'][image['bufferView']]
    start = view.get('byteOffset', 0)
    # Read the original atlas to identify color regions; do not repaint it.
    pixels = np.array(Image.open(io.BytesIO(asset.binary[start:start + view['byteLength']])).convert('RGB'))
    sampled = pixels[np.clip((uv[:, 1] * pixels.shape[0]).astype(int), 0, pixels.shape[0] - 1),
                     np.clip((uv[:, 0] * pixels.shape[1]).astype(int), 0, pixels.shape[1] - 1)].astype(float)
    red, green, blue = sampled.T
    hair = (smooth((blue - red - 5) / 18) * smooth((green - red - 2) / 10)
            * smooth((blue - green + 4) / 7))
    face = (smooth((.16 - abs(points[:, 0])) / .035) * smooth((1.245 - points[:, 1]) / .04)
            * smooth((points[:, 2] - .015) / .045) * smooth((points[:, 1] - .96) / .035))
    skin = (smooth((red - blue - 4) / 15) * smooth((red - green - 2) / 12)
            * smooth((sampled.mean(1) / 255 - .5) / .27) * face)
    # glTF vertex colors are linear multipliers. Cool hair gets more contrast;
    # the warm-skin mask protects dark eyeliner, green irises and neutral whites.
    hair_multiplier = np.array([.70, .82, .90])
    skin_multiplier = np.array([.88, .82, .78])
    colors = (1 + hair[:, None] * (hair_multiplier - 1)) * (1 + skin[:, None] * (skin_multiplier - 1))
    attrs['COLOR_0'] = asset.append(colors, 'VEC3')
    gltf.setdefault('extras', {})['vaHeadColorBalance'] = {
        'version': 1, 'sourceSha256': hashlib.sha256(raw).hexdigest(),
        'references': ['assets/models/VA Cover Face Detail.png', 'assets/app-icon.png'],
        'hairLinearMultiplier': hair_multiplier.tolist(), 'skinLinearMultiplier': skin_multiplier.tolist(),
        'geometryAndTexturesUnchanged': True,
    }
    asset.save(output)
    print(f'Cover head colors balanced: {int((hair > .5).sum())} hair vertices and {int((skin > .5).sum())} skin vertices; {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    balance(args.input, args.output)
