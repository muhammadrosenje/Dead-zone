import { ObstacleBox } from './cityMap';

export interface GridNode {
  gx: number;
  gz: number;
}

/**
 * 2D Grid A* Pathfinder & Line-of-Sight raycaster for zombie navigation.
 * Grid covers [-40, 40] meters at 2.0m cell size (40x40 = 1600 cells).
 */
export class GridPathfinder {
  public readonly cellSize = 2.0;
  public readonly halfExtent = 40;
  public readonly cols = 40;
  public readonly rows = 40;
  private readonly blocked: Uint8Array;
  private readonly obstacles: ObstacleBox[];

  // Reusable typed arrays to keep pathfinding allocation-free
  private readonly gScore: Float32Array;
  private readonly fScore: Float32Array;
  private readonly cameFrom: Int32Array;
  private readonly closed: Uint8Array;
  private readonly openSet: Uint8Array;
  private readonly heap: Int32Array;

  constructor(obstacles: ObstacleBox[], agentPadding = 0.65) {
    this.obstacles = obstacles;
    const total = this.cols * this.rows;
    this.blocked = new Uint8Array(total);
    this.gScore = new Float32Array(total);
    this.fScore = new Float32Array(total);
    this.cameFrom = new Int32Array(total);
    this.closed = new Uint8Array(total);
    this.openSet = new Uint8Array(total);
    this.heap = new Int32Array(total);

    for (let gz = 0; gz < this.rows; gz++) {
      for (let gx = 0; gx < this.cols; gx++) {
        const wx = this.gridToWorldX(gx);
        const wz = this.gridToWorldZ(gz);
        let isBlocked = false;
        // Keep outer boundary cell blocked
        if (gx === 0 || gz === 0 || gx === this.cols - 1 || gz === this.rows - 1) {
          isBlocked = true;
        } else {
          for (let i = 0; i < obstacles.length; i++) {
            const ob = obstacles[i];
            if (
              wx >= ob.minX - agentPadding &&
              wx <= ob.maxX + agentPadding &&
              wz >= ob.minZ - agentPadding &&
              wz <= ob.maxZ + agentPadding
            ) {
              isBlocked = true;
              break;
            }
          }
        }
        this.blocked[gz * this.cols + gx] = isBlocked ? 1 : 0;
      }
    }
  }

  public worldToGridX(x: number): number {
    return Math.max(0, Math.min(this.cols - 1, Math.floor((x + this.halfExtent) / this.cellSize)));
  }

  public worldToGridZ(z: number): number {
    return Math.max(0, Math.min(this.rows - 1, Math.floor((z + this.halfExtent) / this.cellSize)));
  }

  public gridToWorldX(gx: number): number {
    return -this.halfExtent + (gx + 0.5) * this.cellSize;
  }

  public gridToWorldZ(gz: number): number {
    return -this.halfExtent + (gz + 0.5) * this.cellSize;
  }

