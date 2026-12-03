"""Bake multiview body reference colours into one portable glTF UV texture."""
from io import BytesIO

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, binary_erosion
import xatlas


def skin_mask(rgb):
    r, g, b = np.moveaxis(rgb.astype(np.float32), -1, 0)
    return (r > 205) & (g > 165) & (r - g > 4) & (r - b > 10) & (r - b < 70)


def hand_occlusion(points):
    # A soft mask around the side sheet's palm and fingers, in model space.
    # Keep the surrounding garment projection and fade into uncovered skin.
    dy = np.maximum(abs(points[:, 1] - .52) - .065, 0)
    dz = np.maximum(abs(points[:, 2] - .068) - .040, 0)
    return np.exp(-(dy / .025) ** 2 - (dz / .020) ** 2)


def projection_weights(points, normals):
    y = points[:, 1]
    occluded = hand_occlusion(points)
    arms = (abs(points[:, 0] - .001952) > .105) & (y > .40)
    return {
        'front': np.maximum(normals[:, 2], 0) ** 4 + .08 * occluded,
        'back': np.maximum(-normals[:, 2], 0) ** 4 + .08 * occluded,
        'left': abs(normals[:, 0]) ** 4 * (1 - occluded) * ~arms,
    }


def bake_body_texture(t_points, a_points, faces, a_normals, reference_path, size=2048, target_skin=None, hand_blend=None):
    atlas = xatlas.Atlas()
    atlas.add_mesh(t_points.astype(np.float32), faces.astype(np.uint32))
    pack = xatlas.PackOptions()
    pack.resolution, pack.padding = size, 4
    atlas.generate(pack_options=pack)
    mapping, triangles, uv = atlas[0]
    image_bytes, calibration = paint_body_texture(
        a_points[mapping], a_normals[mapping], triangles, uv, reference_path, size,
        target_skin, hand_blend[mapping] if hand_blend is not None else None)
    return mapping, triangles, uv, image_bytes, calibration


