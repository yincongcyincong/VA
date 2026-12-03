import { Box3, BufferAttribute, MathUtils, Vector3 } from 'three';

const bundled = new Set(['DeepSeek', 'Claude', 'GPT', 'Gemini 娘', 'GLM', 'Grok', 'Qwen', 'Kimi', 'MiniMax', '豆包']);
const kneeDepthModels = new Set(['Claude', 'GPT', 'Gemini 娘', 'GLM', 'Kimi', 'MiniMax']);

// Identify whole pieces, including UV seams and ornaments painted with pelvis
// weights. A per-vertex weight cutoff leaves holes inside the shoe and lets
// its heel or toe follow the pelvis while the rest follows the planted foot.
function shoeRegions(mesh, legs, up, lateral) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const length = Math.max(...legs.map(leg => leg.length));
  const ceiling = Math.max(...legs.map(leg => leg.ankle.dot(up) + leg.length * .95));
  const tolerance = length * 1e-4;
  const parent = new Int32Array(position.count).fill(-1), points = [], seams = new Map();
  const find = i => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    while (i !== root) { const next = parent[i]; parent[i] = root; i = next; }
    return root;
  };
  const join = (i, j) => {
    if (parent[i] < 0 || parent[j] < 0) return;
    const a = find(i), b = find(j);
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  };
  for (let i = 0; i < position.count; i++) {
    const point = new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    if (point.dot(up) > ceiling) continue;
    points[i] = point; parent[i] = i;
    const key = point.toArray().map(value => Math.round(value / tolerance)).join(',');
    if (seams.has(key)) join(i, seams.get(key));
    else seams.set(key, i);
  }
  const index = mesh.geometry.index;
  for (let i = 0; i + 2 < (index?.count ?? position.count); i += 3) {
    const a = index ? index.getX(i) : i, b = index ? index.getX(i + 1) : i + 1, c = index ? index.getX(i + 2) : i + 2;
    join(a, b); join(b, c); join(a, c);
  }
  const groups = new Map();
  for (let i = 0; i < position.count; i++) {
    if (parent[i] < 0) continue;
    const root = find(i);
    let group = groups.get(root);
    if (!group) {
      group = { vertices: [], bounds: new Box3(), own: legs.map(() => 0), foot: 0 };
      groups.set(root, group);
    }
    group.vertices.push(i); group.bounds.expandByPoint(points[i]);
    for (let slot = 0; slot < 4; slot++) {
      const joint = skinIndex.getComponent(i, slot), weight = skinWeight.getComponent(i, slot);
      for (const [side, leg] of legs.entries()) {
        if (leg.joints.includes(joint)) group.own[side] += weight;
        if (leg.shoeJoints.includes(joint)) group.foot += weight;
      }
    }
  }
  const assignments = new Map(), bounds = legs.map(() => new Box3());
  const closest = point => legs.reduce((best, leg, side) =>
    Math.abs(point.dot(lateral) - leg.ankle.dot(lateral)) <
      Math.abs(point.dot(lateral) - legs[best].ankle.dot(lateral)) ? side : best, 0);
  for (const group of groups.values()) {
    const total = group.own.reduce((sum, weight) => sum + weight, 0);
    if (group.vertices.length < 3) continue;
    if (group.foot / group.vertices.length < .04 || total / group.vertices.length < .2) continue;
    const dominant = group.own.findIndex(weight => weight > total * .9);
    for (const i of group.vertices) {
      // MiniMax's shoes touch in the source mesh; split that connected piece
      // across the stance rather than sending both shoes to the same bone.
      const side = dominant >= 0 ? dominant : closest(points[i]);
      assignments.set(i, side); bounds[side].expandByPoint(points[i]);
    }
    group.shoe = true;
  }
  // Separate flowers, laces and heel pieces can have entirely pelvis weights.
  // Only absorb pieces enclosed by a shoe's bounds; long dress hems stay out.
  const envelopes = bounds.map(bound => bound.clone().expandByScalar(length * .04));
  for (const group of groups.values()) {
    if (group.shoe) continue;
    const side = envelopes.findIndex(bound => !bound.isEmpty() && bound.containsBox(group.bounds));
    if (side >= 0) for (const i of group.vertices) assignments.set(i, side);
    else for (const i of group.vertices) {
      // Some lace triangles share a connection with an upper garment. Keep
      // their strongly leg-weighted vertices when they lie inside the boot.
      const side = envelopes.findIndex((bound, side) => {
        if (!bound.containsPoint(points[i])) return false;
        let own = 0;
        for (let slot = 0; slot < 4; slot++) if (legs[side].joints.includes(skinIndex.getComponent(i, slot))) {
          own += skinWeight.getComponent(i, slot);
        }
        return own > .5;
      });
      if (side >= 0) assignments.set(i, side);
    }
  }
  return { assignments, points };
}

