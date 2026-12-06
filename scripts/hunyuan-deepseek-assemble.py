"""Attach a generated clothed body to the untouched DeepSeek head and tail.

Run only after inspecting the raw Hunyuan mesh. Outputs a separate draft VRM;
never replaces or publishes the existing models automatically.
"""
import argparse
import copy
import hashlib
import importlib.util
import json
import os
import subprocess
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree
import trimesh

ROOT = Path(__file__).resolve().parents[1]
MODEL_ROOT = Path(os.environ.get('VA_MODEL_ASSETS', ROOT.parent / 'VA-models'))
ASSETS = MODEL_ROOT / 'assets/optional-models/deepseek-hunyuan-v3'
spec = importlib.util.spec_from_file_location('va_reference', ROOT / 'scripts/hunyuan-vrm.py')
reference = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reference)


def source_template(outfit):
    """Read the pinned identity template without restoring retired delivery files."""
    manifest = json.loads((ASSETS / 'reference-spec.json').read_text(encoding='utf8'))
    source = manifest['sourceModels'][outfit]
    raw = subprocess.run(
        ['git', '-c', f'safe.directory={ROOT.as_posix()}', 'show',
         f"{manifest['sourceCommit']}:{source}"],
        cwd=ROOT, check=True, capture_output=True).stdout
    if hashlib.sha256(raw).hexdigest() != manifest['sourceModelSha256'][outfit]:
        raise ValueError(f'Historical identity template checksum mismatch: {outfit}')
    return reference.Glb(raw), source, manifest['sourceCommit']


def world_matrices(asset):
    nodes = asset.g['nodes']
    parents = {child: i for i, node in enumerate(nodes) for child in node.get('children', [])}
    cache = {}
    def world(i):
        if i not in cache:
            local = reference.local_matrix(nodes[i])
            cache[i] = world(parents[i]) @ local if i in parents else local
        return cache[i]
    return world


def arm_transforms(asset):
    skin = asset.g['skins'][0]
    world = world_matrices(asset)
    human = asset.g['extensions']['VRMC_vrm']['humanoid']['humanBones']
    nodes = asset.g['nodes']
    def children(i):
        result = {i}
        for child in nodes[i].get('children', []):
            result.update(children(child))
        return result
    transforms = []
    for side, angle in [('left', -55), ('right', 55)]:
        root = human[side + 'UpperArm']['node']
        descendants = children(root)
        indices = np.array([i in descendants for i in skin['joints']])
        angle = np.deg2rad(angle)
        c, s = np.cos(angle), np.sin(angle)
        rotation = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
        pivot = world(root)[:3, 3]
        transforms.append((indices, rotation, pivot - rotation @ pivot))
    return transforms


def arm_chains(asset):
    world = world_matrices(asset)
    human = asset.g['extensions']['VRMC_vrm']['humanoid']['humanBones']
    skin = asset.g['skins'][0]
    def descendants(index):
        result = {index}
        for child in asset.g['nodes'][index].get('children', []):
            result.update(descendants(child))
        return result
    chains = []
    for side in ['left', 'right']:
        nodes = [human[side + part]['node'] for part in ['UpperArm', 'LowerArm', 'Hand']]
        arm = descendants(nodes[0])
        chains.append({'side': side, 'positions': [world(node)[:3, 3] for node in nodes],
                       'joints': [i for i, node in enumerate(skin['joints']) if node in arm]})
    return chains


def arm_weights(joints, weights, transforms):
    return [(mask[joints] * weights).sum(1) for mask, _, _ in transforms]


def to_a_pose(points, joints, weights, transforms):
    result = points.copy()
    for amount, (_, rotation, translation) in zip(arm_weights(joints, weights, transforms), transforms):
        result += amount[:, None] * (points @ rotation.T + translation - points)
    return result


