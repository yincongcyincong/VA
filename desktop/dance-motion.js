const fullTurn = Math.PI * 2;
const stepLift = value => Math.max(0, value) ** 2;
const still = {
  sway: 0, pulse: 0, rightStep: 0, leftStep: 0, rightLift: 0, leftLift: 0,
  x: 0, y: 0, yaw: 0,
};

const home = [0, 0, 0];
const sideOut = sign => [sign * .19, 0, .018];
const sideFollow = sign => [sign * .14, 0, -.012];
const sideSteps = {
  right: [home, sideOut(-1), sideOut(-1), sideOut(-1), home, home, sideFollow(1), home, home],
  left: [home, home, sideFollow(-1), home, home, sideOut(1), sideOut(1), sideOut(1), home],
};
const kneeSteps = {
  right: [home, [-.024, .19, .23], home, home, home],
  left: [home, home, home, [.024, .19, .23], home],
};
const forwardTap = [0, 0, .22];
const backTap = [0, 0, -.17];
const tapSteps = {
  right: [home, forwardTap, home, backTap, home, home, home, home, home],
  left: [home, home, home, home, home, forwardTap, home, backTap, home],
};

function danceFeet(steps, beat, lift, strength) {
  function sample(track) {
    const phase = beat % (track.length - 1);
    const index = Math.floor(phase);
    const start = track[index];
    const end = track[index + 1];
    const t = phase - index;
    const ease = t ** 3 * (10 + t * (-15 + 6 * t));
    const arc = start === end ? 0 : Math.sin(t * Math.PI) ** 2;
    const [x, y, z] = start.map((value, axis) => (value + (end[axis] - value) * ease) * strength);
    return [x, y + arc * lift * strength, z, y * .85 + arc * .17 * strength];
  }
  const right = sample(steps.right);
  const left = sample(steps.left);
  const liftBalance = (right[1] - left[1]) / .075;
  const leftLoad = .5 + .38 * Math.tanh(liftBalance);
  const rightLoad = 1 - leftLoad;
  return {
    right, left,
    shift: right[0] * rightLoad + left[0] * leftLoad + (leftLoad - .5) * .13 * strength,
    advance: .58 * (right[2] * rightLoad + left[2] * leftLoad),
    sink: .016 * strength + Math.max(right[1], left[1]) * .025,
  };
}

function dancePose(sway, step, strength, travel, yaw, offsets) {
  return {
    ...still,
    sway: sway * .18 * strength,
    rightStep: stepLift(step) * .42 * strength,
    leftStep: stepLift(-step) * .42 * strength,
    x: sway * travel * strength,
    y: (step * step - 1) * .10 * strength,
    yaw: yaw * strength,
    offsets: Object.fromEntries(Object.entries(offsets).map(([joint, rotation]) =>
      [joint, rotation.map(angle => angle * strength)])),
  };
}

