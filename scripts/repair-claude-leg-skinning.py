"""Bake Claude's exposed calf weights into the shared VRM; leave the dress and boots intact."""
import argparse
import hashlib
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image


def repair(source: bytes):
    length = struct.unpack_from('<I', source, 12)[0]
    gltf = json.loads(source[20:20 + length])
    if gltf['extensions']['VRMC_vrm']['meta']['name'] != 'Claude':
        raise ValueError('This repair applies only to Claude')
    if gltf.get('extras', {}).get('vaClaudeLegSkinning', {}).get('version') == 1:
        return source, gltf['extras']['vaClaudeLegSkinning']
    binary = bytearray(source[28 + length:])
    parents = {child: i for i, node in enumerate(gltf['nodes']) for child in node.get('children', [])}
    worlds = {}

    def world(i):
        if i in worlds:
            return worlds[i]
        node = gltf['nodes'][i]
        if 'matrix' in node:
            local = np.array(node['matrix']).reshape(4, 4).T
        else:
            x, y, z, w = node.get('rotation', [0, 0, 0, 1])
            local = np.eye(4)
            local[:3, :3] = np.array([
                [1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]]) @ np.diag(node.get('scale', [1, 1, 1]))
            local[:3, 3] = node.get('translation', [0, 0, 0])
        worlds[i] = world(parents[i]) @ local if i in parents else local
        return worlds[i]

    def accessor(i):
        a = gltf['accessors'][i]
        view = gltf['bufferViews'][a['bufferView']]
        if a.get('sparse') or a.get('normalized'):
            raise ValueError('Sparse/normalized skinning accessors are unsupported')
        width = {'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        dtype = np.dtype({5121: 'u1', 5123: '<u2', 5126: '<f4'}[a['componentType']])
        offset = view.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.ndarray((a['count'], width), dtype=dtype, buffer=binary, offset=offset,
                          strides=(view.get('byteStride', width * dtype.itemsize), dtype.itemsize))

    def smooth(value):
        value = np.clip(value, 0, 1)
        return value * value * (3 - 2 * value)

    human = gltf['extensions']['VRMC_vrm']['humanoid']['humanBones']
    counts = {'left': 0, 'right': 0}
    allowed_bytes = np.zeros(len(binary), dtype=bool)
    for node_index, node in enumerate(gltf['nodes']):
        if 'mesh' not in node or 'skin' not in node:
            continue
        palette = gltf['skins'][node['skin']]['joints']
        for primitive in gltf['meshes'][node['mesh']]['primitives']:
            material = gltf['materials'][primitive['material']]
            texture = material.get('emissiveTexture') or material.get('pbrMetallicRoughness', {}).get('baseColorTexture')
            attrs = primitive['attributes']
            if not texture or not all(k in attrs for k in ['JOINTS_0', 'WEIGHTS_0', 'TEXCOORD_0']):
                continue
            image = gltf['images'][gltf['textures'][texture['index']]['source']]
            view = gltf['bufferViews'][image['bufferView']]
            start = view.get('byteOffset', 0)
            pixels = np.asarray(Image.open(io.BytesIO(binary[start:start + view['byteLength']])).convert('RGB')).astype(float)
            points = accessor(attrs['POSITION'])
            xyz = np.c_[points, np.ones(len(points))] @ world(node_index).T
            uv = accessor(attrs['TEXCOORD_0'])
            texel = np.rint(uv * [pixels.shape[1] - 1, pixels.shape[0] - 1]).astype(int)
            rgb = pixels[np.clip(texel[:, 1], 0, pixels.shape[0] - 1), np.clip(texel[:, 0], 0, pixels.shape[1] - 1)]
            # The cream skirt and dark inner panels occupy the same atlas.
            skin = (rgb[:, 0] > 170) & (rgb[:, 0] - rgb[:, 1] > 18) & (rgb[:, 0] - rgb[:, 2] > 20) & (abs(rgb[:, 1] - rgb[:, 2]) < 35)
            joints, weights = accessor(attrs['JOINTS_0']), accessor(attrs['WEIGHTS_0'])
            for side in ['left', 'right']:
                foot, shin, thigh = [human[side + part]['node'] for part in ['Foot', 'LowerLeg', 'UpperLeg']]
                ankle, knee = world(foot)[:3, 3], world(shin)[:3, 3]
                t = (xyz[:, 1] - ankle[1]) / (knee[1] - ankle[1])
                center = ankle + t[:, None] * (knee - ankle)
                radius = np.hypot(xyz[:, 0] - center[:, 0], xyz[:, 2] - center[:, 2])
                selected = np.flatnonzero(skin & (t > .25) & (t < 1.30) & (radius < np.linalg.norm(knee - ankle) * .20))
                foot_weight = 1 - smooth((t[selected] - .25) / .18)
                thigh_weight = (1 - foot_weight) * smooth((t[selected] - .82) / .40)
                joints[selected] = [palette.index(foot), palette.index(shin), palette.index(thigh), 0]
                weights[selected] = np.c_[foot_weight, 1 - foot_weight - thigh_weight, thigh_weight, np.zeros(len(selected))]
                counts[side] += len(selected)
                for key in ['JOINTS_0', 'WEIGHTS_0']:
                    a = gltf['accessors'][attrs[key]]
                    view = gltf['bufferViews'][a['bufferView']]
                    offset = view.get('byteOffset', 0) + a.get('byteOffset', 0)
                    item = accessor(attrs[key])
                    for row in selected:
                        begin = offset + int(row) * item.strides[0]
                        allowed_bytes[begin:begin + item.dtype.itemsize * 4] = True
    original = np.frombuffer(source[28 + length:], dtype=np.uint8)
    changed = np.frombuffer(binary, dtype=np.uint8) != original
    assert not np.any(changed & ~allowed_bytes), 'Only selected skin weights/joint indices may change'
    assert min(counts.values()) > 50, 'No exposed calf region found'
    metadata = {'version': 1, 'sourceSha256': hashlib.sha256(source).hexdigest(), 'vertices': counts,
                'scope': 'Exposed calf skin follows shin and thigh instead of pelvis; boot soles and skirt preserved',
                'sharedAcrossPlatforms': True}
    gltf.setdefault('extras', {})['vaClaudeLegSkinning'] = metadata
    raw = json.dumps(gltf, ensure_ascii=False, separators=(',', ':')).encode()
    raw += b' ' * (-len(raw) % 4)
    result = (struct.pack('<4sII', b'glTF', 2, 28 + len(raw) + len(binary)) +
              struct.pack('<I4s', len(raw), b'JSON') + raw + struct.pack('<I4s', len(binary), b'BIN\0') + binary)
    return result, metadata


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    result, metadata = repair(args.input.read_bytes())
    args.output.write_bytes(result)
    print(json.dumps(metadata, ensure_ascii=False))
