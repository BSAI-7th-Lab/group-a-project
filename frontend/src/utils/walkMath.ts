export function computeWalkCost(
  a: {x: number; y: number},
  b: {x: number; y: number},
  obstacles: {x: number; y: number; width: number; height: number}[],
): {blocked: boolean} {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);

  for (const rect of obstacles) {
    if (
      maxX < rect.x ||
      minX > rect.x + rect.width ||
      maxY < rect.y ||
      minY > rect.y + rect.height
    ) {
      continue;
    }
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      if (
        px >= rect.x &&
        px <= rect.x + rect.width &&
        py >= rect.y &&
        py <= rect.y + rect.height
      ) {
        return {blocked: true};
      }
    }
  }
  return {blocked: false};
}
