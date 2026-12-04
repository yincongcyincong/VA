"""Seal shoulder boundaries and orient the complete swimwear body consistently."""
import argparse
import importlib.util
import json
from pathlib import Path

import numpy as np
import trimesh
from scipy.spatial import cKDTree


def edge_data(faces):
    directed = np.stack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]], axis=1).reshape(-1, 2)
    edges, inverse, counts = np.unique(np.sort(directed, axis=1), axis=0, return_inverse=True, return_counts=True)
    return directed, edges, inverse, counts


def boundary_cycles(faces):
    directed, _, inverse, counts = edge_data(faces)
    remaining = {tuple(sorted(edge)) for edge in directed[counts[inverse] == 1]}
    outgoing = {}
    for first, second in remaining:
        outgoing.setdefault(first, set()).add(second)
        outgoing.setdefault(second, set()).add(first)
    cycles = []
    while remaining:
        start = min(remaining)[0]
        walk, current = [start], start
        while True:
            options = [end for end in outgoing.get(current, ()) if tuple(sorted((current, end))) in remaining]
            if not options:
                raise ValueError('A nonmanifold boundary cannot be sealed')
            following = min(options)
            remaining.remove(tuple(sorted((current, following))))
            walk.append(following)
            current = following
            if current == start:
                break
        # Separate loops touching at a vertex; do not fan across a figure eight.
        while len(walk) > 1:
            seen = {}
            for index, vertex in enumerate(walk):
                if vertex in seen:
                    previous = seen[vertex]
                    loop = walk[previous:index]
                    if len(loop) < 3:
                        raise ValueError('A shoulder boundary has fewer than three vertices')
                    cycles.append(loop)
                    walk = walk[:previous] + walk[index:]
                    break
                seen[vertex] = index
    return cycles


def connect_rings(points, first, second):
    """Join the actual boundary cycles, retaining their topological order."""
    def ordered(loop):
        loop = np.asarray(loop)
        uv = points[loop, 1:]
        area = np.sum(uv[:, 0] * np.roll(uv[:, 1], -1) - uv[:, 1] * np.roll(uv[:, 0], -1))
        if area < 0:
            loop = loop[::-1]
        uv = points[loop, 1:]
        center = uv.mean(0)
        angle = np.mod(np.arctan2(uv[:, 1] - center[1], uv[:, 0] - center[0]), 2 * np.pi)
        loop = np.roll(loop, -int(np.argmin(angle)))
        lengths = np.linalg.norm(points[np.roll(loop, -1)] - points[loop], axis=1)
        distance = np.r_[0, np.cumsum(lengths)] / lengths.sum()
        return loop, distance

    a, at = ordered(first)
    b, bt = ordered(second)
    i = j = 0
    faces = []
    while i < len(a) or j < len(b):
        if i < len(a) and (j == len(b) or at[i + 1] <= bt[j + 1]):
            faces.append([a[i % len(a)], a[(i + 1) % len(a)], b[j % len(b)]])
            i += 1
        else:
            faces.append([a[i % len(a)], b[(j + 1) % len(b)], b[j % len(b)]])
            j += 1
    return faces


def triangulate_loop(points, loop):
    """Ear-clip a small boundary in its best-fit plane, preserving every edge."""
    xyz = points[loop]
    _, _, basis = np.linalg.svd(xyz - xyz.mean(0), full_matrices=False)
    uv = (xyz - xyz.mean(0)) @ basis[:2].T
    area = np.sum(uv[:, 0] * np.roll(uv[:, 1], -1) - uv[:, 1] * np.roll(uv[:, 0], -1))
    sign = 1 if area >= 0 else -1
    active, triangles = list(range(len(loop))), []

    def cross(a, b, c):
        first, second = b - a, c - a
        return first[0] * second[1] - first[1] * second[0]

    while len(active) > 3:
        for index, vertex in enumerate(active):
            previous, following = active[index - 1], active[(index + 1) % len(active)]
            a, b, c = uv[[previous, vertex, following]]
            if cross(a, b, c) * sign < -1e-15:
                continue
            inside = False
            for other in active:
                if other in [previous, vertex, following]:
                    continue
                values = np.array([cross(a, b, uv[other]), cross(b, c, uv[other]), cross(c, a, uv[other])]) * sign
                if np.all(values > 1e-15):
                    inside = True
                    break
            if inside:
                continue
            triangles.append([loop[previous], loop[vertex], loop[following]])
            active.pop(index)
            break
        else:
            raise ValueError('The shoulder boundary is self-intersecting')
    triangles.append([loop[i] for i in active])
    return triangles


