import type { PeerInfo, Share } from './types';

type ScoreInput = Pick<
  PeerInfo,
  'os' | 'cpu' | 'cores' | 'memFreeMb' | 'onAc' | 'battery' | 'upKbps' | 'rtt' | 'loss' | 'share'
>;

const c = (v: number) => Math.min(1, Math.max(0, v));

export interface ScoreBreakdown {
  platform: number;
  cpu: number;
  mem: number;
  power: number;
  upload: number;
  rtt: number;
  loss: number;
  consent: number;
  total: number;
}

/**
 * NodeScorer: live 0..100 score deciding how suitable a device is to relay media.
 * Consent is absolute: share = 0 always yields score 0 and the node stays a pure receiver.
 */
export const NodeScorer = {
  breakdown(p: ScoreInput): ScoreBreakdown {
    const platform = p.os === 'windows' || p.os === 'macos' || p.os === 'linux' ? 1 : p.os === 'web' ? 0.6 : 0.35;
    const cpu = c(p.cores / 8) * 0.5 + c(1 - p.cpu / 100) * 0.5;
    const mem = c(p.memFreeMb / 4096);
    const power = p.onAc === true ? 1 : p.battery != null ? c(p.battery / 100) * 0.7 : p.onAc === null ? 0.7 : 0.3;
    const upload = c(p.upKbps / 8000);
    const rtt = c(1 - p.rtt / 300);
    const loss = c(1 - p.loss / 0.1);
    const consent = p.share === 2 ? 1 : p.share === 1 ? 0.8 : 0;
    const raw =
      platform * 0.15 + cpu * 0.2 + mem * 0.1 + power * 0.1 + upload * 0.25 + rtt * 0.1 + loss * 0.1;
    return { platform, cpu, mem, power, upload, rtt, loss, consent, total: Math.round(raw * consent * 100) };
  },
  score(p: ScoreInput): number {
    return this.breakdown(p).total;
  },
  /** whether a device may be used as a relay (super node) */
  eligible(p: Pick<PeerInfo, 'share' | 'score'>): boolean {
    return p.share > 0 && p.score >= 30;
  },
  /** max number of media children for a node */
  capacity(p: Pick<PeerInfo, 'share' | 'score'>, k: number): number {
    if (!this.eligible(p)) return 0;
    return p.share === 2 ? k : Math.min(k, 2);
  },
  defaultShare(os: PeerInfo['os']): Share {
    return os === 'android' || os === 'ios' ? 0 : 1;
  },
};
