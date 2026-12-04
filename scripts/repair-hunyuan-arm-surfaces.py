"""Replace only generated arm surfaces, retaining the torso and its UV atlas."""
import argparse
import copy
import hashlib
import importlib.util
import json
import pathlib

import numpy as np
import trimesh
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree
ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('a', ROOT / 'scripts/hunyuan-deepseek-assemble.py')
assembly = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assembly)

def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)

def read_surface(asset):
    b = asset.g['meshes'][3]['primitives'][0]
    return ({k: asset.read(i) for k, i in b['attributes'].items()}, asset.read(b['indices']).reshape(-1, 3))

def blend_skin(j, w, amount):
    d = {}
    for ids, weights, scale in zip(j, w, amount):
        for q, f in zip(ids, weights):
            d[int(q)] = d.get(int(q), 0) + float(f * scale)
    best = sorted(d, key=d.get, reverse=True)[:4]
    best += [0] * (4 - len(best))
    ww = np.array([d.get(q, 0) for q in best])
    ww /= ww.sum()
    return (best, ww)

def clip_surface(attrs, faces, sign, seam, inside, arm_only=False):
    """Clip the upper-body arm component while interpolating UVs and skin weights. The 0.65 height limit leaves the separate hips and legs untouched."""
    arrays = {k: [q.copy() for q in asset] for k, asset in attrs.items()}
    out = []
    cache = {}

    def edge(i, j):
        key = tuple(sorted([i, j]))
        if key in cache:
            return cache[key]
        p, q = (attrs['POSITION'][i], attrs['POSITION'][j])
        t = (sign * seam - p[0]) / (q[0] - p[0])
        index = len(arrays['POSITION'])
        jj, ww = blend_skin(attrs['JOINTS_0'][[i, j]], attrs['WEIGHTS_0'][[i, j]], [1 - t, t])
        for k, values in arrays.items():
            values.append(np.array(jj) if k == 'JOINTS_0' else ww if k == 'WEIGHTS_0' else attrs[k][i] * (1 - t) + attrs[k][j] * t)
        cache[key] = index
        return index
    for tri in faces:
        if np.min(attrs['POSITION'][tri, 1]) < 0.65:
            if not arm_only:
                out.append(tri)
            continue
        poly = []
        for i, j in zip(tri, np.roll(tri, -1)):
            keep = attrs['POSITION'][i, 0] * sign <= seam if inside else attrs['POSITION'][i, 0] * sign >= seam
            nextkeep = attrs['POSITION'][j, 0] * sign <= seam if inside else attrs['POSITION'][j, 0] * sign >= seam
            if keep:
                poly.append(int(i))
            if keep != nextkeep:
                poly.append(edge(i, j))
        for i in range(1, len(poly) - 1):
            out.append([poly[0], poly[i], poly[i + 1]])
    faces = np.array(out, dtype=int)
    used = np.unique(faces)
    remap = np.zeros(len(arrays['POSITION']), int)
    remap[used] = np.arange(len(used))
    return ({k: np.asarray(asset)[used] for k, asset in arrays.items()}, remap[faces])

def boundary_ring(attrs, sign, seam):
    """Return welded boundary samples; UV seam duplicates retain their original attributes."""
    p = attrs['POSITION']
    ids = np.flatnonzero((abs(p[:, 0] - sign * seam) < 1e-06) & (p[:, 1] > 0.65))
    _, unique = np.unique(np.round(p[ids], 7), axis=0, return_index=True)
    if len(unique) < 12:
        raise ValueError('The expected shoulder boundary is missing')
    return ids[unique]

def ordered_ring(attrs, ids, center):
    angle = np.mod(np.arctan2(attrs['POSITION'][ids, 2] - center[1], attrs['POSITION'][ids, 1] - center[0]), 2 * np.pi)
    order = np.argsort(angle)
    return (ids[order], angle[order])

def sample_ring(attrs, ids, angles, theta):
    """Interpolate the donor cross section by angle, including its bone weights."""
    inds = np.searchsorted(angles, theta, side='right') % len(ids)
    prev = (inds - 1) % len(ids)
    left = angles[prev]
    right = angles[inds]
    right = np.where(right <= left, right + 2 * np.pi, right)
    tt = (np.where(theta < left, theta + 2 * np.pi, theta) - left) / (right - left)
    result = {}
    for k in attrs:
        if k in ['JOINTS_0', 'WEIGHTS_0']:
            continue
        result[k] = attrs[k][ids[prev]] * (1 - tt[:, None]) + attrs[k][ids[inds]] * tt[:, None]
    jw = [blend_skin(attrs['JOINTS_0'][[ids[i], ids[j]]], attrs['WEIGHTS_0'][[ids[i], ids[j]]], [1 - t, t]) for i, j, t in zip(prev, inds, tt)]
    result['JOINTS_0'] = np.array([x[0] for x in jw])
    result['WEIGHTS_0'] = np.array([x[1] for x in jw])
    return result