def paint_body_texture(a_points, a_normals, triangles, uv, reference_path, size=2048, target_skin=None, hand_blend=None):
    """Paint an existing UV layout, respecting occlusion in the side sheet."""
    position = np.zeros((size, size, 3), dtype=np.float32)
    normal = np.zeros_like(position)
    hands = np.zeros((size, size), dtype=np.float32)
    covered = np.zeros((size, size), dtype=bool)
    uv_pixels = uv * size - .5
    source_points = a_points
    source_normals = a_normals
    for triangle in triangles:
        a, b, c = uv_pixels[triangle]
        low = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int), 0)
        high = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int), size - 1)
        if np.any(high < low):
            continue
        yy, xx = np.mgrid[low[1]:high[1] + 1, low[0]:high[0] + 1]
        denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(denominator) < 1e-8:
            continue
        w0 = ((b[1] - c[1]) * (xx - c[0]) + (c[0] - b[0]) * (yy - c[1])) / denominator
        w1 = ((c[1] - a[1]) * (xx - c[0]) + (a[0] - c[0]) * (yy - c[1])) / denominator
        w2 = 1 - w0 - w1
        valid = (w0 >= -1e-5) & (w1 >= -1e-5) & (w2 >= -1e-5)
        if not valid.any():
            continue
        barycentric = np.stack([w0[valid], w1[valid], w2[valid]], axis=1)
        rows, cols = yy[valid], xx[valid]
        position[rows, cols] = barycentric @ source_points[triangle]
        normal[rows, cols] = barycentric @ source_normals[triangle]
        if hand_blend is not None:
            hands[rows, cols] = barycentric @ hand_blend[triangle]
        covered[rows, cols] = True
    points = position[covered]
    normals = normal[covered]
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-8)
    facing_weights = projection_weights(points, normals)
    source = np.array(Image.open(reference_path).convert('RGBA'))
    body_skin = source[:, :610, :3][skin_mask(source[:, :610, :3]) & (source[:, :610, 3] >= 160)]
    source_skin = np.median(body_skin, axis=0)
    shift = np.asarray(target_skin, dtype=np.float32) - source_skin if target_skin is not None else np.zeros(3)
    colour_sum = np.zeros((len(points), 3), dtype=np.float32)
    weight_sum = np.zeros(len(points), dtype=np.float32)
    fallbacks = []
    for view, (low, high) in {'front': (0, 610), 'left': (620, 910), 'back': (930, 1536)}.items():
        mask = source[:, low:high, 3] >= 160
        yy, xx = np.nonzero(mask)
        top, bottom = yy.min(), yy.max()
        center = float(np.median(xx[yy <= top + 5])) + low
        scale = (bottom - top) / (.843 - .011)
        mask = binary_erosion(mask, iterations=2)
        v = top + (.843 - points[:, 1]) * scale
        if view == 'front':
            u = center + (points[:, 0] - .001952) * scale
        elif view == 'back':
            u = center - (points[:, 0] - .001952) * scale
        else:
            u = center - (points[:, 2] - .068326) * scale
        ix = np.clip(np.rint(u - low).astype(int), 0, high - low - 1)
        iy = np.clip(np.rint(v).astype(int), 0, 1023)
        valid = mask[iy, ix] & (u >= low) & (u < high) & (v >= 0) & (v < 1024)
        nearest = distance_transform_edt(~mask, return_distances=False, return_indices=True)
        sy, sx = nearest[0, iy, ix], nearest[1, iy, ix]
        fallback = source[sy, sx + low, :3].astype(np.float32)
        fallbacks.append(fallback)
        weights = facing_weights[view] * valid
        colour_sum += fallback * weights[:, None]
        weight_sum += weights
    colours = colour_sum / np.maximum(weight_sum[:, None], 1e-8)
    invalid = weight_sum < 1e-6
    colours[invalid] = np.where((normals[invalid, 2] >= 0)[:, None], fallbacks[0][invalid], fallbacks[2][invalid])
    # Front and back reveal the skin hidden by the side-view hand. Use broad
    # skin shading here rather than preserving its dark finger outlines.
    hidden_skin = skin_mask(fallbacks[0]) & skin_mask(fallbacks[2])
    blend = hand_occlusion(points) * abs(normals[:, 0]) ** 4 * hidden_skin
    clean_skin = source_skin * (1 - .025 * abs(normals[:, 0, None]))
    colours = colours * (1 - blend[:, None]) + clean_skin * blend[:, None]
    # Match only exposed skin to the original face's emissive texture palette.
    # The rainbow fabric, pearl lace and white stockings keep their own colours.
    skin = skin_mask(colours)
    colours[skin] += shift
    if hand_blend is not None and target_skin is not None:
        blend = np.clip((hands[covered] - .15) / .65, 0, 1)
        blend = blend * blend * (3 - 2 * blend)
        shade = 1 - .035 * abs(normals[:, 0]) - .025 * np.maximum(-normals[:, 2], 0)
        hand_colour = (np.asarray(target_skin) + [2, 4, 3]) * shade[:, None]
        colours = colours * (1 - blend[:, None]) + hand_colour * blend[:, None]
    texture = np.zeros((size, size, 3), dtype=np.uint8)
    texture[covered] = np.clip(colours, 0, 255).astype(np.uint8)
    nearest = distance_transform_edt(~covered, return_distances=False, return_indices=True)
    texture[~covered] = texture[nearest[0, ~covered], nearest[1, ~covered]]
    image = Image.fromarray(texture)
    data = BytesIO()
    image.save(data, format='PNG')
    calibration = {'sourceSkinMedian': source_skin.tolist(),
                   'targetFaceSkinMedian': list(target_skin) if target_skin is not None else None,
                   'skinRgbShift': shift.tolist(),
                   'sideArmAndHandOcclusionExcluded': True}
    return data.getvalue(), calibration
