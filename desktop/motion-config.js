import { compileAnimation } from './motion-rig.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = Object.hasOwn;
const finite = value => Number.isFinite(value);
const boolean = value => typeof value === 'boolean';
const nonnegative = value => finite(value) && value >= 0;
const fraction = value => nonnegative(value) && value <= 1;
const curve = value => finite(value) || (typeof value === 'string' && value.length > 0 && value.length <= 384);
const name = value => typeof value === 'string' && value.trim() && value.length <= 120 && !/[\r\n\0]/u.test(value);

function list(value, test, min, max = min) {
  return Array.isArray(value) && value.length >= min && value.length <= max && value.every(test);
}

function record(value, test, limit) {
  return object(value) && Object.keys(value).length <= limit &&
    Object.entries(value).every(([key, item]) => name(key) && test(item));
}

function fields(value, schema, required = []) {
  return object(value) && required.every(key => own(value, key)) &&
    Object.entries(value).every(([key, field]) => own(schema, key) && schema[key](field));
}

const xyz = value => list(value, finite, 3);
const pair = value => list(value, finite, 2);
const curves = value => record(value, curve, 48);
const bones = value => record(value, axes => list(axes, curve, 3), 64);
const track = value => list(value, xyz, 2, 64);
const footTracks = value => fields(value, { right: track, left: track }, ['right', 'left']);
const point = value => fields(value, {
  anchor: value => ['shoulder', 'head', 'center'].includes(value), offset: xyz, swing: xyz, gap: finite,
}, ['anchor', 'offset']);

function aim(value) {
  return fields(value, {
    from: point, to: point, bend: xyz, palm: xyz, fingers: xyz, fingerSwing: xyz, fingerRelease: xyz,
    palmRelease: xyz, clavicle: finite, forearmFacing: finite, curl: pair, roll: boolean,
  }, ['from', 'bend', 'palm']) && (own(value, 'fingers') || own(value, 'forearmFacing'));
}

const timing = value => list(value, fraction, 2) && value[1] > 0;

function hand(value) {
  if (value === null) return true;
  if (value?.mode === 'aim') return fields(value, {
    mode: () => true, frequency: nonnegative, release: timing, return: timing, left: aim, right: aim, mirror: aim,
  }) && (value.left || value.right || value.mirror);
  return value?.mode === 'follow' && fields(value, {
    mode: () => true, frequency: nonnegative, phase: finite, roll: finite, flex: finite, restFlex: finite,
    reach: value => {
      const schema = { max: fraction, loweredMax: fraction, loweredRange: value => pair(value) && value[0] < value[1],
        front: fraction, lift: nonnegative, liftScale: nonnegative, liftBase: finite, bend: xyz };
      return fields(value, schema, Object.keys(schema));
    },
  }, ['frequency', 'phase', 'roll', 'flex', 'restFlex']);
}

function dance(value) {
  return value === null || fields(value, {
    channels: curves, pose: curves, bones,
    feet: value => value === null || fields(value, { right: track, left: track, lift: nonnegative, accentHeld: boolean },
      ['right', 'left', 'lift']),
    ground: value => value === null || fields(value, {
      beats: value => finite(value) && value > 0, lift: nonnegative, track: footTracks, spin: boolean,
      turns: value => finite(value) && Math.abs(value) <= 10, pitch: finite, bounce: nonnegative,
    }) && (value.spin === true ? (!own(value, 'beats') || (Number.isInteger(value.beats) && value.beats >= 2)) :
      (value.beats && own(value, 'lift') && value.track)),
  });
}

export function validateAnimation(animation, field) {
  if (animation === null || animation === undefined) return;
  if (!fields(animation, {
    requires: value => list(value, name, 0, 64), requiresFootwork: boolean,
    armOpening: fraction, standing: boolean, relaxArms: value => boolean(value) || value === 'always',
    strideScale: nonnegative, liveSpeech: boolean, bindArms: boolean,
    outfitStance: boolean, // Retain compatibility with existing performance.json overrides.
    speechStyle: value => value === null || ['natural', 'lively', 'thoughtful'].includes(value),
    blend: value => list(value, x => nonnegative(x) && x <= 30, 2), signals: curves,
    body: value => value === null || fields(value, { bones, yaw: curve }), hand, dance,
  })) throw new Error(`${field} 的程序动作配置无效。`);
  try { compileAnimation(animation); }
  catch (error) { throw new Error(field + ' ' + error.message); }
}

function mergeFields(base, patch, keys) {
  if (patch === undefined) return base;
  if (!object(patch)) return patch;
  return { ...base, ...patch, ...Object.fromEntries(keys.filter(key => object(patch[key])).map(key =>
    [key, { ...base?.[key], ...patch[key] }])) };
}

export function mergeAnimation(base, patch) {
  if (patch === undefined) return base;
  if (!object(patch)) return patch;
  const animation = mergeFields(base, patch, ['signals']);
  if (own(patch, 'body')) animation.body = mergeFields(base?.body, patch.body, ['bones']);
  if (own(patch, 'dance')) animation.dance = mergeFields(base?.dance, patch.dance, ['channels', 'pose', 'bones', 'ground', 'feet']);
  return animation;
}
