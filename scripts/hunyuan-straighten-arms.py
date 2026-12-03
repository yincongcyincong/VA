"""Straighten generated arm centerlines while retaining an existing VRM's UVs."""
import argparse
import importlib.util
import json
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree
import trimesh

ROOT = Path(__file__).resolve().parents[1]


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / filename)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', type=Path, required=True)
    parser.add_argument('--outfit', choices=['swimwear', 'pearl-lace'], required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError(f'Refusing to overwrite {args.output}')
    assembly = module('va_assembly', 'hunyuan-deepseek-assemble.py')
    hands = module('va_hands', 'hunyuan-body-hands.py')
    asset = assembly.reference.Glb(args.model.read_bytes())
    info = asset.g.get('extras', {}).get('vaHunyuanBody', {})
    if info.get('version') != 3 or info.get('armCenterlineAlignment'):
        raise ValueError('Requires a Hunyuan V3 body that has not already been aligned')
    preserved = {str(i): assembly.fingerprint_mesh(asset, i) for i in range(3)}
    primitive = asset.g['meshes'][3]['primitives'][0]
    attributes = primitive['attributes']
    positions = asset.read(attributes['POSITION'])
    joints = asset.read(attributes['JOINTS_0'])
    weights = asset.read(attributes['WEIGHTS_0'])
    aligned, report = hands.straighten_arm_centerlines(
        positions, joints, weights, assembly.arm_chains(asset))
    changed = np.linalg.norm(aligned - positions, axis=1) > 1e-7
    if not changed.any() or max(item['maximumCenterCorrection'] for item in report) > .035:
        raise ValueError('Unexpected arm alignment displacement; inspect the body first')
    source, _, _ = assembly.source_template(args.outfit)
    original = source.g['meshes'][3]['primitives'][0]['attributes']
    joints[changed], weights[changed], _ = assembly.transfer_skin(
        aligned[changed], source.read(original['POSITION']),
        source.read(original['JOINTS_0']).astype(int), source.read(original['WEIGHTS_0']))
    surface = trimesh.Trimesh(aligned, asset.read(primitive['indices']).reshape(-1, 3), process=True)
    _, nearest = cKDTree(surface.vertices).query(aligned)
    normals = np.asarray(surface.vertex_normals)[nearest]
    if not np.isfinite(aligned).all() or not np.isfinite(normals).all():
        raise ValueError('Nonfinite aligned surface')
    if np.max(abs(weights.sum(1) - 1)) > 1e-5:
        raise ValueError('Unnormalized skin weights')
    for key, values in [('POSITION', aligned), ('NORMAL', normals),
                        ('JOINTS_0', joints), ('WEIGHTS_0', weights)]:
        asset.replace(attributes[key], values)
    info['armCenterlineAlignment'] = report
    assert preserved == {str(i): assembly.fingerprint_mesh(asset, i) for i in range(3)}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    asset.save(args.output)
    print(json.dumps({'output': str(args.output), 'changedArmVertices': int(changed.sum()),
                      'alignment': report, 'headAndTailPreserved': True}, indent=2))


if __name__ == '__main__':
    main()