export function danceMotion(action, elapsed, strength, strideScale = 1) {
  if (!strength) return still;
  switch (action) {
    case 'dance': {
      const beat = elapsed * fullTurn * .70;
      const sway = Math.sin(beat);
      const step = Math.cos(beat);
      return {
        sway: sway * .56 * strength, pulse: Math.sin(beat * 2) * .36 * strength,
        rightStep: stepLift(step) * .68 * strength, leftStep: stepLift(-step) * .68 * strength,
        rightLift: (.46 + sway * .14) * strength, leftLift: (.46 - sway * .14) * strength,
        x: sway * .48 * strength, y: step * step * .12 * strength, yaw: sway * .13 * strength,
      };
    }
    case 'dance-side': {
      const beat = elapsed / .45;
      const stride = -Math.sin(beat * Math.PI / 4);
      const step = Math.cos(beat * Math.PI / 2);
      return {
        sway: stride * .68 * strength, pulse: step * .42 * strength,
        rightStep: stepLift(step) * .95 * strength, leftStep: stepLift(-step) * .95 * strength,
        rightLift: (.38 + stride * .25) * strength, leftLift: (.38 - stride * .25) * strength,
        x: stride * .42 * strength, y: step * step * .06 * strength, yaw: stride * .15 * strength,
        feet: danceFeet(sideSteps, beat, .042, strength * strideScale),
      };
    }
    case 'dance-spin': {
      const progress = Math.min(1, Math.max(0, (elapsed - .65) / 4.7));
      const turn = fullTurn * progress * progress * (3 - 2 * progress);
      const beat = elapsed * fullTurn * .83;
      const step = Math.sin(beat);
      const flourish = Math.sin(Math.PI * progress);
      return {
        sway: step * .12 * strength, pulse: Math.cos(beat) * .22 * strength,
        rightStep: stepLift(step) * .52 * strength, leftStep: stepLift(-step) * .52 * strength,
        rightLift: (.34 + flourish * .32) * strength, leftLift: (.34 - flourish * .15) * strength,
        x: Math.sin(turn) * flourish * .24 * strength, y: step * step * .08 * strength, yaw: turn,
      };
    }
    case 'dance-bounce': {
      const beat = elapsed * fullTurn * .90;
      const step = Math.sin(beat);
      const jump = stepLift(step);
      const bend = stepLift(-step);
      const swing = Math.sin(beat * .5);
      return {
        sway: swing * .26 * strength, pulse: Math.cos(beat) * .50 * strength,
        rightStep: bend * .62 * strength, leftStep: bend * .62 * strength,
        rightLift: (.44 + swing * .27 + jump * .11) * strength,
        leftLift: (.44 - swing * .27 + jump * .11) * strength,
        x: swing * .24 * strength, y: (jump * .27 - bend * .09) * strength, yaw: swing * .10 * strength,
      };
    }
    case 'dance-sway': {
      const beat = elapsed * fullTurn * .52;
      const sway = Math.sin(beat);
      const step = Math.cos(beat);
      const hip = Math.sin(beat - .38);
      return dancePose(sway, step, strength, .34, .15 * sway, {
        hips: [.065 * step, -.20 * hip, -.20 * sway],
        torso: [.025 * step, .11 * hip, .07 * sway],
        chest: [-.04 * step, .13 * hip, .08 * sway],
        head: [.048 * step, -.12 * sway, -.08 * sway],
        rightArm: [-.10 - .10 * step, -.12, -.04 - .22 * sway],
        leftArm: [-.10 + .10 * step, .12, .04 - .22 * sway],
        rightElbow: [0, .10, -.42 - .24 * sway],
        leftElbow: [0, -.10, .42 - .24 * sway],
        rightWrist: [.11 * step, .19, -.07 + .21 * sway],
        leftWrist: [-.11 * step, -.19, .07 + .21 * sway],
      });
    }
    case 'dance-arm-wave': {
      const beat = elapsed * fullTurn * .42;
      const wave = (phase = 0) => Math.sin(beat - phase);
      return dancePose(wave(.8), Math.cos(beat), strength, .20, .13 * wave(.6), {
        torso: [.025 * wave(), .10 * wave(.8), .05 * wave(.8)],
        chest: [0, -.18 * wave(.8), .06 * wave(.8)],
        head: [.03 * wave(), .15 * wave(1.35), -.12 * wave(.9)],
        rightArm: [-.11, -.20, -.59 - .23 * wave(.55)],
        leftArm: [-.11, .20, .59 + .23 * wave(1.75)],
        rightElbow: [0, .08, -.37 - .33 * wave(.95)],
        leftElbow: [0, -.08, .37 + .33 * wave(2.15)],
        rightWrist: [.10, .09, -.44 * wave(1.35)],
        leftWrist: [-.10, -.09, .44 * wave(2.55)],
      });
    }
    case 'dance-twist': {
      const beat = elapsed * fullTurn * .28;
      const turn = Math.sin(beat);
      const step = Math.cos(beat * 2);
      const reach = Math.sin(beat - .45);
      return dancePose(turn, step, strength, .52, 1.02 * turn, {
        hips: [.08 * step, .14 * reach, -.10 * turn],
        torso: [.04 * step, -.20 * reach, .05 * turn],
        chest: [0, -.18 * reach, .06 * turn],
        head: [.04, -.45 * reach, -.12 * turn],
        rightArm: [-.16, -.24, -.31 - .33 * reach],
        leftArm: [-.16, .24, .31 - .33 * reach],
        rightElbow: [0, .12, -.54 - .25 * reach],
        leftElbow: [0, -.12, .54 - .25 * reach],
        rightWrist: [0, .20, .20 * step],
        leftWrist: [0, -.20, -.20 * step],
      });
    }
    case 'dance-step-touch': {
      const beat = elapsed / .45;
      const sweep = -Math.sin(beat * Math.PI / 4);
      const accent = Math.sin(beat * Math.PI);
      const pose = dancePose(sweep, 0, strength, 0, sweep * .13, {
        hips: [0, -.08 * sweep, -.11 * sweep],
        chest: [.045 * accent, .16 * sweep, .08 * sweep],
        head: [0, -.12 * sweep, -.10 * sweep],
        rightArm: [-.06, .18 - .18 * sweep, -.17 - .25 * sweep],
        leftArm: [-.06, -.18 - .18 * sweep, .17 - .25 * sweep],
        rightElbow: [0, .04, -.32 + .17 * sweep - .10 * accent],
        leftElbow: [0, -.04, .32 + .17 * sweep + .10 * accent],
        rightWrist: [0, .17, .18 * accent],
        leftWrist: [0, -.17, -.18 * accent],
      });
      return { ...pose, y: 0, feet: danceFeet(sideSteps, beat, .050, strength * strideScale) };
    }
    case 'dance-knee-lift': {
      const beat = elapsed / .40;
      const swing = Math.sin(beat * Math.PI / 2);
      const pose = dancePose(swing, 0, strength, 0, -.09 * swing, {
        torso: [.06 * swing ** 2, .11 * swing, 0],
        chest: [0, .09 * swing, .04 * swing],
        head: [-.055 * swing ** 2, -.12 * swing, 0],
        rightArm: [-.04, .11 - .36 * swing, .20 + .10 * swing],
        leftArm: [-.04, -.11 - .36 * swing, -.20 + .10 * swing],
        rightElbow: [0, .09, -.40 + .15 * swing],
        leftElbow: [0, -.09, .40 + .15 * swing],
      });
      return { ...pose, y: 0, feet: danceFeet(kneeSteps, beat, .022, strength * strideScale) };
    }
    case 'dance-front-back': {
      const beat = elapsed / .45;
      const switchSide = Math.sin(beat * Math.PI / 4);
      const reach = Math.sin(beat * Math.PI / 2);
      const pose = dancePose(switchSide, 0, strength, 0, .18 * switchSide, {
        hips: [.08 * reach, -.12 * switchSide, 0],
        torso: [-.085 * reach, .13 * switchSide, 0],
        chest: [.035 * reach, -.16 * switchSide, .05 * switchSide],
        head: [0, -.15 * switchSide, -.08 * reach],
        rightArm: [-.06, .11 - .25 * reach, .03 + .19 * switchSide],
        leftArm: [-.06, -.11 - .25 * reach, -.03 + .19 * switchSide],
        rightElbow: [0, .10, -.30 - .18 * reach],
        leftElbow: [0, -.10, .30 - .18 * reach],
        rightWrist: [0, .15, -.16 * reach],
        leftWrist: [0, -.15, -.16 * reach],
      });
      return { ...pose, y: 0, feet: danceFeet(tapSteps, beat, .060, strength * strideScale) };
    }
    default: return still;
  }
}
