"""Join the original articulated hands onto a generated T-pose body."""
import numpy as np
import trimesh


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


def join_original_hands(body, template, wrists):
    mesh = body.copy()
    reports = []
    for side, sign in [('left', 1), ('right', -1)]:
        wrist = np.asarray(wrists[side])
        body_cut = wrist[0] - sign * .0025
        hand_cut = wrist[0] + sign * .0025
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
        distance = (mesh.vertices[:, 0] - wrist[0]) * sign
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
                        'bridgeFaces': len(bridge), 'wristCenterShift': float(np.linalg.norm(new_center - old_center))})
    if not np.isfinite(mesh.vertices).all():
        raise ValueError('Nonfinite stitched hand geometry')
    return mesh, reports
