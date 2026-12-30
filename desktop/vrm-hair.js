// three-vrm 2.0.10 transforms capsule endpoints with the avatar, but compares
// unscaled radii in world space. Hair uses hip-relative coordinates. Hem stiffness
// and gravity are already calibrated for the VA stage. Only radii need scaling.
export function fitSpringCollisions(manager, scale) {
  if (!manager || !Number.isFinite(scale) || scale <= 0) return;
  const shapes = new Set();
  for (const joint of manager.joints) {
    joint.settings.hitRadius *= scale;
    for (const group of joint.colliderGroups) {
      for (const collider of group.colliders) shapes.add(collider.shape);
    }
  }
  for (const shape of shapes) shape.radius *= scale;
  manager.reset();
}
