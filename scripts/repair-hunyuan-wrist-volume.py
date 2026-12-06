"""Restore wrist volume in the two DeepSeek Hunyuan V3 VRM assets."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path

import numpy as np


script = Path(__file__).with_name('hunyuan-vrm.py')
spec = importlib.util.spec_from_file_location('hunyuan_vrm', script)
vrm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vrm)


WIDTH_GAIN = .44
DEPTH_GAIN = .42


def ramp(value, start, end):
    t = np.clip((value - start) / (end - start), 0, 1)
    return t * t * (3 - 2 * t), 6 * t * (1 - t) / (end - start)


def wrist_frames(model):
    nodes = model.g['nodes']
    parents = {child: i for i, node in enumerate(nodes) for child in node.get('children', [])}

    def world(index):
        local = vrm.local_matrix(nodes[index])
        return world(parents[index]) @ local if index in parents else local

    human = model.g['extensions']['VRMC_vrm']['humanoid']['humanBones']
    for side in ('left', 'right'):
        elbow = world(human[side + 'LowerArm']['node'])[:3, 3]
        wrist = world(human[side + 'Hand']['node'])[:3, 3]
        span = np.linalg.norm(wrist - elbow)
        along = (wrist - elbow) / span
        across = np.cross([0., 0., 1.], along)
        across /= np.linalg.norm(across)
        yield side, wrist, span, np.column_stack((along, across, np.cross(along, across)))


def expand_wrist(positions, normals, center, span, frame):
    # Use the same micron grid as the sealed arm surface so coincident
    # vertices at UV and primitive seams stay welded through the deformation.
    welded = np.round(positions.astype(float), 6)
    local = np.einsum("ij,jk->ik", welded - center, frame)
    start, forearm, palm, end = span * np.array([-.58, -.14, .105, .33])
    selected = (local[:, 0] > start) & (local[:, 0] < end)
    coordinates = local[selected]
    if not len(coordinates):
        return 0
    axial, width, depth = coordinates.T
    if np.max(np.hypot(width, depth)) > span * .55:
        raise ValueError('Wrist region contains geometry outside the hand and lower arm')

    fade_in, in_derivative = ramp(axial, start, forearm)
    fade_out, out_derivative = ramp(axial, palm, end)
    gain = fade_in * (1 - fade_out)
    derivative = in_derivative * (1 - fade_out) - fade_in * out_derivative
    width_scale = 1 + WIDTH_GAIN * gain
    depth_scale = 1 + DEPTH_GAIN * gain

    # Move points along the wrist cross section and apply the inverse
    # transpose of that deformation to the authored normals.
    normal = np.einsum("ij,jk->ik", normals[selected], frame)
    normal[:, 1] /= width_scale
    normal[:, 2] /= depth_scale
    normal[:, 0] -= derivative * (WIDTH_GAIN * width * normal[:, 1] + DEPTH_GAIN * depth * normal[:, 2])
    normal /= np.linalg.norm(normal, axis=1, keepdims=True)
    normals[selected] = np.einsum("ij,kj->ik", normal, frame)
    coordinates[:, 1] *= width_scale
    coordinates[:, 2] *= depth_scale
    positions[selected] = np.round(center + np.einsum("ij,kj->ik", coordinates, frame), 6)
    return int(selected.sum())


def repair(source, output):
    if output.exists():
        raise FileExistsError(output)
    raw = source.read_bytes()
    model = vrm.Glb(raw)
    extras = model.g.get('extras', {})
    name = model.g['extensions']['VRMC_vrm']['meta']['name']
    bodies = {'DeepSeek - Swimwear Hunyuan V3 Draft': 'DeepSeek swimwear',
              'DeepSeek - Pearl-Lace Hunyuan V3 Draft': 'DeepSeek Pearl Lace'}
    if name not in bodies or extras.get('vaHunyuanBody', {}).get('version') != 3 or 'vaWristVolumeRepair' in extras:
        raise ValueError('Requires an unmodified wrist on a supported DeepSeek Hunyuan V3 body')
    body, = [mesh for mesh in model.g['meshes'] if mesh.get('name') == bodies[name]]
    frames = list(wrist_frames(model))
    counts = {side: 0 for side, *_ in frames}
    for primitive in body['primitives']:
        attrs = primitive['attributes']
        positions = model.read(attrs['POSITION'])
        normals = model.read(attrs['NORMAL'])
        changed = 0
        for side, center, span, frame in frames:
            count = expand_wrist(positions, normals, center, span, frame)
            counts[side] += count
            changed += count
        if changed:
            if not np.isfinite(positions).all() or not np.isfinite(normals).all():
                raise ValueError('Nonfinite wrist positions or normals')
            model.replace(attrs['POSITION'], positions)
            model.replace(attrs['NORMAL'], normals)
    if min(counts.values()) < 100:
        raise ValueError('Expected wrist sections on both arms')
    report = {
        'version': 1,
        'originalSha256': hashlib.sha256(raw).hexdigest(),
        'peakWidthScale': 1 + WIDTH_GAIN,
        'peakDepthScale': 1 + DEPTH_GAIN,
        'changedVertices': counts,
    }
    model.g['extras']['vaWristVolumeRepair'] = report
    model.save(output)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(repair(args.source, args.out), indent=2))
