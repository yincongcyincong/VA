const fullTurn = Math.PI * 2;
const stepLift = value => Math.max(0, value) ** 2;
const still = {
  sway: 0, pulse: 0, rightStep: 0, leftStep: 0, rightLift: 0, leftLift: 0,
  x: 0, y: 0, yaw: 0,
};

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

export function danceMotion(action, elapsed, strength) {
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
      const beat = elapsed * fullTurn * .46;
      const stride = Math.sin(beat);
      const step = Math.cos(beat);
      return {
        sway: stride * .68 * strength, pulse: step * .42 * strength,
        rightStep: stepLift(step) * .95 * strength, leftStep: stepLift(-step) * .95 * strength,
        rightLift: (.38 + stride * .25) * strength, leftLift: (.38 - stride * .25) * strength,
        x: stride * .96 * strength, y: step * step * .11 * strength, yaw: stride * .15 * strength,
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
    default: return still;
  }
}
