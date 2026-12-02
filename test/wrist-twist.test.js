import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bone, Group, Quaternion, Vector3 } from "three";
import { shareWristTwist } from "../desktop/hand-gestures.js";

test('forearm roll preserves palm orientation and wrist location while removing the crushing hand twist', () => {
  for (const sign of [-1, 1]) for (const angle of [-2.2, 1.9]) {
    const root = new Group(), lower = new Bone(), hand = new Bone();
    root.rotation.set(.2, -.35, .1); root.add(lower); lower.add(hand);
    lower.rotation.set(.5, .1, .7);
    hand.position.set(sign * .28, 0, 0);
    const rest = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), .12);
    hand.quaternion.setFromAxisAngle(new Vector3(sign, 0, 0), angle).multiply(rest);
    const location = hand.getWorldPosition(new Vector3());
    const facing = hand.getWorldQuaternion(new Quaternion());
    shareWristTwist(lower, hand, rest);
    assert.ok(hand.getWorldPosition(new Vector3()).distanceTo(location) < 1e-8);
    assert.ok(hand.getWorldQuaternion(new Quaternion()).angleTo(facing) < 1e-7);
    assert.ok(hand.quaternion.angleTo(rest) < Math.abs(angle) * .21);
  }
});
