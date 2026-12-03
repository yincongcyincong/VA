"""Run with the Hunyuan Python environment: python test/hunyuan-body-hands.py."""
import importlib.util
from pathlib import Path
import unittest

import numpy as np
import trimesh

spec = importlib.util.spec_from_file_location(
    'hands', Path(__file__).resolve().parents[1] / 'scripts/hunyuan-body-hands.py')
hands = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hands)
texture_spec = importlib.util.spec_from_file_location(
    'body_texture', Path(__file__).resolve().parents[1] / 'scripts/hunyuan-body-texture.py')
body_texture = importlib.util.module_from_spec(texture_spec)
texture_spec.loader.exec_module(body_texture)


def arm_surface(palm_bulge):
    """A closed pair of forearms with generated palms overlapping the wrist."""
    x = np.linspace(-.43, .43, 173)
    angle = np.arange(32) * 2 * np.pi / 32
    radius = .014 + palm_bulge * np.exp(-((abs(x) - .311) / .012) ** 2)
    vertices = np.stack(np.broadcast_arrays(
        x[:, None], .771 + radius[:, None] * np.sin(angle),
        .068 + radius[:, None] * np.cos(angle)), axis=-1).reshape(-1, 3)
    faces = []
    for i in range(len(x) - 1):
        for j in range(32):
            a, b = i * 32 + j, i * 32 + (j + 1) % 32
            faces.extend([[a, b, b + 32], [a, b + 32, a + 32]])
    last = (len(x) - 1) * 32
    for j in range(1, 31):
        faces.extend([[0, j + 1, j], [last, last + j, last + j + 1]])
    mesh = trimesh.Trimesh(vertices, faces, process=True)
    mesh.fix_normals()
    return mesh


class HandReplacementTest(unittest.TestCase):
    def test_aligns_bent_arm_surfaces_without_moving_palms_or_torso(self):
        mesh = arm_surface(0)
        points = mesh.vertices.copy()
        distance = abs(points[:, 0])
        phase = np.clip((distance - .06) / (.326 - .06), 0, 1)
        points[:, 1] -= .02 * np.sin(phase * np.pi) ** 2
        points[:, 2] += .008 * np.sin(phase * np.pi) ** 2
        joints = np.zeros((len(points), 4), dtype=np.uint16)
        joints[points[:, 0] < 0, 0] = 1
        weights = np.zeros((len(points), 4))
        weights[:, 0] = 1
        chains = [{'side': side, 'positions': [[sign * x, .771, .068] for x in [.06, .21, .326]],
                   'joints': [index]} for index, (side, sign) in enumerate([('left', 1), ('right', -1)])]
        aligned, _ = hands.straighten_arm_centerlines(points, joints, weights, chains)
        for sign in [-1, 1]:
            for x in [.16, .20, .24]:
                section = abs(points[:, 0] - sign * x) < 1e-6
                self.assertGreater(section.sum(), 20)
                before, after = points[section], aligned[section]
                self.assertLess(np.linalg.norm(after[:, 1:].mean(0) - [.771, .068]), .002)
                np.testing.assert_allclose(np.ptp(before[:, 1:], axis=0), np.ptp(after[:, 1:], axis=0), atol=1e-10)
        untouched = (distance < .07) | (distance > .326)
        np.testing.assert_array_equal(aligned[untouched], points[untouched])

    def test_side_reference_hand_does_not_paint_a_hand_on_the_hip(self):
        points = np.array([[.09, .52, .068], [-.09, .52, .068],
                           [.26, .52, .068], [.07, .25, .068],
                           [.07, .72, .068]])
        normals = np.tile([1., 0, 0], (len(points), 1))
        weights = body_texture.projection_weights(points, normals)
        np.testing.assert_array_equal(weights['left'][:3], 0)
        self.assertTrue((weights['front'][:3] > 0).all())
        self.assertTrue((weights['back'][:3] > 0).all())
        self.assertEqual(weights['left'][3], 1)
        self.assertAlmostEqual(weights['left'][4], 1)

    def test_removes_generated_palms_that_extend_inward_past_the_wrist(self):
        body, donor = arm_surface(.04), arm_surface(0)
        result, _ = hands.join_original_hands(body, donor, {
            'left': [.326, .771, .068], 'right': [-.324, .771, .068]})
        for sign in [-1, 1]:
            distal = result.vertices[result.vertices[:, 0] * sign > .305]
            self.assertGreater(len(distal), 100)
            radius = np.linalg.norm(distal[:, 1:] - [.771, .068], axis=1)
            self.assertLess(radius.max(), .01401)
            self.assertGreater((distal[:, 0] * sign).max(), .42)
        self.assertEqual(len(result.split(only_watertight=False)), 1)
        self.assertTrue(result.is_watertight)


if __name__ == '__main__':
    unittest.main()
