import { CARDS, type Rank } from '@love-letter/engine';
import type { ViewEvent } from './api';

/** Underline the played card and set the guessed card in italic accent. */
export function emphasize(text: string): React.ReactNode {
  const names = [...CARDS].sort((a, b) => b.name.length - a.name.length).map((c) => c.name).join('|');
  const re = new RegExp(`(guessing|the) (${names})\\b`, 'g');
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    out.push(text.slice(last, i));
    out.push(m[1] === 'guessing'
      ? <span key={i}>guessing <em>{m[2]}</em></span>
      : <span key={i}>the <u>{m[2]}</u></span>);
    last = i + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}

/** The last action on the table: the played card and what followed, until the next draw. */
export type ActionCard = { rank: Rank; who?: string };
export type Action = { kind: 'action'; seq: number; played: ViewEvent; cards: ActionCard[]; sub: string; mine: boolean; end: number };
export type Plain = { kind: 'event'; seq: number; e: ViewEvent };
export type LedgerItem = Action | Plain;

const FOLLOW_STOP = new Set(['drew', 'turn', 'played', 'round_started']);

/** Read one played card and the events it caused, starting at index `start`. */
function readAction(events: ViewEvent[], start: number, me: string): Action {
  const played = events[start]!;
  const follow: ViewEvent[] = [];
  let i = start + 1;
  for (; i < events.length; i++) {
    const e = events[i]!;
    if (FOLLOW_STOP.has(e.type)) break;
    if (e.type === 'chat') continue;
    follow.push(e);
  }
  const cards: ActionCard[] = [{ rank: played['card'] as Rank }];
  for (const e of follow) {
    if (e.type === 'guard_guess') cards.push({ rank: e['guess'] as Rank, who: 'guess' });
    if (e.type === 'eliminated' && typeof e['card'] === 'number' && !cards.some((c) => c.rank === e['card'])) cards.push({ rank: e['card'] as Rank, who: 'revealed' });
    if (e.type === 'priest_look' && typeof e['card'] === 'number') cards.push({ rank: e['card'] as Rank, who: 'seen' });
    if (e.type === 'baron_compare' && typeof e['card'] === 'number') cards.push({ rank: e['card'] as Rank, who: 'seen' });
    if (e.type === 'king_swap' && typeof e['received'] === 'number') cards.push({ rank: e['received'] as Rank, who: 'received' });
    if (e.type === 'prince_discard' && typeof e['discarded'] === 'number') cards.push({ rank: e['discarded'] as Rank, who: 'discarded' });
  }
  const sub = follow.filter((e) => e.type !== 'round_ended' && e.type !== 'game_ended').map((e) => e.text).join(' ');
  return { kind: 'action', seq: played.seq, played, cards: cards.slice(0, 3), sub, mine: played['player'] === me, end: i };
}

export function lastAction(events: ViewEvent[], me: string): Action | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const t = events[i]!.type;
    if (t === 'round_started' || t === 'game_started') return null;
    if (t === 'played') return readAction(events, i, me);
  }
  return null;
}

const LEDGER_SKIP = new Set(['room_created', 'turn', 'options_changed', 'host_changed']);

/** The whole history as ledger rows: played cards become action rows with their consequences folded in. */
export function ledgerItems(events: ViewEvent[], me: string): LedgerItem[] {
  const out: LedgerItem[] = [];
  const consumed = new Set<number>();
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (consumed.has(i) || LEDGER_SKIP.has(e.type)) continue;
    if (e.type === 'drew' && !('card' in e)) continue;
    if (e.type === 'played') {
      const a = readAction(events, i, me);
      for (let j = i + 1; j < a.end; j++) {
        const t = events[j]!.type;
        if (t !== 'chat' && t !== 'round_ended' && t !== 'game_ended') consumed.add(j);
      }
      out.push(a);
      continue;
    }
    out.push({ kind: 'event', seq: e.seq, e });
  }
  return out;
}