  private findNearestWalkable(gx: number, gz: number): number {
    const startIdx = gz * this.cols + gx;
    if (!this.blocked[startIdx]) return startIdx;

    for (let r = 1; r <= 5; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const nx = gx + dx;
          const nz = gz + dz;
          if (nx >= 0 && nx < this.cols && nz >= 0 && nz < this.rows) {
            const idx = nz * this.cols + nx;
            if (!this.blocked[idx]) return idx;
          }
        }
      }
    }
    return startIdx;
  }

  /**
   * Computes a world-space waypoint path from (sx, sz) to (tx, tz) using bounded A*
   * (max 320 node expansions) into a reusable waypoint array to avoid GC churn.
   */
  public findPath(
    sx: number,
    sz: number,
    tx: number,
    tz: number,
    out?: Array<{ x: number; z: number }>,
  ): Array<{ x: number; z: number }> {
    const result = out ?? [];
    result.length = 0;

    try {
      if (!Number.isFinite(sx) || !Number.isFinite(sz) || !Number.isFinite(tx) || !Number.isFinite(tz)) {
        result.push({ x: 0, z: 0 });
        return result;
      }

      const startIdx = this.findNearestWalkable(this.worldToGridX(sx), this.worldToGridZ(sz));
      const goalIdx = this.findNearestWalkable(this.worldToGridX(tx), this.worldToGridZ(tz));

      if (startIdx === goalIdx) {
        result.push({ x: tx, z: tz });
        return result;
      }

      // Fast path: if clear line-of-sight, return direct waypoint without running A*
      if (this.hasLineOfSight(sx, sz, tx, tz, false)) {
        result.push({ x: tx, z: tz });
        return result;
      }

      this.gScore.fill(1e9);
      this.fScore.fill(1e9);
      this.cameFrom.fill(-1);
      this.closed.fill(0);
      this.openSet.fill(0);

      const goalX = goalIdx % this.cols;
      const goalZ = Math.floor(goalIdx / this.cols);

      const heuristic = (idx: number) => {
        const x = idx % this.cols;
        const z = Math.floor(idx / this.cols);
        const dx = Math.abs(x - goalX);
        const dz = Math.abs(z - goalZ);
        return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz);
      };

      let heapSize = 0;
      const pushHeap = (idx: number) => {
        let i = heapSize++;
        this.heap[i] = idx;
        while (i > 0) {
          const parent = (i - 1) >> 1;
          if (this.fScore[this.heap[i]] < this.fScore[this.heap[parent]]) {
            const tmp = this.heap[i];
            this.heap[i] = this.heap[parent];
            this.heap[parent] = tmp;
            i = parent;
          } else {
            break;
          }
        }
      };

      const popHeap = (): number => {
        const top = this.heap[0];
        heapSize--;
        if (heapSize > 0) {
          this.heap[0] = this.heap[heapSize];
          let i = 0;
          while (true) {
            const left = i * 2 + 1;
            const right = left + 1;
            let smallest = i;
            if (left < heapSize && this.fScore[this.heap[left]] < this.fScore[this.heap[smallest]]) {
              smallest = left;
            }
            if (right < heapSize && this.fScore[this.heap[right]] < this.fScore[this.heap[smallest]]) {
              smallest = right;
            }
            if (smallest !== i) {
              const tmp = this.heap[i];
              this.heap[i] = this.heap[smallest];
              this.heap[smallest] = tmp;
              i = smallest;
            } else {
              break;
            }
          }
        }
        return top;
      };

      this.gScore[startIdx] = 0;
      this.fScore[startIdx] = heuristic(startIdx);
      this.openSet[startIdx] = 1;
      pushHeap(startIdx);

      const dirs = [
        [1, 0, 1],
        [-1, 0, 1],
        [0, 1, 1],
        [0, -1, 1],
        [1, 1, 1.4142],
        [1, -1, 1.4142],
        [-1, 1, 1.4142],
        [-1, -1, 1.4142],
      ];

      // Bounded A* budget: max 320 expansions per search so CPU stays flat
      const MAX_ITERATIONS = 320;
      let iterations = 0;
      let found = false;
      let bestNode = startIdx;
      let bestHeuristic = heuristic(startIdx);

      while (heapSize > 0 && iterations < MAX_ITERATIONS) {
        iterations++;
        const current = popHeap();
        this.openSet[current] = 0;

        if (current === goalIdx) {
          found = true;
          bestNode = goalIdx;
          break;
        }

        const hCur = heuristic(current);
        if (hCur < bestHeuristic) {
          bestHeuristic = hCur;
          bestNode = current;
        }

        this.closed[current] = 1;
        const cx = current % this.cols;
        const cz = Math.floor(current / this.cols);

        for (let d = 0; d < 8; d++) {
          const dx = dirs[d][0];
          const dz = dirs[d][1];
          const cost = dirs[d][2];
          const nx = cx + dx;
          const nz = cz + dz;

          if (nx < 0 || nx >= this.cols || nz < 0 || nz >= this.rows) continue;
          const nIdx = nz * this.cols + nx;
          if (this.closed[nIdx] || this.blocked[nIdx]) continue;

          if (dx !== 0 && dz !== 0) {
            if (this.blocked[cz * this.cols + (cx + dx)] || this.blocked[(cz + dz) * this.cols + cx]) {
              continue;
            }
          }

          const tentativeG = this.gScore[current] + cost;
          if (tentativeG < this.gScore[nIdx]) {
            this.cameFrom[nIdx] = current;
            this.gScore[nIdx] = tentativeG;
            this.fScore[nIdx] = tentativeG + heuristic(nIdx);
            if (!this.openSet[nIdx]) {
              this.openSet[nIdx] = 1;
              pushHeap(nIdx);
            }
          }
        }
      }

      const endNode = found ? goalIdx : bestNode;
      if (endNode === startIdx) {
        result.push({ x: tx, z: tz });
        return result;
      }

      let curr = endNode;
      let guard = 0;
      while (curr !== -1 && curr !== startIdx && guard < 120) {
        guard++;
        const gx = curr % this.cols;
        const gz = Math.floor(curr / this.cols);
        result.push({ x: this.gridToWorldX(gx), z: this.gridToWorldZ(gz) });
        curr = this.cameFrom[curr];
      }
      result.reverse();
      if (found && result.length > 0) {
        result[result.length - 1] = { x: tx, z: tz };
      } else if (result.length === 0) {
        result.push({ x: tx, z: tz });
      }
      return result;
    } catch {
      result.length = 0;
      result.push({ x: Number.isFinite(tx) ? tx : 0, z: Number.isFinite(tz) ? tz : 0 });
      return result;
    }
  }

  /**
   * 2D slab raycast against obstacles for Line-of-Sight detection.
   * When sightOnly=true, low cover (like barriers/cars) does not block eye-level vision.
   */
  public hasLineOfSight(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    sightOnly = true,
  ): boolean {
    try {
      const dx = bx - ax;
      const dz = bz - az;
      const distSq = dx * dx + dz * dz;
      if (distSq < 0.01) return true;

      for (let i = 0; i < this.obstacles.length; i++) {
        const ob = this.obstacles[i];
        if (sightOnly && !ob.blocksSight) continue;
        const pad = sightOnly ? 0.0 : 0.45;
        if (
          this.segmentIntersectsAABB(
            ax,
            az,
            bx,
            bz,
            ob.minX - pad,
            ob.maxX + pad,
            ob.minZ - pad,
            ob.maxZ + pad,
          )
        ) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  private segmentIntersectsAABB(
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
  ): boolean {
    let tmin = 0;
    let tmax = 1;
    const dx = x2 - x1;
    const dz = z2 - z1;

    if (Math.abs(dx) < 1e-6) {
      if (x1 < minX || x1 > maxX) return false;
    } else {
      const invD = 1 / dx;
      let t1 = (minX - x1) * invD;
      let t2 = (maxX - x1) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return false;
    }

    if (Math.abs(dz) < 1e-6) {
      if (z1 < minZ || z1 > maxZ) return false;
    } else {
      const invD = 1 / dz;
      let t1 = (minZ - z1) * invD;
      let t2 = (maxZ - z1) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return false;
    }

    return true;
  }
}
