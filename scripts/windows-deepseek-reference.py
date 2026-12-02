"""Build the optional DeepSeek variants from the saved front/side/back concept sheets.

The original head, hair, expressions, topology and skin weights are retained.
Body cross sections are measured in the swimwear image; its painted skin is
sampled into linear vertex colours. Requires Git history, numpy and Pillow.
"""

import argparse
import hashlib
import json
import struct
from pathlib import Path
from subprocess import CalledProcessError, check_output

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'assets/optional-models/deepseek-reference-v2'
SOURCE_COMMIT = 'fbc2b9e7fc36ad0fbde9619fced70eacc0ff8511'
SCALE, GROUND, FRONT, BACK, SIDE = 949., 965., 327., 1212., 824.6
CENTER = .001952


class Glb:
    def __init__(self, raw):
        assert raw[:4] == b'glTF' and struct.unpack_from('<I', raw, 8)[0] == len(raw)
        length = struct.unpack_from('<I', raw, 12)[0]
        self.g = json.loads(raw[20:20 + length])
        self.binary = bytearray(raw[28 + length:])

    def read(self, index):
        a = self.g['accessors'][index]
        v = self.g['bufferViews'][a['bufferView']]
        dtype = {5126: '<f4', 5123: '<u2', 5125: '<u4', 5121: 'u1'}[a['componentType']]
        width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
        dt = np.dtype(dtype)
        result = np.ndarray((a['count'], width), dtype=dt, buffer=self.binary,
                            offset=v.get('byteOffset', 0) + a.get('byteOffset', 0),
                            strides=(v.get('byteStride', dt.itemsize * width), dt.itemsize)).copy()
        if a.get('normalized') and a['componentType'] != 5126:
            result = result.astype(float) / np.iinfo(dt).max
        return result

    def append(self, values, kind='VEC3', bounds=False, component=5126):
        values = np.asarray(values, dtype={5126: '<f4', 5123: '<u2', 5125: '<u4'}[component])
        self.binary.extend(b'\0' * (-len(self.binary) % 4))
        self.g['bufferViews'].append({'buffer': 0, 'byteOffset': len(self.binary), 'byteLength': values.nbytes})
        self.binary.extend(values.tobytes())
        a = {'bufferView': len(self.g['bufferViews']) - 1, 'componentType': component,
             'count': len(values), 'type': kind}
        if bounds:
            a.update(min=values.min(0).tolist(), max=values.max(0).tolist())
        self.g['accessors'].append(a)
        return len(self.g['accessors']) - 1

    def save(self, path):
        self.binary.extend(b'\0' * (-len(self.binary) % 4))
        self.g['buffers'][0]['byteLength'] = len(self.binary)
        js = json.dumps(self.g, ensure_ascii=False, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        raw = struct.pack('<4sII', b'glTF', 2, 28 + len(js) + len(self.binary))
        raw += struct.pack('<I4s', len(js), b'JSON') + js
        raw += struct.pack('<I4s', len(self.binary), b'BIN\0') + self.binary
        path.write_bytes(raw)


def smooth_profile(heights, values):
    order = np.argsort(heights)
    grid = np.linspace(0, .85, 851)
    samples = np.interp(grid, np.array(heights)[order], np.array(values)[order])
    samples = np.convolve(np.pad(samples, (5, 5), mode='edge'), np.ones(11) / 11, mode='valid')
    return lambda y: np.interp(y, grid, samples)


def components(mask, row, low, high):
    x = np.flatnonzero(mask[int(row), low:high]) + low
    return [c for c in np.split(x, np.flatnonzero(np.diff(x) > 1) + 1) if len(c) > 8]


class Reference:
    def __init__(self, path):
        self.image = np.array(Image.open(path).convert('RGB'), dtype=float) / 255
        r, g, b = self.image.transpose(2, 0, 1)
        self.skin = ((r > .78) & (r - g > .023) & (r - b > .039)
                     & (np.abs(g - b) < .06) & (b < g + .022)
                     & (r - g < .20) & (r - b < .26))
        self.lookups = {}

    def nearest(self, view):
        """Jump-flood nearest skin coordinates, solely for numerical colour lookup."""
        if view in self.lookups:
            return self.lookups[view]
        low, high = {'front': (90, 550), 'back': (980, 1460), 'side': (640, 840)}[view]
        valid = self.skin[:, low:high].copy()
        valid[:180] = False
        # Explicit garment regions supplement hue rejection: pastel yellow
        # bindings can otherwise satisfy a warm skin colour test.
        regions = {'front': [(225, 316, 255, 400), (395, 481, 235, 420)],
                   'back': [(280, 316, 1120, 1300), (392, 491, 1110, 1315)],
                   'side': [(235, 316, 640, 790), (395, 491, 680, 810)]}
        for top, bottom, left, right in regions[view]:
            valid[top:bottom, max(0, left-low):min(high-low, right-low)] = False
        yy, xx = np.indices(valid.shape, dtype=np.int32)
        nx = np.where(valid, xx, -10000)
        ny = np.where(valid, yy, -10000)
        step = 512
        while step:
            for dy, dx in [(0, step), (0, -step), (step, 0), (-step, 0),
                           (step, step), (step, -step), (-step, step), (-step, -step)]:
                tx, ty = np.clip(xx + dx, 0, valid.shape[1] - 1), np.clip(yy + dy, 0, valid.shape[0] - 1)
                cx, cy = nx[ty, tx], ny[ty, tx]
                better = (cx - xx) ** 2 + (cy - yy) ** 2 < (nx - xx) ** 2 + (ny - yy) ** 2
                nx = np.where(better, cx, nx)
                ny = np.where(better, cy, ny)
            step //= 2
        self.lookups[view] = (low, nx, ny)
        return low, nx, ny

    def sample(self, u, v, view, skin=True):
        if skin:
            low, nx, ny = self.nearest(view)
            x = np.clip(np.rint(u - low).astype(int), 0, nx.shape[1] - 1)
            y = np.clip(np.rint(v).astype(int), 0, nx.shape[0] - 1)
            return self.image[ny[y, x], nx[y, x] + low]
        x = np.clip(np.rint(u).astype(int), 0, self.image.shape[1] - 1)
        y = np.clip(np.rint(v).astype(int), 0, self.image.shape[0] - 1)
        return self.image[y, x]

    def painted_skin(self, p, normal):
        projected = p.copy()
        # The sheet uses an A pose. Project each T-pose arm around its shoulder.
        # Keep the actual asset in T pose for VRM's normalized humanoid rig.
        sign = np.where(p[:, 0] > CENTER, 1., -1.)
        shoulder = CENTER + sign * .06247
        arm = (np.abs(p[:, 0] - CENTER) > .072) & (p[:, 1] > .735)
        along = sign * (p[:, 0] - shoulder)
        across = p[:, 1] - .77111
        projected[arm, 0] = shoulder[arm] + sign[arm] * (along[arm] * np.sin(.44) + across[arm] * np.cos(.44))
        projected[arm, 1] = .77111 - along[arm] * np.cos(.44) + across[arm] * np.sin(.44)
        v = GROUND - SCALE * projected[:, 1]
        front = self.sample(FRONT + SCALE * (projected[:, 0] - CENTER), v, 'front')
        back = self.sample(BACK - SCALE * (projected[:, 0] - CENTER), v, 'back')
        side = self.sample(SIDE - SCALE * projected[:, 2], v, 'side')
        # A smooth cross-section direction avoids amplifying tiny triangulated
        # skin details into front/back paint discontinuities.
        mid = np.where(arm, .06833, np.interp(p[:, 1],
                       [.08, .2, .32, .48, .55, .65, .72, .8],
                       [.075, .068, .083, .093, .084, .096, .108, .065]))
        f = np.clip(.5 + (p[:, 2] - mid) / .06, 0, 1)[:, None]
        colour = front * f + back * (1 - f)
        sw = (np.abs(normal[:, 0]) ** 3 * .12)[:, None]
        colour = colour * (1 - sw) + side * sw
        # sRGB references must be converted to linear glTF vertex colours.
        return np.where(colour <= .04045, colour / 12.92, ((colour + .055) / 1.055) ** 2.4)


def body_profiles(source, reference):
    primitive = source.g['meshes'][3]['primitives'][0]
    p = source.read(primitive['attributes']['POSITION'])
    joints = source.read(primitive['attributes']['JOINTS_0']).astype(int)
    weights = source.read(primitive['attributes']['WEIGHTS_0'])
    names = [source.g['nodes'][i]['name'] for i in source.g['skins'][0]['joints']]
    arm = np.array(['Arm' in n or 'Hand' in n for n in names])[joints]
    p = p[np.sum(weights * arm, 1) < .3]
    heights = np.array([.08, .12, .16, .2, .24, .28, .31, .34, .38, .42, .46, .48, .5, .52, .54, .57, .60, .63, .65, .67, .69, .72, .75, .77, .79, .81])
    radius, centers, leg_radius, zlow, zhigh = [], [], [], [], []
    for y in heights:
        row = p[np.abs(p[:, 1] - y) < .004]
        right = row[row[:, 0] > CENTER, 0]
        lo, hi = right.min(), right.max()
        radius.append(hi - CENTER)
        centers.append((hi + lo) / 2 - CENTER)
        leg_radius.append((hi - lo) / 2)
        zlow.append(row[:, 2].min())
        zhigh.append(row[:, 2].max())
    src = {name: smooth_profile(heights, values) for name, values in
           [('radius', radius), ('center', centers), ('leg_radius', leg_radius), ('zlow', zlow), ('zhigh', zhigh)]}
    # Outer skin contour measured from the front reference, interpolating across
    # the opaque swimsuit. Coordinates stay in source image pixels for audit.
    torso_rows = [195, 205, 220, 235, 250, 270, 285, 305, 320, 340, 360, 380, 400, 420, 440, 460, 480]
    torso_edges = [(303, 353), (294, 361), (278, 379), (265, 391), (259, 396), (258, 397),
                   (261, 396), (269, 386), (274, 380), (279, 375), (272, 382), (259, 393),
                   (252, 401), (241, 410), (235, 415), (231, 419), (230, 419)]
    target_radius = smooth_profile((GROUND - np.array(torso_rows)) / SCALE,
                                   [(r - l) / (2 * SCALE) for l, r in torso_edges])
    leg_rows = [480, 500, 540, 580, 620, 660, 700, 740, 780, 820, 860, 900]
    leg_c, leg_r, landmarks = [], [], []
    for row in leg_rows:
        left = max(components(reference.skin, row, 228, 327), key=len)
        right = max(components(reference.skin, row, 328, 427), key=len)
        # Average the two legs so the sheet's slight standing asymmetry is not
        # baked into the neutral skeleton or amplified during animation.
        c = ((right[0] + right[-1]) / 2 - (left[0] + left[-1]) / 2) / (2 * SCALE)
        rad = ((right[-1] - right[0]) + (left[-1] - left[0])) / (4 * SCALE)
        leg_c.append(c); leg_r.append(rad)
        landmarks.append({'row': row, 'left': [int(left[0]), int(left[-1])], 'right': [int(right[0]), int(right[-1])]})
    target_c = smooth_profile((GROUND - np.array(leg_rows)) / SCALE, leg_c)
    target_r = smooth_profile((GROUND - np.array(leg_rows)) / SCALE, leg_r)
    side_rows = [195, 220, 240, 260, 280, 300, 320, 340, 380, 420, 460, 500, 540, 600, 650, 700, 750, 800, 850, 900]
    # Front/back visible skin bounds in the side view. The waist is not inferred
    # from the hanging hand or the opaque bust material.
    side_edges = [(744, 785), (721, 789), (692, 790), (666, 790), (663, 789), (680, 785),
                  (697, 778), (697, 775), (684, 779), (686, 799), (687, 803), (686, 787),
                  (691, 784), (706, 775), (716, 775), (728, 790), (733, 792), (739, 783), (742, 777), (735, 781)]
    target_low = smooth_profile((GROUND - np.array(side_rows)) / SCALE, [(SIDE - r) / SCALE for l, r in side_edges])
    target_high = smooth_profile((GROUND - np.array(side_rows)) / SCALE, [(SIDE - l) / SCALE for l, r in side_edges])
    return src, (target_radius, target_c, target_r, target_low, target_high), landmarks


def reshape(p, src, target):
    q = p.astype(float).copy()
    y, x = p[:, 1], p[:, 0] - CENTER
    radius, center, leg_radius, low, high = target
    # Smoothly join individual leg sections to the single pelvis section.
    t = np.clip((y - .488) / .038, 0, 1)
    t = t * t * (3 - 2 * t)
    leg = np.sign(x) * center(y) + (x - np.sign(x) * src['center'](y)) * np.clip(leg_radius(y) / src['leg_radius'](y), .75, 1.65)
    torso = x * np.clip(radius(y) / src['radius'](y), .65, 1.4)
    revised_x = leg * (1 - t) + torso * t
    # Arms and fingers already have a coherent authored shape. Preserve them,
    # blending at the shoulder; also preserve the original head/neck join.
    arm_preserve = np.clip((np.abs(x) - .065) / .05, 0, 1) * np.clip((y - .725) / .035, 0, 1)
    amount = (1 - arm_preserve) * np.clip((.805 - y) / .03, 0, 1) * np.clip((y - .075) / .035, 0, 1)
    q[:, 0] += (revised_x - x) * amount
    z = (p[:, 2] - src['zlow'](y)) / np.maximum(src['zhigh'](y) - src['zlow'](y), .02)
    revised_z = low(y) + z * (high(y) - low(y))
    q[:, 2] += (revised_z - p[:, 2]) * amount
    return q


def normals(p, indices):
    triangles = indices.reshape(-1, 3).astype(int)
    face = np.cross(p[triangles[:, 1]] - p[triangles[:, 0]], p[triangles[:, 2]] - p[triangles[:, 0]])
    n = np.zeros_like(p)
    for slot in range(3):
        np.add.at(n, triangles[:, slot], face)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def smooth_colours(colour, indices, iterations=16):
    edges = indices.reshape(-1, 3).astype(int)
    # Diffuse reference lookup discontinuities across actual mesh edges. Broad
    # reference details (kneecaps, collarbone, calf shading) remain intact.
    degree = np.bincount(edges.ravel(), minlength=len(colour)).clip(1)[:, None]
    painted = colour.copy()
    for _ in range(iterations):
        total = np.zeros_like(colour)
        for k in range(3):
            np.add.at(total, edges[:, k], painted[edges[:, (k+1) % 3]] + painted[edges[:, (k+2) % 3]])
        painted = .12 * colour + .88 * total / (2 * degree)
    return painted


def fit_lining(p, surface):
    """Fit the lifted cup to the measured, reshaped body, retaining clearance."""
    mask = (p[:, 1] > .67) & (p[:, 2] > .105)
    indexes = np.flatnonzero(mask)
    for start in range(0, len(indexes), 128):
        chunk = indexes[start:start+128]
        distance = ((p[chunk, None, :2] - surface[None, :, :2]) ** 2).sum(2)
        nearest = np.argpartition(distance, 4, axis=1)[:, :4]
        weights = 1 / np.maximum(np.take_along_axis(distance, nearest, axis=1), 1e-9)
        z = (surface[nearest, 2] * weights).sum(1) / weights.sum(1)
        p[chunk, 2] = z + .0023
    return p


def reference_cups(a, body, p, n, reference):
    """Drape the reference neckline on the actual body, sharing skin weights."""
    triangles = a.read(body['indices']).reshape(-1, 3).astype(int)
    center = p[triangles].mean(1)
    u = FRONT + SCALE * (center[:, 0] - CENTER)
    # Pixel landmarks trace the scalloped, opaque cup edge in the reference.
    edge_u = [245, 259, 269, 278, 290, 301, 310, 319, 328, 340, 353, 367, 384, 396, 410]
    edge_v = [295, 270, 256, 251, 254, 263, 276, 282, 278, 259, 252, 251, 259, 271, 295]
    front_top = (GROUND - np.interp(u, edge_u, edge_v)) / SCALE
    zmid = .085
    facing = np.clip((center[:, 2] - zmid) / .04, 0, 1)
    top = .707 * (1-facing) + front_top * facing
    keep = ((center[:, 1] >= .684) & (center[:, 1] <= top)
            & (np.abs(center[:, 0] - CENTER) < .104))
    ids = triangles[keep].reshape(-1)
    v = p[ids] + n[ids] * .0018
    front = np.repeat(facing[keep] > .30, 3)
    uv = np.column_stack([np.where(front, FRONT + SCALE * (v[:, 0] - CENTER),
                                   BACK - SCALE * (v[:, 0] - CENTER)), GROUND - SCALE * v[:, 1]])
    uv[:, 0] = np.where(front, np.clip(uv[:, 0], 260, 395), np.clip(uv[:, 0], 1143, 1280))
    uv[:, 1] = np.where(front, np.clip(uv[:, 1], 251, 315), np.clip(uv[:, 1], 296, 315))
    # At grazing angles a planar projection reaches hair outside the garment.
    # Snap only these UV samples to actual pale lace pixels on the same row.
    r, g, b = reference.image.transpose(2, 0, 1)
    lace = (r > .68) & (g > .65) & (b > .72) & (b > g + .005) & ((np.maximum(r,b)-g) < .20)
    for is_front, left, right, top, bottom in [(True,260,396,251,316), (False,1140,1282,296,316)]:
        rows = np.rint(uv[:,1]).astype(int)
        for row in range(top,bottom):
            cols = np.flatnonzero(lace[row,left:right])+left
            if not len(cols):
                cols = np.flatnonzero(lace[max(top,row-1):min(bottom,row+2),left:right].any(0))+left
            if not len(cols):
                cols=np.array([(left+right)//2])
            selected = np.flatnonzero((front == is_front) & (rows == row))
            if len(selected):
                closest = np.abs(uv[selected,0,None]-cols).argmin(1)
                uv[selected,0]=cols[closest]
    uv /= [1536, 1024]
    image_bytes = (OUTPUT / 'pearl-lace-concept.png').read_bytes()
    a.binary.extend(b'\0' * (-len(a.binary) % 4))
    a.g['bufferViews'].append({'buffer': 0, 'byteOffset': len(a.binary), 'byteLength': len(image_bytes)})
    a.binary.extend(image_bytes)
    a.g['images'].append({'bufferView': len(a.g['bufferViews'])-1, 'mimeType': 'image/png', 'name': 'Pearl Lace reference painting'})
    a.g['textures'].append({'source': len(a.g['images'])-1})
    a.g['materials'].append({'name': 'Pearl lace | reference image on fitted opaque lining', 'doubleSided': True,
        'pbrMetallicRoughness': {'baseColorFactor': [1,1,1,1], 'metallicFactor': 0, 'roughnessFactor': .92,
                               'baseColorTexture': {'index': len(a.g['textures'])-1}},
        'extensions': {'KHR_materials_unlit': {}}})
    attributes = {'POSITION': a.append(v, bounds=True), 'NORMAL': a.append(n[ids]),
                  'TEXCOORD_0': a.append(uv, 'VEC2'),
                  'JOINTS_0': a.append(a.read(body['attributes']['JOINTS_0'])[ids], 'VEC4', component=5123),
                  'WEIGHTS_0': a.append(a.read(body['attributes']['WEIGHTS_0'])[ids], 'VEC4')}
    return {'attributes': attributes, 'indices': a.append(np.arange(len(ids)).reshape(-1,1), 'SCALAR', component=5125),
            'material': len(a.g['materials'])-1}


def local_matrix(node):
    if 'matrix' in node:
        return np.array(node['matrix']).reshape(4, 4).T
    x, y, z, w = node.get('rotation', [0, 0, 0, 1])
    m = np.eye(4)
    m[:3, :3] = np.array([[1 - 2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                          [2*(x*y+z*w), 1 - 2*(x*x+z*z), 2*(y*z-x*w)],
                          [2*(x*z-y*w), 2*(y*z+x*w), 1 - 2*(x*x+y*y)]]) @ np.diag(node.get('scale', [1, 1, 1]))
    m[:3, 3] = node.get('translation', [0, 0, 0])
    return m


def rebind(asset):
    nodes = asset.g['nodes']
    parents = {child: i for i, node in enumerate(nodes) for child in node.get('children', [])}
    def world(i):
        return world(parents[i]) @ local_matrix(nodes[i]) if i in parents else local_matrix(nodes[i])
    human = asset.g['extensions']['VRMC_vrm']['humanoid']['humanBones']
    # Put the flexion joints at the visible reference kneecaps. Compensating the
    # child translation preserves each foot and all the small toe bones.
    for side in ['left', 'right']:
        knee, foot = [human[side + part]['node'] for part in ['LowerLeg', 'Foot']]
        old_foot = world(foot)[:3, 3].copy()
        position = world(knee)[:3, 3].copy()
        position[1], position[2] = .322, .092
        nodes[knee]['translation'] = (np.linalg.inv(world(parents[knee])) @ np.r_[position, 1])[:3].tolist()
        nodes[foot]['translation'] = (np.linalg.inv(world(parents[foot])) @ np.r_[old_foot, 1])[:3].tolist()
    for skin in asset.g['skins']:
        matrices = np.array([np.linalg.inv(world(joint)).T.reshape(16) for joint in skin['joints']])
        skin['inverseBindMatrices'] = asset.append(matrices, 'MAT4')
        assert np.max([np.abs(world(j) @ m.reshape(4, 4).T - np.eye(4)).max()
                       for j, m in zip(skin['joints'], matrices)]) < 1e-6


def original_model(source_path):
    spec = f'{SOURCE_COMMIT}:{source_path}'
    try:
        return Glb(check_output(['git', 'show', spec], cwd=ROOT))
    except CalledProcessError as error:
        raise SystemExit(f'Cannot read {spec}. Use a Git checkout with the original model commit.') from error


def build(flavour, a, source_path, reference, profiles):
    src, target, landmarks = profiles
    body = a.g['meshes'][3]['primitives'][0]
    body_positions = reshape(a.read(body['attributes']['POSITION']), src, target)
    body_normals = normals(body_positions, a.read(body['indices']))
    surface_mask = ((body_positions[:, 1] > .64) & (body_positions[:, 1] < .79)
                    & (np.abs(body_positions[:, 0] - CENTER) < .105) & (body_normals[:, 2] > .2))
    surface = body_positions[surface_mask][::2]
    retained = []
    for primitive in a.g['meshes'][3]['primitives']:
        attributes = primitive['attributes']
        original = a.read(attributes['POSITION'])
        p = reshape(original, src, target)
        material = a.g['materials'][primitive['material']]
        if flavour == 'pearl-lace':
            if material['name'].startswith(('Sheer white lace', 'Raised scalloped')):
                continue
            if material['name'].startswith(('White embroidered lace', 'Powder blue ribbon')):
                triangles = a.read(primitive['indices']).reshape(-1,3)
                keep = original[triangles,1].mean(1) < .64
                primitive['indices'] = a.append(triangles[keep].reshape(-1,1), 'SCALAR', component=5125)
        retained.append(primitive)
        if flavour == 'pearl-lace' and material['name'].startswith((
                'White embroidered lace', 'Sheer white lace', 'Raised scalloped')):
            # Match the reference's lined cup height; the old neckline stopped
            # below the upper bust. Keep the lower band and briefs in place.
            lift = np.clip((original[:, 1] - .665) / .055, 0, 1)
            lift = lift * lift * (3 - 2 * lift)
            p[:, 1] += lift * (.026 if material['name'].startswith('White embroidered') else .015)
            p = fit_lining(p, surface)
        n = normals(p, a.read(primitive['indices']))
        attributes['POSITION'] = a.append(p, bounds=True)
        attributes['NORMAL'] = a.append(n)
        if material['name'].startswith('Skin |'):
            colour = reference.painted_skin(p, n)
            colour = smooth_colours(colour, a.read(primitive['indices']))
            if 'COLOR_0' in attributes:
                old = a.read(attributes['COLOR_0'])[:, :3]
                fade = np.clip((.813 - p[:, 1]) / .035, 0, 1)[:, None]
                colour = colour * fade + old * (1 - fade)
            attributes['COLOR_0'] = a.append(colour)
            material['name'] = 'Skin | painted from DeepSeek concept views'
        elif 'COLOR_0' in attributes:
            colour = a.read(attributes['COLOR_0'])
            # Preserve authored lace UV detail and colour, while carrying over
            # the broad, painted leg lighting from the matching outfit sheet.
            if material['name'].startswith('White stockings'):
                v = GROUND - SCALE * p[:, 1]
                front = reference.sample(FRONT + SCALE * (p[:, 0] - CENTER), v, 'front', skin=False)
                valid = (front.min(1) > .62) & ((front.max(1) - front.min(1)) < .22)
                linear = np.where(front <= .04045, front / 12.92, ((front + .055) / 1.055) ** 2.4)
                colour[valid, :3] = .35 * colour[valid, :3] + .65 * linear[valid]
                attributes['COLOR_0'] = a.append(colour, 'VEC4' if colour.shape[1] == 4 else 'VEC3')
    if flavour == 'pearl-lace':
        retained.append(reference_cups(a, body, body_positions, body_normals, reference))
    a.g['meshes'][3]['primitives'] = retained
    rebind(a)
    meta = a.g['extensions']['VRMC_vrm']['meta']
    meta['name'] = 'DeepSeek - ' + ('Rainbow Tide' if flavour == 'swimwear' else 'Pearl Lace') + ' Reference V2 Windows'
    meta['version'] = 'Windows image-reference body 2.0'
    meta['authors'].append('VA contributors (image-reference body and painted skin)')
    a.g.setdefault('extras', {})['vaWindowsImageReference'] = {
        'version': 2, 'image': reference.path if hasattr(reference, 'path') else flavour + '-concept.png',
        'projection': {'pixelsPerUnit': SCALE, 'groundY': GROUND, 'frontX': FRONT, 'backX': BACK, 'sideX': SIDE},
        'skinMethod': 'Front/back/side reference pixel samples in linear vertex colours',
        'legContourMeasurements': landmarks,
    }
    filename = 'DeepSeek-' + ('Swimwear' if flavour == 'swimwear' else 'Pearl-Lace') + '-Reference-V2.vrm'
    a.save(OUTPUT / filename)
    return {'file': filename, 'bytes': (OUTPUT / filename).stat().st_size,
            'sha256': hashlib.sha256((OUTPUT / filename).read_bytes()).hexdigest(),
            'source': source_path, 'sourceCommit': SOURCE_COMMIT, 'meta': meta['name']}


def main():
    global OUTPUT
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    OUTPUT = args.output.resolve()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    swim = Reference(OUTPUT / 'swimwear-concept.png')
    pearl = Reference(OUTPUT / 'pearl-lace-concept.png')
    swim_source = 'assets/optional-models/deepseek-swimwear/DeepSeek-Swimwear.vrm'
    pearl_source = 'assets/optional-models/deepseek-pearl-lace/DeepSeek-Pearl-Lace.vrm'
    swim_model = original_model(swim_source)
    profiles = body_profiles(swim_model, swim)
    result = [build('swimwear', swim_model, swim_source, swim, profiles),
              build('pearl-lace', original_model(pearl_source), pearl_source, pearl, profiles)]
    (OUTPUT / 'models.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
