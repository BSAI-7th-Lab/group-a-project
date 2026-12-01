import {describe, expect, it} from 'vitest';
import {computeWalkCost} from './walkMath.ts';

const wall = [{x: 400, y: 0, width: 50, height: 600}];

describe('computeWalkCost', () => {
  it('is blocked when an obstacle lies on the straight path', () => {
    expect(computeWalkCost({x: 100, y: 300}, {x: 800, y: 300}, wall).blocked).toBe(true);
  });
  it('is clear when the path avoids obstacles', () => {
    expect(computeWalkCost({x: 100, y: 300}, {x: 300, y: 300}, wall).blocked).toBe(false);
  });
  it('is clear with no obstacles', () => {
    expect(computeWalkCost({x: 0, y: 0}, {x: 10, y: 10}, []).blocked).toBe(false);
  });
});
