"""Bake GPT/GLM leg binding corrections into their shared VRM assets.

Usage: python scripts/repair-ai-girl-leg-bindings.py INPUT.vrm OUTPUT.vrm
Requires numpy; the local Hunyuan Python environment supplies it.
Mesh positions, normals, faces, UVs, materials and expressions remain intact.
"""
import argparse
import hashlib
import importlib.util
from pathlib import Path

import numpy as np


def repair(source, output):
    spec = importlib.util.spec_from_file_location('vrm', Path(__file__).with_name('hunyuan-vrm.py'))
    vrm = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(vrm)
    raw = source.read_bytes()
    asset = vrm.Glb(raw)
    gltf = asset.g
    extension = gltf['extensions']['VRMC_vrm']
    name = extension['meta']['name']
    if name not in ['GPT', 'GLM']:
        raise ValueError('Only the bundled GPT and GLM exports are supported')
    if gltf.get('extras', {}).get('vaLegBindingRepair'):
        raise ValueError('Leg bindings have already been repaired')
    human = extension['humanoid']['humanBones']
    parents = {child: i for i, node in enumerate(gltf['nodes']) for child in node.get('children', [])}
    cache = {}

    def world(i):
        if i not in cache:
            local = vrm.local_matrix(gltf['nodes'][i])
            cache[i] = world(parents[i]) @ local if i in parents else local
        return cache[i]

    desired = [world(i).copy() for i in range(len(gltf['nodes']))]
    if name == 'GPT':
        # The left ankle and right toe are located inside the visible shoes;
        # the opposite exported joints point behind the mesh. Match their depth.
        desired[human['rightFoot']['node']][2, 3] = desired[human['leftFoot']['node']][2, 3]
        desired[human['leftToes']['node']][2, 3] = desired[human['rightToes']['node']][2, 3]
    for side in ['left', 'right']:
        hip, knee, foot = [human[side + part]['node'] for part in ['UpperLeg', 'LowerLeg', 'Foot']]
        upper, ankle = desired[hip][:3, 3].copy(), desired[foot][:3, 3]
        height = desired[knee][1, 3]
        upper[2] = ankle[2]
        desired[hip][:3, 3] = upper
        desired[knee][:3, 3] = upper + (height - upper[1]) / (ankle[1] - upper[1]) * (ankle - upper)
        desired[knee][2, 3] += .001

    for i, node in enumerate(gltf['nodes']):
        local = np.linalg.inv(desired[parents[i]]) @ desired[i] if i in parents else desired[i]
        if not np.allclose(local, vrm.local_matrix(node), atol=1e-12):
            if 'matrix' in node:
                node['matrix'] = local.T.reshape(-1).tolist()
            else:
                node['translation'] = local[:3, 3].tolist()
    for skin in gltf['skins']:
        asset.replace(skin['inverseBindMatrices'], np.array([
            np.linalg.inv(desired[joint]).T.reshape(-1) for joint in skin['joints']
        ]))

    changed = 0
    for node in gltf['nodes']:
        if 'mesh' not in node or 'skin' not in node:
            continue
        palette = gltf['skins'][node['skin']]['joints']
        for primitive in gltf['meshes'][node['mesh']]['primitives']:
            attrs = primitive['attributes']
            points = asset.read(attrs['POSITION'])
            joints = asset.read(attrs['JOINTS_0']).astype(int)
            weights = asset.read(attrs['WEIGHTS_0'])
            for side in ['left', 'right']:
                knee, foot = [human[side + part]['node'] for part in ['LowerLeg', 'Foot']]
                ankle = desired[foot][:3, 3]
                if name == 'GPT':
                    # Only the calf surface, leaving the rigid boot below it intact.
                    leg_nodes = {human[side + part]['node'] for part in ['UpperLeg', 'LowerLeg', 'Foot', 'Toes']}
                    leg_weights = np.array([joint in leg_nodes for joint in palette])[joints] * weights
                    selected = ((points[:, 1] > -.442) & (points[:, 1] < -.30)
                                & (abs(points[:, 0] - ankle[0]) < .03)
                                & (abs(points[:, 2] - ankle[2]) < .04)
                                & (leg_weights.sum(1) > .5))
                    blend = np.clip((points[selected, 1] + .43) / .035, 0, 1)
                else:
                    selected = ((points[:, 1] > -.405) & (points[:, 1] < -.30)
                                & (abs(points[:, 0] - ankle[0]) < .045)
                                & (points[:, 2] > -.035) & (points[:, 2] < .095))
                    blend = np.clip((points[selected, 1] + .402) / .037, 0, 1)
                blend = blend * blend * (3 - 2 * blend)
                joints[selected] = [palette.index(foot), palette.index(knee), 0, 0]
                weights[selected] = np.column_stack([1 - blend, blend, np.zeros(len(blend)), np.zeros(len(blend))])
                changed += int(selected.sum())
            asset.replace(attrs['JOINTS_0'], joints)
            asset.replace(attrs['WEIGHTS_0'], weights)
    gltf.setdefault('extras', {})['vaLegBindingRepair'] = {
        'version': 1, 'sourceSha256': hashlib.sha256(raw).hexdigest(),
        'calfVertices': changed, 'geometryUnchanged': True,
    }
    asset.save(output)
    print(f'{name}: repaired leg bindings for {changed} calf vertices; {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    repair(args.input, args.output)
