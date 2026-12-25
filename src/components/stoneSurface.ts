// Hand-modelled around the outline and three main planes of the pact logo.
// The viewer looks down the Z axis. Screen Y increases towards the ground.
const vertices = [
  [0,45,5], [1,35,8], [4,28,12], [12,16,15], [18,10,14], [37,1,0],
  [48,0,-6], [64,2,-3], [71,6,-5], [83,18,-8], [87,31,-7], [88,38,-9],
  [83,48,-3], [78,54,1], [72,56,4], [51,59,16], [24,59,19], [9,56,14],
  [1,52,6], [16.5,12,19], [33,22.5,32], [62.5,19.5,26], [66.5,3.5,2], [61.5,57.5,21],
  [15,49,27], [37,54,32], [3,42,16], [59,51,28], [34,41,34], [26,7,13],
  [68,35,21], [84,33,6], [7,24,-12], [15,13,-18], [38,4,-16], [67,10,-18],
  [62,28,-29], [40,44,-35], [15,36,-27], [55,54,-24], [24,53,-22], [5,49,-15],
  [69,53,-13], [79,41,-21], [29,22,-31], [57,58,-3], [27,58,-8], [61,9,-16],
];
const triangles = [
  [20,21,28], [19,29,20], [20,29,21], [19,26,2], [21,29,22], [44,38,37],
  [33,38,44], [28,21,27], [24,20,28], [24,26,19], [19,20,24], [4,29,19],
  [32,38,33], [19,2,3], [3,4,19], [33,4,3], [3,32,33], [2,32,3],
  [37,43,36], [36,43,35], [36,44,37], [35,44,36], [6,35,7], [7,22,6],
  [35,43,9], [21,22,9], [9,43,11], [11,10,9], [34,35,6], [34,44,35],
  [33,44,34], [31,10,11], [31,23,27], [21,9,31], [31,9,10], [41,32,0],
  [38,32,41], [37,38,41], [39,43,37], [15,46,16], [16,23,15], [0,32,1],
  [1,32,2], [1,26,0], [1,2,26], [22,7,8], [8,9,22], [8,7,35],
  [35,9,8], [29,4,5], [5,34,6], [5,4,33], [33,34,5], [6,22,5],
  [5,22,29], [30,27,21], [21,31,30], [30,31,27], [45,39,46], [45,46,15],
  [40,41,46], [37,41,40], [46,39,40], [40,39,37], [27,23,25], [23,16,25],
  [25,16,24], [28,27,25], [25,24,28], [17,16,46], [24,16,17], [26,24,17],
  [15,23,14], [14,45,15], [46,41,18], [18,17,46], [18,41,0], [0,26,18],
  [26,17,18], [23,31,13], [13,14,23], [39,45,13], [45,14,13], [11,43,12],
  [12,31,11], [12,13,31], [43,39,42], [39,13,42], [13,12,42], [42,12,43],
];

export const SHADES = 28;
export const GROUND = 86;

// Precompute the normal of each facet and its flecks of mineral grain once.
// Barycentric coordinates keep each fleck attached to its face on rotation.
const facets = triangles.map(([a, b, c], index) => {
  const [ux, uy, uz] = vertices[b].map((p, i) => p - vertices[a][i]);
  const [vx, vy, vz] = vertices[c].map((p, i) => p - vertices[a][i]);
  const x = uy * vz - uz * vy;
  const y = uz * vx - ux * vz;
  const z = ux * vy - uy * vx;
  const area = Math.hypot(x, y, z);
  let seed = (index + 3) * 1151;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const grain = Array.from({ length: Math.round(area / 92) }, () => {
    const r = Math.sqrt(random());
    const u = random() * r;
    return [u, r - u];
  });
  return { a, b, c, x: x / area, y: y / area, z: z / area, grain };
});

function tenth(n: number) {
  'worklet';
  return Math.round(n * 10) / 10;
}

// One projection per vertex. The hull is convex so only front-facing
// triangles are needed. Batch them by shade to limit native path updates.
export function projectStone(yaw: number, pitch: number, lift: number) {
  'worklet';
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  const sx = Math.sin(pitch), cx = Math.cos(pitch);
  const px: number[] = [], py: number[] = [];
  let foot = 0, left = 112, right = 0;
  for (const point of vertices) {
    const x = point[0] - 44, y = point[1] - 30, z = point[2];
    const screenX = 56 + x * cy + z * sy;
    const screenY = y * cx - (z * cy - x * sy) * sx;
    px.push(screenX);
    py.push(screenY);
    foot = Math.max(foot, screenY);
    left = Math.min(left, screenX);
    right = Math.max(right, screenX);
  }
  const coords: string[] = [];
  for (let i = 0; i < py.length; i++) {
    py[i] += GROUND - foot - lift;
    coords.push(`${tenth(px[i])} ${tenth(py[i])}`);
  }

  const paths = Array<string>(SHADES + 2).fill('');
  for (const face of facets) {
    const { a, b, c, x, y, z, grain } = face;
    const depth = z * cy - x * sy;
    const nz = depth * cx + y * sx;
    if (nz <= 0) continue;
    const nx = x * cy + z * sy, ny = y * cx - depth * sx;
    // Soft light from above the left shoulder and a darker band near the base.
    const light = Math.max(0, -0.38 * nx - 0.87 * ny + 0.32 * nz);
    const base = (py[a] + py[b] + py[c]) / 3;
    const tone = 0.04 + 0.84 * light + 0.06 * nz + (55 - base) * 0.0024;
    const shade = Math.round(Math.min(1, Math.max(0, tone)) * (SHADES - 1));
    paths[shade] += `M${coords[a]}L${coords[b]}L${coords[c]}Z`;
    if (nz < 0.18) continue;
    for (let i = 0; i < grain.length; i++) {
      const [u, v] = grain[i];
      const gx = px[a] * (1 - u - v) + px[b] * u + px[c] * v;
      const gy = py[a] * (1 - u - v) + py[b] * u + py[c] * v;
      paths[SHADES + i % 2] += `M${tenth(gx)} ${tenth(gy)}h.32`;
    }
  }
  return { paths, width: right - left, air: Math.min(1, lift / 14) };
}