def write_surface(asset, attrs, faces, material):
    return {'attributes': {k: asset.append(vals, 'VEC' + str(vals.shape[1]), bounds=k == 'POSITION', component=5123 if k == 'JOINTS_0' else 5126) for k, vals in attrs.items()}, 'indices': asset.append(faces.reshape(-1, 1), 'SCALAR', component=5125), 'material': material}

def recompute_normals(attrs, faces):
    mesh = trimesh.Trimesh(attrs['POSITION'], faces, process=True)
    _, near = cKDTree(mesh.vertices).query(attrs['POSITION'])
    attrs['NORMAL'] = np.asarray(mesh.vertex_normals)[near]

def repair(source_path, output_path, outfit='swimwear'):
    """Graft the original articulated arms onto the generated swimwear torso. All coordinates are in this V3 export's bind space. Shoulder rings share positions and skin weights across primitives, so both players animate the same sealed surface."""
    if output_path.exists():
        raise FileExistsError(output_path)
    asset = assembly.reference.Glb(source_path.read_bytes())
    if asset.g.get('extras', {}).get('vaArmSurfaceRepair'):
        raise ValueError('Arm surfaces have already been repaired')
    if asset.g.get('extras', {}).get('vaHunyuanBody', {}).get('version') != 3:
        raise ValueError('Requires a Hunyuan V3 body')
    if outfit != 'swimwear' or 'Swimwear' not in asset.g['extensions']['VRMC_vrm']['meta']['name']:
        raise ValueError('This repair is validated only for the swimwear V3 body')
    donor, source_identity, source_commit = assembly.source_template(outfit)
    preserved = {str(i): assembly.fingerprint_mesh(asset, i) for i in range(3)}
    body, faces = read_surface(asset)
    source, sf = read_surface(donor)
    seam = 0.09
    gap = 0.001
    body, faces = clip_surface(body, faces, 1, seam - gap, True)
    body, faces = clip_surface(body, faces, -1, seam - gap, True)
    arms = []
    chains = assembly.arm_chains(asset)
    for chain, sign in zip(chains, [1, -1]):
        arm, af = clip_surface(source, sf, sign, seam + gap, False, True)
        sh, el, wr = chain['positions']
        center = sh[1:]
        dr, da = ordered_ring(arm, boundary_ring(arm, sign, seam + gap), center)
        br = boundary_ring(body, sign, seam - gap)
        p = body['POSITION']
        theta = np.mod(np.arctan2(p[:, 2] - center[1], p[:, 1] - center[0]), 2 * np.pi)
        boundary = sample_ring(arm, dr, da, theta)
        radial = np.linalg.norm(p[:, 1:] - center, axis=1)
        radial_target = np.linalg.norm(boundary['POSITION'][:, 1:] - center, axis=1)
        amount = smooth((p[:, 0] * sign - 0.045) / (seam - gap - 0.045)) * smooth((p[:, 1] - 0.68) / 0.035) * smooth((0.16 - p[:, 2]) / 0.04)
        amount[br] = 1
        ids = np.flatnonzero(amount > 0)
        ratio = np.clip(radial_target / np.maximum(radial, 1e-08), 0.35, 1.7)
        p[ids, 1:] = center + (p[ids, 1:] - center) * (1 + amount[ids] * (ratio[ids] - 1))[:, None]
        for i in ids:
            jj, ww = blend_skin(np.array([body['JOINTS_0'][i], boundary['JOINTS_0'][i]]), np.array([body['WEIGHTS_0'][i], boundary['WEIGHTS_0'][i]]), [1 - amount[i], amount[i]])
            body['JOINTS_0'][i] = jj
            body['WEIGHTS_0'][i] = ww
        x = arm['POSITION'][:, 0] * sign
        gain = 0.22 * np.exp(-((x - el[0] * sign) / 0.055) ** 2) * smooth((x - seam - gap) / 0.025)
        centerline = np.column_stack([np.interp(x, [sh[0] * sign, el[0] * sign, wr[0] * sign], [sh[k], el[k], wr[k]]) for k in [1, 2]])
        arm['POSITION'][:, 1:] = centerline + (arm['POSITION'][:, 1:] - centerline) * (1 + gain[:, None])
        linear = arm['COLOR_0'][:, :3]
        rgb = np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.maximum(linear, 0) ** (1 / 2.4) - 0.055) * 255
        bins = np.linspace(seam, abs(wr[0]) + 0.115, 65)
        centers = (bins[:-1] + bins[1:]) * 0.5
        medians = np.array([np.median(rgb[(x >= lo) & (x < hi)], axis=0) if np.any((x >= lo) & (x < hi)) else np.array([240, 218, 215]) for lo, hi in zip(bins[:-1], bins[1:])])
        medians = gaussian_filter1d(medians, 1.2, axis=0)
        median = np.column_stack([np.interp(x, centers, medians[:, k]) for k in range(3)])
        target = (np.array(assembly.face_skin_palette(asset)) + [2, 4, 3]) * 0.985
        rgb = np.clip(target + (rgb - median) * 0.35, 0, 255) / 255
        arm['COLOR_0'][:, :3] = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
        br, ba = ordered_ring(body, br, center)
        offset = len(arm['POSITION'])
        dr, da = ordered_ring(arm, dr, center)
        bridge = {k: body[k][br].copy() for k in ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0']}
        shade = sample_ring(arm, dr, da, ba)['COLOR_0']
        bridge['COLOR_0'] = shade
        for k in arm:
            arm[k] = np.vstack([arm[k], bridge[k]])
        n, m = (len(br), len(dr))
        i = j = 0
        extra = []
        while i < n or j < m:
            nb = ba[(i + 1) % n] + (2 * np.pi if i + 1 >= n else 0)
            nd = da[(j + 1) % m] + (2 * np.pi if j + 1 >= m else 0)
            b = offset + i % n
            d = int(dr[j % m])
            if i < n and (j >= m or nb <= nd):
                extra.append([b, offset + (i + 1) % n, d])
                i += 1
            else:
                extra.append([b, int(dr[(j + 1) % m]), d])
                j += 1
        af = np.vstack([af, np.array(extra)])
        mesh = trimesh.Trimesh(arm['POSITION'], af, process=False)
        mesh.fix_normals(multibody=True)
        af = np.asarray(mesh.faces)
        recompute_normals(arm, af)
        arms.append((arm, af))
    recompute_normals(body, faces)
    mat = copy.deepcopy(donor.g['materials'][donor.g['meshes'][3]['primitives'][0]['material']])
    mat['name'] = 'Restored articulated arm surface'
    asset.g['materials'].append(mat)
    mi = len(asset.g['materials']) - 1
    old = asset.g['meshes'][3]['primitives'][0]['material']
    asset.g['meshes'][3]['primitives'] = [write_surface(asset, body, faces, old)] + [write_surface(asset, ar, ff, mi) for ar, ff in arms]
    report = {'version': 1, 'kind': 'grafted-articulated-shoulder-and-arm-surface', 'source': source_identity, 'sourceCommit': source_commit, 'seam': seam, 'elbowVolumeGain': 0.22, 'originalSha256': hashlib.sha256(source_path.read_bytes()).hexdigest(), 'preservedMeshSha256': preserved, 'torsoTextureUnchanged': True}
    asset.g.setdefault('extras', {})['vaArmSurfaceRepair'] = report
    assert preserved == {str(i): assembly.fingerprint_mesh(asset, i) for i in range(3)}
    for primitive in asset.g['meshes'][3]['primitives']:
        attrs = primitive['attributes']
        weights = asset.read(attrs['WEIGHTS_0'])
        assert np.isfinite(asset.read(attrs['POSITION'])).all() and np.max(abs(weights.sum(1) - 1)) < 1e-05
    closure_spec = importlib.util.spec_from_file_location('va_hunyuan_closure', ROOT / 'scripts/seal-hunyuan-arm-surfaces.py')
    closure = importlib.util.module_from_spec(closure_spec)
    closure_spec.loader.exec_module(closure)
    closure.seal(asset)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    asset.save(output_path)
    return report
if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=pathlib.Path)
    parser.add_argument('--out', type=pathlib.Path, required=True)
    args = parser.parse_args()
    print(json.dumps(repair(args.source, args.out), ensure_ascii=False, indent=2))