def transfer_skin(points, source, joints, weights):
    distances, nearest = cKDTree(source).query(points, k=4, workers=2)
    influence = 1 / np.maximum(distances, 1e-5) ** 2
    influence /= influence.sum(1, keepdims=True)
    output_joints = np.zeros((len(points), 4), dtype=np.uint16)
    output_weights = np.zeros((len(points), 4), dtype=np.float32)
    joint_count = int(joints.max()) + 1
    for start in range(0, len(points), 4096):
        indexes = nearest[start:start + 4096]
        combined = np.zeros((len(indexes), joint_count), dtype=np.float32)
        candidates = joints[indexes].reshape(len(indexes), -1)
        values = (weights[indexes] * influence[start:start + len(indexes), :, None]).reshape(len(indexes), -1)
        np.add.at(combined, (np.arange(len(indexes))[:, None], candidates), values)
        best = np.argsort(combined, axis=1)[:, -4:][:, ::-1]
        best_weights = np.take_along_axis(combined, best, axis=1)
        output_joints[start:start + len(indexes)] = best
        output_weights[start:start + len(indexes)] = best_weights / best_weights.sum(1, keepdims=True)
    return output_joints, output_weights, float(np.quantile(distances[:, 0], .95))


def to_t_pose(points, joints, weights, transforms):
    matrices = np.broadcast_to(np.eye(3), (len(points), 3, 3)).copy()
    translated = points.copy()
    for amount, (_, rotation, translation) in zip(arm_weights(joints, weights, transforms), transforms):
        matrices += amount[:, None, None] * (rotation - np.eye(3))
        translated -= amount[:, None] * translation
    return np.linalg.solve(matrices, translated[..., None])[..., 0]


def stabilize_shoe_weights(asset, points, joints, weights):
    """Keep the sole/toes together; blend smoothly into the ankle above it."""
    human = asset.g['extensions']['VRMC_vrm']['humanoid']['humanBones']
    skin = asset.g['skins'][0]
    joint_count = len(skin['joints'])
    for side, sign in [('left', 1), ('right', -1)]:
        selected = np.flatnonzero((points[:, 1] < .095) & ((points[:, 0] - .001952) * sign >= 0))
        if not len(selected):
            continue
        foot = skin['joints'].index(human[side + 'Foot']['node'])
        amount = np.clip((.095 - points[selected, 1]) / .03, 0, 1)
        amount = amount * amount * (3 - 2 * amount)
        combined = np.zeros((len(selected), joint_count), dtype=np.float32)
        np.add.at(combined, (np.arange(len(selected))[:, None], joints[selected]),
                  weights[selected] * (1 - amount[:, None]))
        combined[:, foot] += amount
        best = np.argsort(combined, axis=1)[:, -4:][:, ::-1]
        values = np.take_along_axis(combined, best, axis=1)
        joints[selected] = best
        weights[selected] = values / values.sum(1, keepdims=True)


def fingerprint_mesh(asset, mesh_index):
    digest = hashlib.sha256()
    mesh = asset.g['meshes'][mesh_index]
    digest.update(json.dumps(mesh, sort_keys=True).encode())
    for primitive in mesh['primitives']:
        for accessor in list(primitive['attributes'].values()) + [primitive['indices']]:
            digest.update(asset.read(accessor).tobytes())
        for target in primitive.get('targets', []):
            for accessor in target.values():
                digest.update(asset.read(accessor).tobytes())
    return digest.hexdigest()