function alignKnees(vrm, legs, records, up) {
  const forward = new Vector3(0, 0, 1).transformDirection(vrm.scene.matrixWorld);
  const changed = new Set(), goals = [];
  for (const leg of legs) {
    const sections = [[], []];
    for (const { candidates, assignments, points } of records) {
      for (const [i, side] of assignments) {
        if (candidates[side].foot !== leg.foot) continue;
        const height = points[i].clone().sub(leg.ankle).dot(up) / leg.length;
        if (height >= .3 && height <= .55) sections[0].push(points[i]);
        if (height >= .65 && height <= .9) sections[1].push(points[i]);
      }
    }
    const center = points => {
      if (points.length < 12) return;
      const depths = points.map(point => point.dot(forward)).sort((a, b) => a - b);
      return { depth: (depths[Math.floor(depths.length * .1)] + depths[Math.floor(depths.length * .9)]) / 2,
        height: points.reduce((sum, point) => sum + point.dot(up), 0) / points.length };
    };
    const low = center(sections[0]), high = center(sections[1]);
    if (!low && !high) continue;
    const knee = leg.calf.getWorldPosition(new Vector3());
    let depth = (high ?? low).depth;
    if (low && high && high.height - low.height > leg.length * .1) {
      depth += (high.depth - low.depth) * Math.min(.75, (knee.dot(up) - high.height) / (high.height - low.height));
    }
    const offset = depth - knee.dot(forward);
    if (Math.abs(offset) < leg.length * .03 || Math.abs(offset) > leg.length * .7) continue;
    goals.push({ leg, goal: knee.addScaledVector(forward, offset) });
  }
  if (vrm.meta.name === 'Claude' && legs.length === 2 && goals.length === 1) {
    // Claude's long dress leaves too few right-calf vertices for a section.
    // Transfer the measured knee bend relative to each hip-to-ankle line,
    // preserving the source stance instead of leaving one knee behind it.
    const lineDepth = leg => {
      const hip = vrm.humanoid.getRawBoneNode(leg.side + 'UpperLeg').getWorldPosition(new Vector3());
      const knee = leg.calf.getWorldPosition(new Vector3());
      const ratio = (knee.dot(up) - hip.dot(up)) / (leg.ankle.dot(up) - hip.dot(up));
      return MathUtils.lerp(hip.dot(forward), leg.ankle.dot(forward), ratio);
    };
    const measured = goals[0], other = legs.find(leg => leg !== measured.leg);
    const bend = measured.goal.dot(forward) - lineDepth(measured.leg);
    const goal = other.calf.getWorldPosition(new Vector3());
    goal.addScaledVector(forward, lineDepth(other) + bend - goal.dot(forward));
    goals.push({ leg: other, goal });
  }
  for (const { leg, goal } of goals) {
    // The generated depth probes sometimes hit the skirt instead of the knee.
    // Recenter the joint in the connected leg surface, preserving feet and the
    // complete rest mesh by updating the affected inverse bind matrix.
    for (const normalized of [false, true]) {
      const get = name => normalized ? vrm.humanoid.getNormalizedBoneNode?.(name) : vrm.humanoid.getRawBoneNode(name);
      const calf = get(leg.side + 'LowerLeg'), foot = get(leg.side + 'Foot');
      if (!calf || !foot) continue;
      const ankle = foot.getWorldPosition(new Vector3());
      calf.position.copy(calf.parent.worldToLocal(goal.clone())); calf.updateWorldMatrix(true, true);
      foot.position.copy(foot.parent.worldToLocal(ankle)); foot.updateWorldMatrix(true, true);
      const rest = normalized ? vrm.humanoid.normalizedRestPose : vrm.humanoid.rawRestPose;
      if (rest) {
        rest[leg.side + 'LowerLeg'].position = calf.position.toArray();
        rest[leg.side + 'Foot'].position = foot.position.toArray();
      }
    }
    changed.add(leg.calf);
  }
  for (const { mesh } of records) for (const [i, bone] of mesh.skeleton.bones.entries()) {
    if (changed.has(bone)) mesh.skeleton.boneInverses[i].copy(bone.matrixWorld).invert();
  }
}

