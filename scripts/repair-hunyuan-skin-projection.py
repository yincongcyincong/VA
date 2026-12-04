"""Remove the two stray swimsuit projections from the exposed upper chest."""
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
spec = importlib.util.spec_from_file_location('vrm', ROOT / 'scripts/hunyuan-vrm.py')
vrm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vrm)


def raster_chest(points, faces, uv, size):
    positions = np.zeros((size, size, 3), dtype=np.float32)
    covered = np.zeros((size, size), dtype=bool)
    triangles = points[faces]
    low, high = triangles.min(1), triangles.max(1)
    selected = ((low[:, 0] < .058) & (high[:, 0] > -.054)
                & (low[:, 1] < .79) & (high[:, 1] > .705)
                & (high[:, 2] > .105))
    pixels = uv * size - .5
    for triangle in faces[selected]:
        a, b, c = pixels[triangle]
        lo = np.maximum(np.floor(pixels[triangle].min(0)).astype(int), 0)
        hi = np.minimum(np.ceil(pixels[triangle].max(0)).astype(int), size - 1)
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
        positions[rows, cols] = np.stack([w0[valid], w1[valid], w2[valid]], axis=1) @ points[triangle]
        covered[rows, cols] = True
    return positions, covered


def clean_projection(points, colors):
    """Inpaint cool artwork inside the bare V neckline from nearby clean skin."""
    x = abs(points[:, 0] - .001952)
    y, z = points[:, 1], points[:, 2]
    ellipse = ((x - .012) / .015) ** 2 + ((y - .738) / .020) ** 2
    neckline = .004 + .85 * (y - .716)
    exposed = (ellipse < 1) & (x > .002) & (x < neckline - .002) & (z > .112)
    r, g, b = colors.T
    artwork = exposed & (r - b < 20)
    skin = ((r > 210) & (g > 165) & (b > 155) & (r - g > 8) & (r - g < 55)
            & (r - b > 20) & (r - b < 60) & (abs(g - b) < 20))
    donor = skin & (x < .04) & (y > .755) & (y < .785) & (z > .105)
    if artwork.sum() < 100 or donor.sum() < 100:
        raise ValueError('The inspected chest projections or clean skin samples are missing')
    # Sample unoccluded skin just above each painted motif. The small depth
    # weight avoids importing the dark garment-edge shadow into the repair.
    def smooth(t):
        t = np.clip(t, 0, 1)
        return t * t * (3 - 2 * t)

    blend = (smooth((1.35 - ellipse) / .35) * smooth((neckline - .002 - x) / .003)
             * smooth((x - .001) / .002) * smooth((y - .721) / .004) * (z > .112))
    target = blend > 0
    query = points[target].copy()
    query[:, 1] = np.clip(query[:, 1] + .025, .757, .782)
    scale = np.array([1, 1, .2])
    distances, indices = cKDTree(points[donor] * scale).query(query * scale, k=24, workers=2)
    weights = 1 / np.maximum(distances, 1e-6) ** 2
    weights /= weights.sum(1, keepdims=True)
    result = colors.copy()
    clean = (colors[donor][indices] * weights[:, :, None]).sum(1)
    result[target] = colors[target] * (1 - blend[target, None]) + clean * blend[target, None]
    return result, artwork


def repair(source, output):
    if output.exists():
        raise FileExistsError(output)
    asset = vrm.Glb(source.read_bytes())
    name = asset.g['extensions']['VRMC_vrm']['meta']['name']
    if 'Swimwear Hunyuan V3' not in name or asset.g.get('extras', {}).get('vaChestSkinProjectionRepair'):
        raise ValueError('Requires the inspected swimwear V3 export before this texture repair')
    primitive = asset.g['meshes'][3]['primitives'][0]
    attrs = primitive['attributes']
    points = asset.read(attrs['POSITION'])
    faces = asset.read(primitive['indices']).reshape(-1, 3)
    uv = asset.read(attrs['TEXCOORD_0'])
    material = asset.g['materials'][primitive['material']]
    texture = material['pbrMetallicRoughness']['baseColorTexture']['index']
    image = asset.g['images'][asset.g['textures'][texture]['source']]
    view = asset.g['bufferViews'][image['bufferView']]
    start = view.get('byteOffset', 0)
    original_png = bytes(asset.binary[start:start + view['byteLength']])
    pixels = np.array(Image.open(BytesIO(original_png)).convert('RGB'))
    if pixels.shape[0] != pixels.shape[1]:
        raise ValueError('Expected the square body atlas')
    positions, covered = raster_chest(points, faces, uv, pixels.shape[0])
    colors, artwork = clean_projection(positions[covered], pixels[covered].astype(float))
    corrected = pixels.copy()
    corrected[covered] = np.rint(colors).astype(np.uint8)
    changed = np.any(corrected != pixels, axis=2)
    distance, nearest = distance_transform_edt(~covered, return_indices=True)
    nr, nc = nearest
    padding = ((distance > 0) & (distance <= 4) & changed[nr, nc]
               & np.all(pixels == pixels[nr, nc], axis=2))
    corrected[padding] = corrected[nr[padding], nc[padding]]
    data = BytesIO()
    Image.fromarray(corrected).save(data, format='PNG')
    encoded = data.getvalue()
    old_length = (view['byteLength'] + 3) // 4 * 4
    storage = encoded + b'\0' * (-len(encoded) % 4)
    delta = len(storage) - old_length
    asset.binary[start:start + old_length] = storage
    for other in asset.g['bufferViews']:
        if other.get('byteOffset', 0) > start:
            other['byteOffset'] += delta
    view['byteLength'] = len(encoded)
    report = {'version': 1, 'kind': 'remove-artwork-from-exposed-chest-skin',
              'changedTexels': int(np.any(corrected != pixels, axis=2).sum()),
              'artworkTexels': int(artwork.sum()),
              'originalTextureSha256': hashlib.sha256(original_png).hexdigest(),
              'textureSha256': hashlib.sha256(encoded).hexdigest(),
              'geometryUvsSkinningAndExpressionsUnchanged': True,
              'swimsuitArtworkPreserved': True}
    asset.g.setdefault('extras', {})['vaChestSkinProjectionRepair'] = report
    output.parent.mkdir(parents=True, exist_ok=True)
    asset.save(output)
    output.with_suffix('.body-texture.png').write_bytes(encoded)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(repair(args.source, args.out), indent=2))