def seal(asset):
    info = asset.g.get('extras', {}).get('vaArmSurfaceRepair')
    if not info or info.get('surfaceClosure'):
        raise ValueError('Requires an unsealed articulated-arm repair')
    primitives = asset.g['meshes'][3]['primitives']
    if len(primitives) != 3:
        raise ValueError('Unexpected torso and arm primitive layout')
    attrs = [{key: asset.read(index) for key, index in primitive['attributes'].items()} for primitive in primitives]
    faces = [asset.read(primitive['indices']).reshape(-1, 3) for primitive in primitives]
    offsets = np.r_[0, np.cumsum([len(part['POSITION']) for part in attrs])]
    positions = np.vstack([part['POSITION'] for part in attrs])
    original_faces = np.vstack([part + offset for part, offset in zip(faces, offsets)])
    owners = np.concatenate([np.full(len(part), i) for i, part in enumerate(faces)])
    # A micrometre weld joins UV/color duplicates without smoothing the model.
    _, first, welded = np.unique(np.round(positions.astype(float), 6), axis=0, return_index=True, return_inverse=True)
    points = positions[first]
    welded_faces = welded[original_faces]
    keep = ((welded_faces[:, 0] != welded_faces[:, 1]) & (welded_faces[:, 1] != welded_faces[:, 2])
            & (welded_faces[:, 2] != welded_faces[:, 0]))
    selected = np.flatnonzero(keep)
    # The previous bridge sorted all cut vertices by angle, mixing separate
    # boundary loops. Remove that strip before joining the true contour cycles.
    seam_x = np.abs(positions[original_faces, 0])
    old_bridge = ((seam_x.min(1) < .09) & (seam_x.max(1) > .09)
                  & (positions[original_faces, 1].min(1) > .65))
    selected = selected[~old_bridge[selected]]
    _, unique = np.unique(np.sort(welded_faces[selected], axis=1), axis=0, return_index=True)
    selected = selected[np.sort(unique)]
    # Discard the surplus, smallest bridge faces at over-subscribed edges.
    for _ in range(20):
        current = welded_faces[selected]
        _, _, inverse, counts = edge_data(current)
        over = np.flatnonzero(counts > 2)
        if not len(over):
            break
        area = np.linalg.norm(np.cross(points[current[:, 1]] - points[current[:, 0]],
                                       points[current[:, 2]] - points[current[:, 0]]), axis=1)
        remove = set()
        for edge in over:
            incident = np.unique(np.flatnonzero(inverse == edge) // 3)
            remove.update(incident[np.argsort(area[incident])[:len(incident) - 2]].tolist())
        selected = selected[[i not in remove for i in range(len(selected))]]
    else:
        raise ValueError('Unable to resolve nonmanifold shoulder faces')
    current = welded_faces[selected]
    mesh = trimesh.Trimesh(points, current.copy(), process=False)
    mesh.fix_normals(multibody=True)
    loops = boundary_cycles(mesh.faces)
    attached = set()
    bridges = []
    for sign in [1, -1]:
        rings = []
        for location in [.089, .091]:
            candidates = [index for index, loop in enumerate(loops)
                          if np.mean(abs(points[loop, 0] - sign * location) < 2e-6) > .9]
            if not candidates:
                raise ValueError(f'The shoulder attachment ring is missing at {sign * location}')
            def area(index):
                uv = points[loops[index], 1:]
                return abs(np.sum(uv[:, 0] * np.roll(uv[:, 1], -1) - uv[:, 1] * np.roll(uv[:, 0], -1)))
            index = max(candidates, key=area)
            attached.add(index)
            rings.append(loops[index])
        bridges.extend(connect_rings(points, *rings))
    openings = [loop for index, loop in enumerate(loops) if index not in attached]
    for loop in openings:
        region = points[loop]
        if np.ptp(region, axis=0).max() > .025 or region[:, 1].min() < .65:
            raise ValueError('Refusing to cap an unexpected opening outside the arm repair')
    caps = [triangle for loop in openings for triangle in triangulate_loop(points, loop)]
    added = np.asarray(bridges + caps, dtype=int)
    all_faces = np.vstack([mesh.faces, added])
    closed = trimesh.Trimesh(points, all_faces, process=False)
    closed.fix_normals(multibody=True)
    if not closed.is_watertight or not closed.is_winding_consistent:
        raise ValueError('The repaired body is not a closed oriented surface')
    corrected = original_faces[selected].copy()
    reversed_faces = np.any(closed.faces[:len(selected)] != current, axis=1)
    corrected[reversed_faces] = corrected[reversed_faces, ::-1]
    result = [corrected[owners[selected] == i] - offsets[i] for i in range(3)]
    # New cap corners reuse boundary positions and skin weights exactly.
    # Color-only arm materials let a cap cross the torso UV seam safely.
    maps = []
    for i, part in enumerate(attrs):
        mapping = {}
        for local, global_index in enumerate(range(offsets[i], offsets[i + 1])):
            mapping.setdefault(welded[global_index], local)
        maps.append(mapping)
    arm_positions = np.vstack([attrs[1]['POSITION'], attrs[2]['POSITION']])
    arm_colors = np.vstack([attrs[1]['COLOR_0'], attrs[2]['COLOR_0']])
    palette = cKDTree(arm_positions)
    new_faces = [[], [], []]
    for triangle in closed.faces[len(selected):]:
        target = 1 if points[triangle, 0].mean() > 0 else 2
        indices = []
        for vertex in triangle:
            if vertex not in maps[target]:
                original = first[vertex]
                source = int(np.searchsorted(offsets, original, side='right') - 1)
                local = original - offsets[source]
                row = {}
                for key in attrs[target]:
                    if key == 'COLOR_0' and key not in attrs[source]:
                        row[key] = arm_colors[palette.query(points[vertex])[1]]
                    else:
                        row[key] = attrs[source][key][local]
                maps[target][vertex] = len(attrs[target]['POSITION'])
                for key, value in row.items():
                    attrs[target][key] = np.vstack([attrs[target][key], value])
            indices.append(maps[target][vertex])
        new_faces[target].append(indices)
    for i, (primitive, part) in enumerate(zip(primitives, attrs)):
        if new_faces[i]:
            result[i] = np.vstack([result[i], np.asarray(new_faces[i])])
        # Canonicalise every duplicated point, including appended cap corners.
        count = offsets[i + 1] - offsets[i]
        point_ids = np.empty(len(part['POSITION']), dtype=int)
        point_ids[:count] = welded[offsets[i]:offsets[i + 1]]
        for vertex, local in maps[i].items():
            if local >= count:
                point_ids[local] = vertex
        part['POSITION'] = points[point_ids]
        part['NORMAL'] = np.asarray(closed.vertex_normals)[point_ids]
        for key, values in part.items():
            primitive['attributes'][key] = asset.append(values, 'VEC' + str(values.shape[1]),
                                                       bounds=key == 'POSITION', component=5123 if key == 'JOINTS_0' else 5126)
        primitive['indices'] = asset.append(result[i].reshape(-1, 1), 'SCALAR', component=5125)
    report = {'version': 1, 'closedBody': True, 'consistentFaceDirections': True,
              'removedDegenerateOrSurplusFaces': int(len(original_faces) - len(selected)),
              'reorientedFaces': int(reversed_faces.sum()), 'sealedBoundaryLoops': len(loops),
              'newBridgeFaces': len(bridges), 'newCapFaces': len(caps), 'torsoTextureAndSkeletonUnchanged': True}
    info['surfaceClosure'] = report
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists():
        raise FileExistsError(args.out)
    spec = importlib.util.spec_from_file_location('vrm', Path(__file__).with_name('hunyuan-vrm.py'))
    vrm = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(vrm)
    asset = vrm.Glb(args.source.read_bytes())
    report = seal(asset)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    asset.save(args.out)
    print(json.dumps(report, indent=2))
