"""Join the original articulated hands onto a generated T-pose body."""
import numpy as np
import trimesh
from scipy.ndimage import gaussian_filter1d


def clip(mesh, x, sign):
    vertices, faces, _ = trimesh.intersections.slice_faces_plane(
        mesh.vertices, mesh.faces, [sign, 0, 0], [x, 0, 0])
    return trimesh.Trimesh(vertices, faces, process=True)


def ring(mesh, x):
    edges, counts = np.unique(mesh.edges_sorted, axis=0, return_counts=True)
    boundary = edges[counts == 1]
    selected = boundary[np.max(abs(mesh.vertices[boundary, 0] - x), axis=1) < 1e-5]
    indices = np.unique(selected)
    if len(indices) < 6:
        raise ValueError('No closed wrist ring at the intended cut plane')
    degree = np.bincount(selected.reshape(-1), minlength=len(mesh.vertices))[indices]
    if np.any(degree != 2):
        raise ValueError('Wrist boundary is not a simple closed ring')
    return indices


def straighten_arm_centerlines(points, joints, weights, chains):
    """Align each arm's surface center to its bind skeleton, retaining its girth."""
    result = points.copy()
    reports = []
    for chain in chains:
        shoulder, elbow, wrist = np.asarray(chain['positions'])
        sign = np.sign(wrist[0] - shoulder[0])
        start, end = shoulder[0] * sign, wrist[0] * sign
        along = points[:, 0] * sign
        influence = (np.isin(joints, chain['joints']) * weights).sum(1)
        samples = np.arange(start + .035, end - .009, .006)
        centers, valid = [], []
        for sample in samples:
            section = np.unique(points[(abs(along - sample) < .007) & (influence > .75)], axis=0)
            if len(section) < 12:
                continue
            centers.append(np.quantile(section[:, 1:], [.04, .96], axis=0).mean(0))
            valid.append(sample)
        if len(valid) < 8:
            raise ValueError(f"Insufficient arm cross sections: {chain['side']}")
        centers = gaussian_filter1d(np.array(centers), 1.2, axis=0, mode='nearest')
        center = np.column_stack([np.interp(along, valid, centers[:, axis]) for axis in range(2)])
        bone_x = np.array([shoulder[0], elbow[0], wrist[0]]) * sign
        target = np.column_stack([np.interp(along, bone_x, [shoulder[axis], elbow[axis], wrist[axis]])
                                  for axis in [1, 2]])
        # Preserve the torso/shoulder junction and the original articulated palm.
        fade_in = np.clip((along - start - .02) / .045, 0, 1)
        fade_out = np.clip((end - .006 - along) / .035, 0, 1)
        amount = fade_in * fade_out
        amount = amount * amount * (3 - 2 * amount)
        amount *= np.clip((influence - .4) / .4, 0, 1)
        shift = (target - center) * amount[:, None]
        result[:, 1:] += shift
        reports.append({'side': chain['side'], 'samples': len(valid),
                        'maximumCenterCorrection': float(np.linalg.norm(shift, axis=1).max())})
    return result, reports


def join_original_hands(body, template, wrists):
    mesh = body.copy()
    reports = []
    for side, sign in [('left', 1), ('right', -1)]:
        wrist = np.asarray(wrists[side])
        # The generated palm can extend inward past the rig's wrist plane.
        # Replace the distal forearm too, so none of that palm remains beside
        # the donor hand after the arm is lowered or bent.
        seam = wrist[0] - sign * .04
        body_cut = seam - sign * .0025
        hand_cut = seam + sign * .0025
        mesh = clip(mesh, body_cut, -sign)
        hand = clip(template, hand_cut, sign)
        body_ring, hand_ring = ring(mesh, body_cut), ring(hand, hand_cut)
        old_center = np.mean(mesh.vertices[body_ring, 1:], axis=0)
        new_center = np.mean(hand.vertices[hand_ring, 1:], axis=0)
        old_radius = np.std(mesh.vertices[body_ring, 1:], axis=0)
        new_radius = np.std(hand.vertices[hand_ring, 1:], axis=0)
        scale = np.clip(new_radius / np.maximum(old_radius, 1e-6), .6, 1.6)
        # Match the wrist gradually along the forearm, retaining the generated
        # shoulder and elbow shapes and the original hand bone positions.
        distance = (mesh.vertices[:, 0] - seam) * sign
        amount = np.clip((distance + .075) / .0725, 0, 1)
        amount = amount * amount * (3 - 2 * amount)
        adjusted = (mesh.vertices[:, 1:] - old_center) * scale + new_center
        mesh.vertices[:, 1:] += amount[:, None] * (adjusted - mesh.vertices[:, 1:])
        center = new_center
        def ordered(part, indices):
            p = part.vertices[indices, 1:] - center
            angles = np.mod(np.arctan2(p[:, 1], p[:, 0]), 2 * np.pi)
            order = np.argsort(angles)
            return indices[order], angles[order]
        body_ring, body_angles = ordered(mesh, body_ring)
        hand_ring, hand_angles = ordered(hand, hand_ring)
        offset = len(mesh.vertices)
        hand_ring = hand_ring + offset
        n, m = len(body_ring), len(hand_ring)
        i = j = 0
        bridge = []
        while i < n or j < m:
            next_body = body_angles[(i + 1) % n] + (2 * np.pi if i + 1 >= n else 0)
            next_hand = hand_angles[(j + 1) % m] + (2 * np.pi if j + 1 >= m else 0)
            a, b = int(body_ring[i % n]), int(hand_ring[j % m])
            if i < n and (j >= m or next_body <= next_hand):
                bridge.append([a, int(body_ring[(i + 1) % n]), b])
                i += 1
            else:
                bridge.append([a, int(hand_ring[(j + 1) % m]), b])
                j += 1
        vertices = np.vstack([mesh.vertices, hand.vertices])
        faces = np.vstack([mesh.faces, hand.faces + offset, np.asarray(bridge)])
        mesh = trimesh.Trimesh(vertices, faces, process=True)
        mesh.fix_normals(multibody=True)
        reports.append({'side': side, 'originalHandVertices': len(hand.vertices),
                        'bridgeFaces': len(bridge), 'forearmReplacementLength': .04,
                        'wristCenterShift': float(np.linalg.norm(new_center - old_center))})
    if not np.isfinite(mesh.vertices).all():
        raise ValueError('Nonfinite stitched hand geometry')
    return mesh, reports
