// Keep the original multiplication order for each sampler's floating-point rounding.
export const stepEase = (t, cube = t ** 3) => cube * (10 + t * (-15 + 6 * t));

export function sampleTrack(track, beat, scale, accentHeld = false, ease = stepEase) {
  const phase = Math.max(0, beat) % (track.length - 1);
  const index = Math.floor(phase), t = phase - index;
  const start = track[index], end = track[index + 1];
  const moving = start.some((value, axis) => value !== end[axis] || (accentHeld && value !== 0));
  const arc = moving ? Math.sin(Math.PI * t) ** 2 : 0;
  const blend = ease(t);
  const position = start.map((value, axis) => (value + (end[axis] - value) * blend) * scale);
  return { position, arc };
}

export function sampleSteps({ track, lift, stepPitch }, beat, scale, pitchScale, ease = stepEase) {
  function step(points) {
    const { position, arc } = sampleTrack(points, beat, scale, false, ease);
    position[1] += arc * lift * scale;
    return [...position, arc * stepPitch * pitchScale];
  }
  return { right: step(track.right), left: step(track.left) };
}

export function sampleTurn({ beats, turn, lift, stepPitch }, beat, stance, strength, ease = stepEase) {
  const index = Math.min(beats - 1, Math.floor(beat)), t = Math.min(1, beat - index);
  const angle = count => turn * ease(Math.max(0, Math.min(1, count / (beats - 1))));
  const feet = { heading: {} };
  for (const [side, sign, parity] of [['right', -1, 0], ['left', 1, 1]]) {
    const moving = index % 2 === parity;
    const from = angle(Math.max(0, index - (moving ? 1 : 0))), to = moving ? angle(index + 1) : from;
    const heading = from + (to - from) * ease(t);
    const arc = moving ? Math.sin(Math.PI * t) ** 2 : 0;
    feet[side] = [sign * stance * (Math.cos(heading) - 1) * strength,
      arc * lift * strength, -sign * stance * Math.sin(heading) * strength, arc * stepPitch * strength];
    feet.heading[side] = heading;
  }
  return feet;
}

export function applyFootBalance(feet, beat, strength, {
  balanceHeight = .04, balanceWeight = .45, weightShift = .075, advance = .4,
  sink = .035, sinkPulse = .018, bounce = 0,
}) {
  const balance = Math.tanh((feet.right[1] - feet.left[1]) / balanceHeight);
  const leftLoad = .5 + balanceWeight * balance, rightLoad = 1 - leftLoad;
  feet.shift = feet.right[0] * rightLoad + feet.left[0] * leftLoad + weightShift * balance * strength;
  feet.advance = advance * (feet.right[2] * rightLoad + feet.left[2] * leftLoad);
  feet.sink = (sink + sinkPulse * Math.sin(beat * Math.PI) ** 2 +
    bounce * Math.sin(beat * Math.PI / 2) ** 2) * strength;
}