def face_skin_palette(asset):
    samples = []
    for primitive in asset.g['meshes'][1]['primitives']:
        material = asset.g['materials'][primitive['material']]
        if not material['name'].startswith('Toon face'):
            continue
        texture = material['emissiveTexture']['index']
        image = asset.g['images'][asset.g['textures'][texture]['source']]
        view = asset.g['bufferViews'][image['bufferView']]
        offset = view.get('byteOffset', 0)
        pixels = np.array(Image.open(BytesIO(asset.binary[offset:offset + view['byteLength']])).convert('RGB'))
        uv = asset.read(primitive['attributes']['TEXCOORD_0'])
        x = np.clip((uv[:, 0] * pixels.shape[1]).astype(int), 0, pixels.shape[1] - 1)
        y = np.clip((uv[:, 1] * pixels.shape[0]).astype(int), 0, pixels.shape[0] - 1)
        colours = pixels[y, x].astype(float)
        r, g, b = colours.T
        selected = (r > 205) & (g > 165) & (r - g > 4) & (r - b > 10) & (r - b < 70)
        samples.extend(colours[selected].tolist())
    if not samples:
        raise ValueError('Cannot find the original face skin palette')
    return np.median(samples, axis=0).tolist()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--outfit', choices=['swimwear', 'pearl-lace'], required=True)
    parser.add_argument('--mesh', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--texture-size', type=int, default=2048)
    parser.add_argument('--original-hands', action='store_true', help='Preserve original finger topology and articulate it with the original rig')
    parser.add_argument('--smooth', type=int, default=0, help='Taubin smoothing iterations before rigging the generated surface')
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError(f'Refusing to overwrite {args.output}')
    label = 'Swimwear' if args.outfit == 'swimwear' else 'Pearl-Lace'
    asset, source_path, source_commit = source_template(args.outfit)
    preserved = {str(i): fingerprint_mesh(asset, i) for i in [0, 1, 2]}
    expressions = copy.deepcopy(asset.g['extensions']['VRMC_vrm'].get('expressions'))
    body = asset.g['meshes'][3]['primitives'][0]
    positions = asset.read(body['attributes']['POSITION'])
    joints = asset.read(body['attributes']['JOINTS_0']).astype(int)
    weights = asset.read(body['attributes']['WEIGHTS_0'])
    transforms = arm_transforms(asset)
    template = to_a_pose(positions, joints, weights, transforms)
    mesh = trimesh.load(args.mesh, force='mesh', process=True)
    components = mesh.split(only_watertight=False)
    largest = max(components, key=lambda part: part.area)
    surface = cKDTree(largest.vertices)
    height = np.ptp(largest.vertices[:, 1])
    retained = [largest]
    for part in components:
        if part is largest or part.area < largest.area * .0001:
            continue
        # Separate shoes and fabric details are legitimate components. Keep
        # close accessories while rejecting distant floaters and floor slabs.
        span = part.extents
        floor = span[1] < height * .02 and span[0] > largest.extents[0] * .5
        distance = surface.query(part.vertices, workers=2)[0].min()
        if not floor and distance < height * .03:
            retained.append(part)
    mesh = trimesh.util.concatenate(retained)
    if not 0 <= args.smooth <= 40:
        raise ValueError('Smoothing iterations must be between 0 and 40')
    mesh.process(validate=True)
    mesh.fix_normals(multibody=True)
    if args.smooth:
        trimesh.smoothing.filter_taubin(mesh, lamb=.5, nu=.53, iterations=args.smooth)
    points = np.asarray(mesh.vertices).copy()
    original_bounds = mesh.bounds.tolist()
    scale = (.843 - .011) / np.ptp(points[:, 1])
    points *= scale
    points[:, 1] += .011 - points[:, 1].min()
    neck = points[:, 1] > .835
    points[:, 0] += .001952 - np.median(points[neck, 0])
    points[:, 2] += .068326 - np.median(points[neck, 2])
    new_joints, new_weights, distance95 = transfer_skin(points, template, joints, weights)
    # A large correspondence error means pose/axes are wrong; do not export a
    # misleading animation-ready asset with unrelated nearby bone influences.
    if distance95 > .045:
        raise ValueError(f'Body correspondence error {distance95:.4f}; inspect and align the raw mesh first')
    stabilize_shoe_weights(asset, points, new_joints, new_weights)
    faces = np.asarray(mesh.faces)
    a_normals = np.asarray(trimesh.Trimesh(points, faces, process=False).vertex_normals)
    t_points = to_t_pose(points, new_joints, new_weights, transforms)
    hand_reports = []
    if args.original_hands:
        hand_spec = importlib.util.spec_from_file_location('va_body_hands', ROOT / 'scripts/hunyuan-body-hands.py')
        hand_module = importlib.util.module_from_spec(hand_spec)
        hand_spec.loader.exec_module(hand_module)
        human = asset.g['extensions']['VRMC_vrm']['humanoid']['humanBones']
        world = world_matrices(asset)
        wrists = {side: world(human[side + 'Hand']['node'])[:3, 3] for side in ['left', 'right']}
        body_mesh = trimesh.Trimesh(t_points, faces, process=False)
        original_body = trimesh.Trimesh(positions, asset.read(body['indices']).reshape(-1, 3), process=False)
        body_mesh, hand_reports = hand_module.join_original_hands(body_mesh, original_body, wrists)
        t_points, faces = np.asarray(body_mesh.vertices), np.asarray(body_mesh.faces)
        new_joints, new_weights, _ = transfer_skin(t_points, positions, joints, weights)
        t_points, arm_reports = hand_module.straighten_arm_centerlines(
            t_points, new_joints, new_weights, arm_chains(asset))
        new_joints, new_weights, _ = transfer_skin(t_points, positions, joints, weights)
        stabilize_shoe_weights(asset, t_points, new_joints, new_weights)
        points = to_a_pose(t_points, new_joints, new_weights, transforms)
        a_normals = np.asarray(trimesh.Trimesh(points, faces, process=False).vertex_normals)
    t_normals = np.asarray(trimesh.Trimesh(t_points, faces, process=False).vertex_normals)
    texture_spec = importlib.util.spec_from_file_location('va_body_texture', ROOT / 'scripts/hunyuan-body-texture.py')
    texture_module = importlib.util.module_from_spec(texture_spec)
    texture_spec.loader.exec_module(texture_module)
    print('Unwrapping UVs and baking continuous body material', flush=True)
    hand_joint_mask = np.array(['Hand' in asset.g['nodes'][joint].get('name', '') for joint in asset.g['skins'][0]['joints']])
    hand_blend = (hand_joint_mask[new_joints] * new_weights).sum(1) if args.original_hands else None
    mapping, atlas_faces, uv, image_bytes, calibration = texture_module.bake_body_texture(
        t_points, points, faces, a_normals, ASSETS / f'{args.outfit}-body-reference.png',
        args.texture_size, target_skin=face_skin_palette(asset), hand_blend=hand_blend)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.with_suffix('.body-texture.png').write_bytes(image_bytes)
    asset.binary.extend(b'\0' * (-len(asset.binary) % 4))
    asset.g['bufferViews'].append({'buffer': 0, 'byteOffset': len(asset.binary), 'byteLength': len(image_bytes)})
    asset.binary.extend(image_bytes)
    asset.g['images'].append({'bufferView': len(asset.g['bufferViews']) - 1, 'mimeType': 'image/png', 'name': 'DeepSeek matching body painting'})
    asset.g['textures'].append({'source': len(asset.g['images']) - 1})
    asset.g['materials'].append({'name': 'Hunyuan body | DeepSeek matching soft painted material',
        'doubleSided': False, 'alphaMode': 'OPAQUE',
        'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0, 'roughnessFactor': 1,
                               'baseColorTexture': {'index': len(asset.g['textures']) - 1}},
        'extensions': {'KHR_materials_unlit': {}}})
    attributes = {'POSITION': asset.append(t_points[mapping], bounds=True),
                  'NORMAL': asset.append(t_normals[mapping]), 'TEXCOORD_0': asset.append(uv, 'VEC2'),
                  'JOINTS_0': asset.append(new_joints[mapping], 'VEC4', component=5123),
                  'WEIGHTS_0': asset.append(new_weights[mapping], 'VEC4')}
    primitive = {'attributes': attributes,
                 'indices': asset.append(atlas_faces.reshape(-1, 1), 'SCALAR', component=5125),
                 'material': len(asset.g['materials']) - 1}
    asset.g['meshes'][3]['primitives'] = [primitive]
    meta = asset.g['extensions']['VRMC_vrm']['meta']
    meta['name'] = f'DeepSeek - {label} Hunyuan V3 Draft'
    meta['version'] = 'Hunyuan body draft 3.0'
    meta['authors'].append('VA contributors (Hunyuan replacement body, original head and tail retained)')
    asset.g.setdefault('extras', {})['vaHunyuanBody'] = {
        'version': 3, 'status': 'draft-needs-visual-and-motion-review',
        'source': source_path, 'sourceCommit': source_commit, 'generator': 'Tencent-Hunyuan/Hunyuan3D-2mv',
        'preservedMeshSha256': preserved, 'rawBounds': original_bounds,
        'skinCorrespondence95': distance95, 'armPoseDegrees': 55,
        'skinPaletteCalibration': calibration, 'originalHandTopology': hand_reports,
        'armCenterlineAlignment': arm_reports if args.original_hands else [],
        'smoothingIterations': args.smooth,
        'generatedMeshSha256': hashlib.sha256(args.mesh.read_bytes()).hexdigest()}
    assert preserved == {str(i): fingerprint_mesh(asset, i) for i in [0, 1, 2]}
    assert expressions == asset.g['extensions']['VRMC_vrm'].get('expressions')
    assert np.isfinite(t_points).all() and np.isfinite(new_weights).all()
    assert np.max(np.abs(new_weights.sum(1) - 1)) < 1e-5
    args.output.parent.mkdir(parents=True, exist_ok=True)
    asset.save(args.output)
    print(json.dumps({'output': str(args.output), 'vertices': len(points), 'faces': len(faces),
                      'skinCorrespondence95': distance95, 'headAndTailPreserved': True}, indent=2))


if __name__ == '__main__':
    main()
