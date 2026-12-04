"""Extend the matching garment artwork over DeepSeek's central colour seam.

Bake colours from the same VRM's existing rainbow or pearl-lace garment into
its existing body UV atlas. The material remains fully opaque; geometry,
UV coordinates, skin weights, head, tail and expressions are retained.
"""
import argparse
import hashlib
import importlib.util
import json
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('va_vrm_buffers', ROOT / 'scripts/hunyuan-vrm.py')
vrm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vrm)


def smooth(value):
    value = np.clip(value, 0, 1)
    return value * value * (3 - 2 * value)


def raster_region(points, faces, uv, size, center, top):
    position = np.zeros((size, size, 3), dtype=np.float32)
    covered = np.zeros((size, size), dtype=bool)
    triangles = points[faces]
    low, high = triangles.min(1), triangles.max(1)
    selected = ((low[:, 0] < center + .065) & (high[:, 0] > center - .065) &
                (low[:, 1] < top + .085) & (high[:, 1] > .455))
    pixels = uv * size - .5
    for triangle in faces[selected]:
        a, b, c = pixels[triangle]
        lo = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int), 0)
        hi = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int), size - 1)
        if np.any(hi < lo):
            continue
        yy, xx = np.mgrid[lo[1]:hi[1] + 1, lo[0]:hi[0] + 1]
        denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(denominator) < 1e-8:
            continue
        w0 = ((b[1] - c[1]) * (xx - c[0]) + (c[0] - b[0]) * (yy - c[1])) / denominator
        w1 = ((c[1] - a[1]) * (xx - c[0]) + (a[0] - c[0]) * (yy - c[1])) / denominator
        w2 = 1 - w0 - w1
        valid = (w0 >= -1e-5) & (w1 >= -1e-5) & (w2 >= -1e-5)
        rows, cols = yy[valid], xx[valid]
        position[rows, cols] = np.stack([w0[valid], w1[valid], w2[valid]], axis=1) @ points[triangle]
        covered[rows, cols] = True
    return position, covered


def repair(source, output):
    asset = vrm.Glb(source.read_bytes())
    if asset.g.get('extras', {}).get('vaGroinGarmentRepair'):
        raise ValueError('This VRM already contains the baked repair; use its original input to rebuild')
    name = asset.g['extensions']['VRMC_vrm']['meta']['name']
    if 'Hunyuan V3' not in name:
        raise ValueError('This repair only applies to the inspected DeepSeek Hunyuan V3 bodies')
    primitive = asset.g['meshes'][3]['primitives'][0]
    points = asset.read(primitive['attributes']['POSITION'])
    faces = asset.read(primitive['indices']).reshape(-1, 3)
    uv = asset.read(primitive['attributes']['TEXCOORD_0'])
    material = asset.g['materials'][primitive['material']]
    texture = material['pbrMetallicRoughness']['baseColorTexture']['index']
    image = asset.g['images'][asset.g['textures'][texture]['source']]
    view = asset.g['bufferViews'][image['bufferView']]
    start = view.get('byteOffset', 0)
    original_png = bytes(asset.binary[start:start + view['byteLength']])
    pixels = np.array(Image.open(BytesIO(original_png)).convert('RGB'))
    if pixels.shape[0] != pixels.shape[1]:
        raise ValueError('Expected a square UV atlas')
    size = pixels.shape[0]
    center = .001952
    top = .5215 if 'Swimwear' in name else .5115
    position, covered = raster_region(points, faces, uv, size, center, top)
    p = position[covered]
    rgb = pixels[covered].astype(float)
    x, y, z = p.T
    distance = abs(x - center)
    swimwear = 'Swimwear' in name
    if swimwear:
        fabric = ((abs(rgb[:, 1] - rgb[:, 2]) > 20) |
                  (rgb[:, 0] - rgb[:, 1] < 12) | (rgb[:, 0] - rgb[:, 2] > 60))
    else:
        fabric = ((rgb[:, 0] - rgb[:, 1] < 20) & (rgb[:, 0] - rgb[:, 2] < 15))
    donor = ((distance < .05) & (y > top + .012) & (y < top + .08) & fabric)
    if donor.sum() < 100:
        raise ValueError('Insufficient matching garment texels')
    # Reflect the lower strip into the existing garment above it. Resampling
    # its own painted surface retains the rainbow gradient or floral pattern.
    query = p.copy()
    query[:, 0] = center + (x - center) * 1.7
    query[:, 1] = top + .016 + np.clip(top - y, 0, .055) * .7
    query[:, 2] = np.where(z > .08, .14, .025)
    distances, indices = cKDTree(p[donor]).query(query, k=4, workers=2)
    weights = 1 / np.maximum(distances, 1e-6) ** 2
    weights /= weights.sum(1, keepdims=True)
    colour = (rgb[donor][indices] * weights[:, :, None]).sum(1)
    radius = .0028 + .0072 * smooth((y - .478) / .018)
    blend = (smooth((radius - distance) / .0015) *
             smooth((top + .006 - y) / .006) * smooth((y - .467) / .010))
    corrected = pixels.copy()
    corrected[covered] = np.rint(rgb * (1 - blend[:, None]) + colour * blend[:, None]).astype(np.uint8)
    changed = np.any(corrected != pixels, axis=2)
    distance_to_region, nearest = distance_transform_edt(~covered, return_indices=True)
    nr, nc = nearest
    padding = ((distance_to_region > 0) & (distance_to_region <= 4) & changed[nr, nc] &
               np.all(pixels == pixels[nr, nc], axis=2))
    corrected[padding] = corrected[nr[padding], nc[padding]]
    material['alphaMode'] = 'OPAQUE'
    material.pop('alphaCutoff', None)
    data = BytesIO()
    Image.fromarray(corrected).save(data, format='PNG')
    encoded = data.getvalue()
    # Replace the image's aligned storage in place; do not retain a second
    # unused body atlas in each delivered VRM.
    old_length = (view['byteLength'] + 3) // 4 * 4
    new_storage = encoded + b'\0' * (-len(encoded) % 4)
    delta = len(new_storage) - old_length
    asset.binary[start:start + old_length] = new_storage
    for other in asset.g['bufferViews']:
        if other.get('byteOffset', 0) > start:
            other['byteOffset'] += delta
    view['byteLength'] = len(encoded)
    image['mimeType'] = 'image/png'
    report = {'version': 1, 'kind': 'embedded-matching-garment-colour',
              'garment': 'rainbow-swimwear' if swimwear else 'white-pearl-floral-lace',
              'changedTexels': int(np.any(corrected != pixels, axis=2).sum()),
              'fullyOpaque': True,
              'originalTextureSha256': hashlib.sha256(original_png).hexdigest(),
              'textureSha256': hashlib.sha256(encoded).hexdigest(),
              'geometryUvsSkinningAndExpressionsUnchanged': True}
    asset.g.setdefault('extras', {})['vaGroinGarmentRepair'] = report
    output.parent.mkdir(parents=True, exist_ok=True)
    asset.save(output)
    return {'source': str(source), 'output': str(output), **report}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(repair(args.source, args.out), ensure_ascii=False, indent=2))
