import { NodeScorer } from './scorer';
import type { MapNode, PeerInfo, Role, TreeMap } from './types';

type Lite = Pick<PeerInfo, 'id' | 'share' | 'score' | 'parent'>;

/**
 * Builds the dynamic self-healing distribution tree.
 *  - Root (teacher) feeds at most k children.
 *  - Eligible (consenting + strong) nodes become relays with limited capacity.
 *  - Existing/real attachments are kept (sticky) so healing never causes churn.
 *  - A standby parent (outside the failure domain of the main parent) is computed for each node.
 */
export function buildTree(
  rootId: string,
  peers: Lite[],
  k: number,
  prev: TreeMap | null,
  rev: number,
): TreeMap {
  const byId = new Map<string, Lite>();
  peers.forEach((p) => p.id !== rootId && byId.set(p.id, p));
  const ids = [...byId.keys()].sort((a, b) => byId.get(b)!.score - byId.get(a)!.score);

  const parentOf: Record<string, string> = {};
  const children: Record<string, string[]> = { [rootId]: [] };
  const depth: Record<string, number> = { [rootId]: 0 };
  ids.forEach((id) => (children[id] = []));
  const cap = (id: string) => (id === rootId ? k : NodeScorer.capacity(byId.get(id)!, k));
  const attached = (id: string) => id === rootId || depth[id] !== undefined;

  const attach = (id: string, parent: string) => {
    parentOf[id] = parent;
    children[parent].push(id);
    depth[id] = depth[parent] + 1;
  };

  // pass 1: keep real (reported) / previous attachments while valid
  let progress = true;
  while (progress) {
    progress = false;
    for (const id of ids) {
      if (attached(id)) continue;
      const cands = [byId.get(id)!.parent, prev?.nodes[id]?.p].filter((x): x is string => !!x);
      for (const cand of cands) {
        if ((cand === rootId || byId.has(cand)) && attached(cand) && children[cand].length < cap(cand)) {
          attach(id, cand);
          progress = true;
          break;
        }
      }
    }
  }

  // pass 2: place remaining nodes (best nodes first) at the shallowest parent with free capacity
  for (const id of ids) {
    if (attached(id)) continue;
    const pool = [rootId, ...ids.filter((x) => attached(x) && x !== id)];
    let best: string | null = null;
    let bestKey = Infinity;
    for (const cand of pool) {
      const spare = cap(cand) - children[cand].length;
      if (spare <= 0) continue;
      const key = depth[cand] * 10 - spare - (cand === rootId ? 0 : (byId.get(cand)?.score ?? 0) / 100);
      if (key < bestKey) {
        bestKey = key;
        best = cand;
      }
    }
    if (!best) {
      // every relay is full (or nobody consents to relay): overflow to the least loaded relay / root
      let bestLoad = Infinity;
      for (const cand of pool) {
        const cp = Math.max(1, cap(cand));
        const load = children[cand].length / cp + (cand === rootId ? 0.5 : 0) + depth[cand] * 0.05;
        if (cap(cand) > 0 && load < bestLoad) {
          bestLoad = load;
          best = cand;
        }
      }
      if (!best) best = rootId;
    }
    attach(id, best);
  }

  // subtree helper
  const subtree = (id: string): Set<string> => {
    const out = new Set<string>([id]);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const ch of children[cur] ?? []) {
        if (!out.has(ch)) {
          out.add(ch);
          stack.push(ch);
        }
      }
    }
    return out;
  };

  // standby parents
  const standbyLoad: Record<string, number> = {};
  const nodes: Record<string, MapNode> = {
    [rootId]: { p: null, s: null, d: 0, r: 'root' },
  };
  for (const id of ids) {
    const parent = parentOf[id];
    const avoid = parent === rootId ? subtree(id) : subtree(parent);
    let best: string | null = null;
    let bestKey = Infinity;
    const pool = [rootId, ...ids.filter((x) => NodeScorer.capacity(byId.get(x)!, k) > 0)];
    for (const cand of pool) {
      if (cand === parent || avoid.has(cand) || cand === id) continue;
      if (cand === rootId && parent === rootId) continue;
      const spare = cap(cand) - children[cand].length - (standbyLoad[cand] ?? 0);
      const key =
        (spare > 0 ? 0 : 1000) + depth[cand] * 10 + (standbyLoad[cand] ?? 0) * 3 - (cand === rootId ? -4 : (byId.get(cand)?.score ?? 0) / 100);
      if (key < bestKey) {
        bestKey = key;
        best = cand;
      }
    }
    if (!best && parent !== rootId) best = rootId;
    if (best) standbyLoad[best] = (standbyLoad[best] ?? 0) + 1;
    const role: Role = children[id].length > 0 ? 'super' : 'leaf';
    nodes[id] = { p: parent, s: best, d: depth[id], r: role };
  }

  return { rev, k, root: rootId, nodes, ts: Date.now() };
}

export function treeEquals(a: TreeMap | null, b: TreeMap): boolean {
  if (!a || a.k !== b.k) return false;
  const ka = Object.keys(a.nodes);
  if (ka.length !== Object.keys(b.nodes).length) return false;
  return ka.every((id) => {
    const x = a.nodes[id];
    const y = b.nodes[id];
    return y && x.p === y.p && x.s === y.s && x.r === y.r;
  });
}