// MiniMax's generated mesh contains real triangles connecting the two soles.
// Assigning each shoe to its own foot still stretches those triangles between
// them. Remove only the low, cross-foot bridge; all vertices, UVs, weights and
// morph targets stay intact, and no skirt/cuff triangles enter this selection.
function separateMiniMaxSoles(mesh, legs, up) {
  if (mesh.userData.vaSeparatedSoles) return;
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const index = mesh.geometry.index;
  if (!index || !skinIndex || !skinWeight || legs.length !== 2) return;
  const feet = legs.map(leg => mesh.skeleton.bones.indexOf(leg.foot));
  const ceiling = Math.max(...legs.map(leg => leg.ankle.dot(up) + leg.length * .2));
  const sides = new Int8Array(position.count).fill(-1), point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    if (point.dot(up) > ceiling) continue;
    for (let slot = 0; slot < 4; slot++) {
      if (skinWeight.getComponent(i, slot) < .98) continue;
      sides[i] = feet.indexOf(skinIndex.getComponent(i, slot));
    }
  }
  const kept = [], prefix = new Uint32Array(index.count + 1);
  for (let i = 0; i + 2 < index.count; i += 3) {
    const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const labels = ids.map(vertex => sides[vertex]);
    const bridge = labels.includes(0) && labels.includes(1);
    if (!bridge) kept.push(...ids);
    prefix[i + 1] = prefix[i + 2] = prefix[i + 3] = kept.length;
  }
  if (kept.length === index.count) return;
  const groups = mesh.geometry.groups.map(group => ({ start: prefix[group.start],
    count: prefix[group.start + group.count] - prefix[group.start], materialIndex: group.materialIndex }));
  mesh.geometry.setIndex(new BufferAttribute(new index.array.constructor(kept), 1));
  mesh.geometry.clearGroups();
  for (const group of groups) if (group.count) mesh.geometry.addGroup(group.start, group.count, group.materialIndex);
  mesh.userData.vaSeparatedSoles = (index.count - kept.length) / 3;
}

// Keep the sole and heel rigid, fading into the calf above the ankle.
export function stabilizeWindowsFootwear(vrm) {
  if (!bundled.has(vrm?.meta?.name)) return;
  vrm.scene.updateWorldMatrix(true, true);
  const up = new Vector3(0, 1, 0).transformDirection(vrm.scene.matrixWorld);
  const lateral = new Vector3(1, 0, 0).transformDirection(vrm.scene.matrixWorld);
  const legs = ['left', 'right'].map(side => {
    const calf = vrm.humanoid.getRawBoneNode(side + 'LowerLeg');
    const foot = vrm.humanoid.getRawBoneNode(side + 'Foot');
    const toes = vrm.humanoid.getRawBoneNode(side + 'Toes');
    if (!calf || !foot) return;
    const ankle = foot.getWorldPosition(new Vector3());
    const length = calf.getWorldPosition(new Vector3()).distanceTo(ankle);
    return length > 1e-5 ? { side, calf, foot, toes, ankle, length } : undefined;
  }).filter(Boolean);
  const records = [];
  vrm.scene.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !skinIndex || !skinWeight) return;
    const candidates = legs.map(leg => ({ ...leg, index: mesh.skeleton.bones.indexOf(leg.foot),
      calfIndex: mesh.skeleton.bones.indexOf(leg.calf),
      shoeJoints: [leg.foot, leg.toes].map(bone => mesh.skeleton.bones.indexOf(bone)).filter(i => i >= 0),
      joints: [leg.calf, leg.foot, leg.toes].map(bone => mesh.skeleton.bones.indexOf(bone)).filter(i => i >= 0) }))
      .filter(leg => leg.index >= 0 && leg.calfIndex >= 0);
    if (!candidates.length) return;
    const { assignments, points } = shoeRegions(mesh, candidates, up, lateral);
    records.push({ mesh, candidates, assignments, points });
  });
  if (kneeDepthModels.has(vrm.meta.name)) alignKnees(vrm, legs, records, up);
  for (const { mesh, candidates, assignments, points } of records) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    let indices, weights;
    for (const [i, side] of assignments) {
      const leg = candidates[side];
      const height = points[i].clone().sub(leg.ankle).dot(up) / leg.length;
      const blend = 1 - MathUtils.smoothstep(height, .65, .95);
      if (blend <= 0) continue;
      const foot = 1 - MathUtils.smoothstep(height, .18, .36);
      const merged = new Map([[leg.index, blend * foot], [leg.calfIndex, blend * (1 - foot)]]);
      for (let slot = 0; slot < 4; slot++) {
        const joint = skinIndex.getComponent(i, slot), weight = skinWeight.getComponent(i, slot) * (1 - blend);
        if (weight > 0) merged.set(joint, (merged.get(joint) ?? 0) + weight);
      }
      const kept = [...merged].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = kept.reduce((sum, [, weight]) => sum + weight, 0);
      while (kept.length < 4) kept.push([0, 0]);
      indices ??= skinIndex.clone(); weights ??= skinWeight.clone();
      indices.setXYZW(i, ...kept.map(([joint]) => joint));
      weights.setXYZW(i, ...kept.map(([, weight]) => weight / total));
    }
    if (indices) {
      mesh.geometry.setAttribute('skinIndex', indices);
      mesh.geometry.setAttribute('skinWeight', weights);
    }
    if (vrm.meta.name === 'MiniMax') separateMiniMaxSoles(mesh, legs, up);
  }
}
