import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CARDS, cardByRank, type LegalMove, type Rank } from '@love-letter/engine';
import { api, ApiError, getName, getToken, setName, setToken, subscribe, type RoomView, type ViewEvent } from './api';
import { Slip } from './Card';
import { copyText } from './copy';
import { emphasize, lastAction } from './history';
import { Shield } from './Shield';
import { Side, SIDE_TABS, type SideTab } from './Side';
import { useWorld } from './world/Stage';
import type { CardSpec, Pose, SeatSpec } from './world/world';

type Act = (fn: () => Promise<unknown>) => void;

export function Room({ id, navigate }: { id: string; navigate: (to: string) => void }) {
  const [token, setTok] = useState<string | null>(() => getToken(id));
  const [view, setView] = useState<RoomView | null>(null);
  const [events, setEvents] = useState<ViewEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const seqRef = useRef(0);
  const gen = useRef(0);

  const refresh = useCallback(async () => {
    const g = gen.current;
    try {
      const v = await api.view(id, token);
      if (g !== gen.current) return;
      setView(v);
      if (token && !v.you) { setToken(id, null); setTok(null); }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setNotFound(true);
    }
  }, [id, token]);

  useEffect(() => {
    gen.current += 1;
    let closed = false;
    let unsub = () => {};
    (async () => {
      try {
        const v = await api.view(id, token);
        if (closed) return;
        setView(v);
        if (token && !v.you) { setToken(id, null); setTok(null); return; }
        const backlog = await api.events(id, token);
        if (closed) return;
        setEvents(backlog.events);
        seqRef.current = backlog.seq;
        let pending = false;
        unsub = subscribe(id, token, backlog.seq, (e) => {
          if (e.seq <= seqRef.current) return;
          seqRef.current = e.seq;
          setEvents((prev) => [...prev.slice(-600), e]);
          if (!pending) {
            pending = true;
            setTimeout(() => { pending = false; if (!closed) void refresh(); }, 30);
          }
        }, setConnected);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) setNotFound(true);
      }
    })();
    return () => { closed = true; unsub(); };
  }, [id, token, refresh]);

  const fail = (e: unknown) => {
    setError(e instanceof ApiError ? e.message : String(e));
    setTimeout(() => setError(null), 4000);
  };
  const act: Act = (fn) => { fn().then(() => refresh()).catch(fail); };

  if (notFound) {
    return (
      <main className="center">
        <h1>No such room</h1>
        <p>Room {id} doesn't exist, or it expired two days after the last move.</p>
        <button className="btn" onClick={() => navigate('/')}>Home</button>
      </main>
    );
  }
  if (!view) return <main className="center"><p>Opening the room…</p></main>;

  const g = view.game;
  const inGame = !!g && g.phase !== 'lobby';
  const leave = () => act(async () => { await api.leave(id, token!); setToken(id, null); setTok(null); });
  const brand = <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="brand">Reach the Princess</a>;

  return (
    <>
      {error && <div className="toast" role="alert">{error}</div>}
      {view.you && inGame ? (
        <Table id={id} view={view} token={token!} act={act} events={events} brand={brand} connected={connected} onLeave={leave} />
      ) : (
        <div className="room">
          <header className="topbar">{brand}{view.you && <button className="link" onClick={leave}>Leave</button>}</header>
          {view.you
            ? <Lobby id={id} view={view} token={token!} act={act} />
            : <JoinPanel id={id} view={view} onJoined={(t) => { setToken(id, t); setTok(t); }} />}
        </div>
      )}
    </>
  );
}

/** Which arms a player carries: their place at the table. */
const seatOf = (view: RoomView, pid: string) => Math.max(0, view.players.findIndex((p) => p.id === pid));

/** The tower, with the rivals' shields planted in front of it. The 3D world fills the slots. */
function Arena({ children, className = '' }: { children?: React.ReactNode; className?: string }) {
  return <div className={`arena ${className}`}><i className="tower" data-slot="tower" />{children}</div>;
}

/** Bots are called "Bot Beatrix" in the log; under a shield the first name is enough. */
const short = (n: string) => n.replace(/^Bot /, '');

function JoinPanel({ id, view, onJoined }: { id: string; view: RoomView; onJoined: (t: string) => void }) {
  const [nm, setNm] = useState(getName());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const started = !!view.game && view.game.phase !== 'lobby';
  async function join(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await api.join(id, nm);
      setName(r.name);
      onJoined(r.token);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't join.");
    } finally { setBusy(false); }
  }
  const world = useWorld();
  useEffect(() => {
    if (!world) return;
    const g = view.game;
    world.setCards([]);
    world.setSeats(view.players.map((p, i): SeatSpec => {
      const x = started ? g?.players.find((q) => q.id === p.id) : undefined;
      return { id: p.id, arms: i, tokens: x?.tokens ?? 0, out: x ? !x.alive : false, guarded: !!x?.protected, thinking: !!x && g?.turn === p.id };
    }), g?.tokensToWin || 7);
  }, [world, view, started]);
  return (
    <main className="before joining">
      <Arena>
        <div className="seats">
          {view.players.map((p) => (
            <div key={p.id} className="seat"><i className="stand" data-slot={`seat:${p.id}`} /><span className="nm">{short(p.name)}</span>
              {started && <Played ranks={view.game!.players.find((q) => q.id === p.id)?.discards ?? []} />}
            </div>
          ))}
        </div>
      </Arena>
      <div className="panel">
        {started ? (
          <>
            <h1>Game in progress</h1>
            <p>You're watching round {view.game!.round} and can join once the game ends.</p>
          </>
        ) : (
          <>
            <h1>Take a seat</h1>
            <form className="sit" onSubmit={join}>
              <input autoFocus value={nm} onChange={(e) => setNm(e.target.value)} placeholder="Your name" maxLength={24} aria-label="Your name" autoComplete="nickname" />
              <button className="btn btn-cta" disabled={busy || !nm.trim()}>Sit down</button>
            </form>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </main>
  );
}

function Lobby({ id, view, token, act }: { id: string; view: RoomView; token: string; act: Act }) {
  const link = `${window.location.origin}/r/${id}`;
  const [copied, setCopied] = useState(false);
  const host = view.you!.host;
  const n = view.players.length;
  const copy = async () => { setCopied(await copyText(link)); setTimeout(() => setCopied(false), 1500); };
  const option = (key: 'tokensToWin' | 'botSeconds' | 'turnSeconds', label: string, choices: [number, string][]) => (
    <label>
      <span>{label}</span>
      <select value={view.options[key]} onChange={(e) => act(() => api.options(id, token, { [key]: Number(e.target.value) }))}>
        {choices.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
  const world = useWorld();
  useEffect(() => {
    if (!world) return;
    world.setCards([]);
    world.setSeats(view.players.map((p, i): SeatSpec => ({ id: p.id, arms: i, tokens: 0 })), view.options.tokensToWin || classicTokens(n));
  }, [world, view, n]);
  return (
    <main className="before">
      <Arena>
        <div className="seats">
          {Array.from({ length: 4 }, (_, i) => {
            const p = view.players[i];
            if (!p) {
              return (
                <div key={`e${i}`} className="seat empty">
                  <span className="stand" />
                  {host && i === n ? <button className="link" onClick={() => act(() => api.addBot(id, token))}>Add a bot</button> : <span className="st">Empty</span>}
                </div>
              );
            }
            const mine = p.id === view.you!.id;
            return (
              <div key={p.id} className="seat">
                <i className="stand" data-slot={`seat:${p.id}`} />
                <span className="nm">{short(p.name)}</span>
                {host && !mine ? <button className="link" onClick={() => act(() => api.kick(id, token, p.id))} aria-label={`Remove ${p.name}`}>Remove</button>
                  : <span className="st">{mine ? 'You' : p.host ? 'Host' : ''}</span>}
              </div>
            );
          })}
        </div>
      </Arena>
      <div className="panel">
      <section className="invite">
        <div>
          <h2>Invite someone</h2>
          <p className="address">{link}</p>
          <button className="btn" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
        <img className="qr" src={`/api/rooms/${id}/qr.svg`} alt="QR code of the invite link" width={120} height={120} />
      </section>

      {host && (
        <section className="options">
          {option('tokensToWin', 'Rounds to win', [[0, `Classic (${classicTokens(n)})`], ...[1, 2, 3, 4, 5, 7, 10].map((x): [number, string] => [x, String(x)])])}
          {option('botSeconds', 'Bot speed', [[1, 'Quick'], [3, 'Normal'], [6, 'Slow']])}
          {option('turnSeconds', 'Turn timer', [[0, 'None'], [30, '30 seconds'], [60, '1 minute'], [120, '2 minutes']])}
        </section>
      )}
      <div className="lobby-go">
        {host
          ? <button className="btn btn-cta btn-lg" disabled={n < 2} onClick={() => act(() => api.start(id, token))}>{n < 2 ? 'Waiting for one more player' : `Start with ${n} players`}</button>
          : <p>Waiting for {view.players.find((p) => p.host)?.name ?? 'the host'} to start the game.</p>}
      </div>
      </div>
    </main>
  );
}

function classicTokens(players: number): number {
  return players <= 2 ? 7 : players === 3 ? 5 : 4;
}

/** The cards a player has played this round, oldest first. */
function Played({ ranks }: { ranks: Rank[] }) {
  return <div className="played">{ranks.map((r, i) => <Slip key={i} rank={r} className={i === ranks.length - 1 ? 'last' : ''} />)}</div>;
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** Wide enough for the side column to stay open. Matches the breakpoint in styles.css. */
const WIDE = '(min-width: 1060px)';

function Table({ id, view, token, act, events: allEvents, brand, connected, onLeave }: {
  id: string; view: RoomView; token: string; act: Act; events: ViewEvent[];
  brand: React.ReactNode; connected: boolean; onLeave: () => void;
}) {
  const world = useWorld();
  const g = view.game!;
  // Events run slightly ahead of the state they lead to. Show both at the same moment.
  const events = useMemo(() => allEvents.filter((e) => e.seq <= view.seq), [allEvents, view.seq]);
  const meId = view.you!.id;
  const me = g.players.find((p) => p.id === meId)!;
  const myTurn = g.turn === meId && g.phase === 'playing';
  const legal = g.legal ?? [];
  const [card, setCard] = useState<Rank | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  /** The card on its way to the table: ours to show before the server confirms it. */
  const [sent, setSent] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [refused, setRefused] = useState('');
  const now = useNow(!!view.turnDeadline || !!view.nextRoundAt);
  const names = (pid: unknown) => (pid === meId ? 'you' : g.players.find((p) => p.id === pid)?.name ?? String(pid));

  useEffect(() => { setCard(null); setPickedKey(null); setTarget(null); setRefused(''); setSent(null); }, [g.turn, g.round]);

  const movesFor = (r: Rank) => legal.filter((m) => m.card === r);
  const needsTarget = card !== null && movesFor(card).some((m) => m.target !== undefined);
  const needsGuess = card === 1 && needsTarget;
  const targetsFor = (r: Rank) => Array.from(new Set(movesFor(r).map((m) => m.target).filter(Boolean))) as string[];
  const targetIds = card !== null ? targetsFor(card) : [];
  const noEffect = card !== null && cardByRank(card).targets !== 'none' && !needsTarget;

  // Cards not accounted for from my point of view: deck, other hands and the set-aside card.
  const unseen = useMemo(() => {
    const counts = new Map<Rank, number>(CARDS.map((c) => [c.rank, c.count]));
    const seen: Rank[] = [...g.faceUp, ...(me.hand ?? [])];
    for (const p of g.players) seen.push(...p.discards);
    for (const r of seen) counts.set(r, (counts.get(r) ?? 0) - 1);
    return counts;
  }, [g, me.hand]);

  // What I privately know about other hands this round.
  const intel = useMemo(() => {
    const out = new Map<string, Rank>();
    for (const e of events) {
      const p = String(e['player']); const t = String(e['target']);
      if (e.type === 'round_started') out.clear();
      if (e.type === 'priest_look' && p === meId && typeof e['card'] === 'number') out.set(t, e['card'] as Rank);
      if (e.type === 'baron_compare' && typeof e['card'] === 'number') out.set(p === meId ? t : p, e['card'] as Rank);
      if (e.type === 'king_swap' && typeof e['received'] === 'number') out.delete(p === meId ? t : p);
      if (e.type === 'played' && p !== meId && out.get(p) === e['card']) out.delete(p);
      if (e.type === 'prince_discard') out.delete(t);
      if (e.type === 'eliminated') out.delete(p);
    }
    return out;
  }, [events, meId]);

  // Give every card in hand an identity, so two Guards stay two different cards.
  const heldRef = useRef<{ round: number; n: number; cards: Held[] }>({ round: 0, n: 0, cards: [] });
  const hand = useMemo(() => {
    const h = heldRef.current;
    const spare = h.round === g.round ? h.cards.filter((c) => c.key !== sent || (me.hand?.length ?? 0) === h.cards.length) : [];
    const cards = (me.hand ?? []).map((rank): Held => {
      const k = spare.findIndex((c) => c.rank === rank);
      return k >= 0 ? spare.splice(k, 1)[0]! : { key: `m${++h.n}`, rank };
    });
    heldRef.current = { round: g.round, n: h.n, cards };
    return cards;
  }, [me.hand, g.round]);
  const picked = card === null ? null : pickedKey ?? hand.find((h) => h.rank === card)?.key ?? null;

  const submit = (m: LegalMove, key: string | null) => {
    setSent(key);
    reset();
    act(() => api.play(id, token, m).catch((e: unknown) => { setSent(null); throw e; }));
  };
  const reset = () => { setCard(null); setPickedKey(null); setTarget(null); };

  const pickCard = (h: Held, toggle = true) => {
    if (!myTurn) return false;
    if (movesFor(h.rank).length === 0) {
      const other = me.hand?.find((r) => r !== 7);
      setRefused(`You can't keep the Countess with the ${other ? cardByRank(other).name : 'King'}, so play her.`);
      return false;
    }
    if (toggle && picked === h.key) { reset(); return false; }
    setRefused(''); setCard(h.rank); setPickedKey(h.key); setTarget(null);
    const ts = targetsFor(h.rank);
    if (h.rank === 1 && ts.length === 1) setTarget(ts[0]!);
    return true;
  };
  /** Choosing a rival settles the move, except for the Guard, who still has to name a card. */
  const pickTarget = (pid: string, h: Held | null = hand.find((x) => x.key === picked) ?? null) => {
    if (!h || !targetsFor(h.rank).includes(pid)) return;
    if (h.rank === 1) setTarget(pid); else submit({ card: h.rank, target: pid }, h.key);
  };
  const pickGuess = (r: Rank) => { if (target) submit({ card: 1, target, guess: r }, picked); };

  /** Let go of a carried card: on a rival, or anywhere on the table if it needs none. */
  const drop = (h: Held, on: string | null, onTable: boolean) => {
    if (!myTurn) return;
    const ts = targetsFor(h.rank);
    if (on && ts.includes(on)) { if (pickCard(h, false)) pickTarget(on, h); return; }
    // The Princess ends your round, so letting go of her only selects her.
    if (onTable && ts.length === 0 && movesFor(h.rank).length > 0 && h.rank !== 8) { submit({ card: h.rank }, h.key); return; }
    pickCard(h, false);
  };

  // Keyboard: digits pick a card, then a target, then a guess; Enter plays, Escape cancels.
  useEffect(() => {
    if (!myTurn) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (e.key === 'Escape') { reset(); return; }
      if (e.key === 'Enter' && el?.tagName !== 'BUTTON') { if (card !== null && !needsTarget) submit({ card }, picked); return; }
      if (!/^[1-9]$/.test(e.key)) return;
      const n = Number(e.key);
      if (card === null) { const h = hand.find((x) => x.rank === n); if (h) pickCard(h); }
      else if (needsTarget && !target) { const t = targetIds[n - 1]; if (t) pickTarget(t); }
      else if (needsGuess && movesFor(card).some((m) => m.guess === n)) pickGuess(n as Rank);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const opponents = g.players.filter((p) => p.id !== meId);
  const secondsLeft = view.turnDeadline ? Math.max(0, Math.ceil((view.turnDeadline - now) / 1000)) : null;
  const nextIn = view.nextRoundAt ? Math.max(0, Math.ceil((view.nextRoundAt - now) / 1000)) : null;
  const action = useMemo(() => lastAction(events, meId), [events, meId]);
  const lastRound = [...events].reverse().find((e) => e.type === 'round_ended');
  const roundStart = [...events].reverse().find((e) => e.type === 'round_started');
  const winners = g.phase === 'round_over' && lastRound ? lastRound['winners'] as string[] : [];
  const cap = (n: string) => n.charAt(0).toUpperCase() + n.slice(1);
  const countess = !!me.hand?.includes(7) && (me.hand.includes(5) || me.hand.includes(6));
  // When nothing can hit (only Guards remain), every guess stays available.
  const anyLeft = CARDS.some((d) => d.rank !== 1 && (unseen.get(d.rank) ?? 0) > 0);

  // Chat that arrived while the history was closed.
  const [tab, setTab] = useState<SideTab>('history');
  const [open, setOpen] = useState(false);
  const [readTo, setReadTo] = useState(() => events.at(-1)?.seq ?? 0);
  const reading = tab === 'history' && (open || window.matchMedia(WIDE).matches);
  const newest = events.at(-1)?.seq ?? 0;
  useEffect(() => { if (reading) setReadTo(newest); }, [reading, newest]);
  const unread = reading ? 0 : events.filter((e) => e.type === 'chat' && e.seq > readTo && e['player'] !== meId).length;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const composing = myTurn && card !== null;
  const playing = g.phase === 'playing';
  const final = g.phase === 'game_over';

  // Stand everything on the table.
  useEffect(() => {
    if (!world) return;
    const start = events.map((e) => e.type).lastIndexOf('round_started');
    const played = playing ? events.slice(start + 1).filter((e) => e.type === 'played') : [];
    const drawn = Array.from({ length: 16 - g.deckSize }, (_, i) => `d:${g.deckSize + i}`);
    const specs: CardSpec[] = [];
    if (playing) {
      hand.forEach((h, i) => {
        const pose: Pose = h.key === sent ? { on: 'ground', slot: 'pile', level: 14, faceUp: true }
          : h.key === picked && target ? { on: 'aim', id: target }
          : { on: 'slot', slot: `h:${h.key}`, lean: hand.length > 1 ? (i ? -0.035 : 0.035) : 0, tilt: true };
        specs.push({ key: h.key, rank: h.rank, pose, was: drawn, delay: 0.1 * i, dim: myTurn && movesFor(h.rank).length === 0, lit: h.key === picked });
      });
    }
    const last = played.at(-1);
    played.forEach((e, i) => {
      const staged = e === last && playing && !composing;
      const by = String(e['player']);
      specs.push({
        key: `a:${e.seq}`, rank: e['card'] as Rank, was: by === meId ? (sent ? [sent] : []) : [`r:${by}:1`, `r:${by}:0`],
        pose: staged ? { on: 'slot', slot: 's0' } : { on: 'ground', slot: 'pile', level: i, turn: ((e.seq * 37) % 11 - 5) * 0.09, faceUp: true },
      });
      if (staged) action?.cards.slice(1).forEach((c, k) => specs.push({ key: `a:${e.seq}:${k + 1}`, rank: c.rank, pose: { on: 'slot', slot: `s${k + 1}` }, delay: 0.45 }));
    });
    if (playing) {
      for (const p of g.players) if (p.id !== meId) for (let i = 0; i < p.handSize; i++) specs.push({ key: `r:${p.id}:${i}`, rank: null, pose: { on: 'seat', id: p.id, i }, was: drawn });
      if (needsGuess && target) CARDS.filter((c) => c.rank !== 1).forEach((c, i) => specs.push({ key: `g:${c.rank}`, rank: c.rank, pose: { on: 'slot', slot: `g:${c.rank}` }, delay: i * 0.03, dim: anyLeft && (unseen.get(c.rank) ?? 0) <= 0 }));
      for (let i = 0; i < g.deckSize; i++) specs.push({ key: `d:${i}`, rank: null, pose: { on: 'ground', slot: 'deck', level: i, turn: ((i * 7) % 5 - 2) * 0.02, faceUp: false }, was: ['*'], delay: i * 0.02 });
    } else if (!final && lastRound) {
      for (const [pid, r] of Object.entries(lastRound['hands'] as Record<string, Rank>)) {
        specs.push({ key: `z:${pid}`, rank: r, was: pid === meId ? hand.map((h) => h.key) : [`r:${pid}:0`, `r:${pid}:1`], delay: 0.3, pose: pid === meId ? { on: 'slot', slot: 'my-last' } : { on: 'seat', id: pid, i: 0, shown: true } });
      }
    }
    world.setCards(specs);
  }, [world, view, events, card, picked, target, sent]);

  useEffect(() => {
    world?.setSeats(g.players.map((p): SeatSpec => ({
      id: p.id, arms: seatOf(view, p.id), tokens: p.tokens, mine: p.id === meId, out: !p.alive, guarded: p.protected && playing,
      thinking: playing && g.turn === p.id, choosable: playing && (over !== null ? over === p.id : composing && !target) && (over !== null || targetIds.includes(p.id)), chosen: over === p.id || target === p.id,
    })), g.tokensToWin);
  }, [world, view, card, target, over]);

  const prompt = !me.alive ? "You're out this round"
    : !myTurn ? `Waiting for ${names(g.turn)}`
    : refused || (countess && card === null ? 'You have to play the Countess'
    : card === null ? 'Your turn'
    : needsTarget && !target ? 'Throw it at someone or tap them'
    : needsGuess ? `What is ${names(target)} holding?` : '');

  return (
    <div className="game">
      <header className="topbar">
        {brand}
        {!connected && <span className="offline">Reconnecting…</span>}
        <nav>
          {SIDE_TABS.map(([t, label]) => (
            <button key={t} onClick={() => { setTab(t); setOpen(true); }}>{label}{t === 'history' && unread > 0 && <b className="unread">{unread}</b>}</button>
          ))}
        </nav>
      </header>

      <main className={`table ${final ? 'is-final' : playing ? '' : 'is-result'}`}>
        <Arena>
          <span className="score" role="img" aria-label={`Rounds won: ${g.players.map((p) => `${cap(names(p.id))} ${p.tokens}`).join(', ')}. First to ${g.tokensToWin}.`} />
          {!final && (
            <div className="seats">
              {opponents.map((p) => {
                const choosable = composing && targetIds.includes(p.id);
                const isTurn = g.turn === p.id && playing;
                const known = intel.get(p.id);
                const status = !p.alive ? 'Out' : !playing ? ''
                  : isTurn ? `Thinking${secondsLeft !== null ? ` ${secondsLeft} s` : ''}`
                  : p.protected ? 'Protected'
                  : known !== undefined ? `Has the ${cardByRank(known).name}` : '';
                const cls = `seat ${!p.alive ? 'out' : ''} ${choosable ? 'choosable' : ''}`;
                const inner = <><i className="stand" data-slot={`seat:${p.id}`} /><span className="nm">{short(p.name)}</span><span className="st">{status}</span><Played ranks={p.discards} /></>;
                return choosable
                  ? <button key={p.id} type="button" className={cls} data-drop={p.id} aria-label={`Choose ${p.name}`} aria-pressed={target === p.id} onClick={() => pickTarget(p.id)}>{inner}</button>
                  : <div key={p.id} className={cls} data-drop={p.id}>{inner}</div>;
              })}
            </div>
          )}
        </Arena>

        {playing ? (
          <>
            <div className="centre">
              {needsGuess && target ? (
                <div className="guesses">
                  {CARDS.filter((c) => c.rank !== 1).map((c) => {
                    const left = Math.max(0, unseen.get(c.rank) ?? 0);
                    return (
                      <button key={c.rank} onClick={() => pickGuess(c.rank)} disabled={anyLeft && left === 0} aria-label={`Guess ${c.name}, ${left} hidden`}>
                        <i className="place" data-slot={`g:${c.rank}`} /><b>{c.name}</b><small>{left === 0 ? 'none' : `${left} left`}</small>
                      </button>
                    );
                  })}
                </div>
              ) : composing ? (
                <div className="composer">
                  <h2>{cardByRank(card).name}</h2>
                  <p>{noEffect ? 'Nobody can be chosen right now, so this has no effect.' : cardByRank(card).effect}</p>
                  {!needsTarget && <button className="btn btn-cta" onClick={() => submit({ card }, picked)}>Play the {cardByRank(card).name}</button>}
                </div>
              ) : (
                <div className="stage">
                  {action && <div className="cards">{action.cards.map((c, i) => <i key={i} className="place" data-slot={`s${i}`} />)}</div>}
                  <div className="narr" role="status" aria-live="polite" key={action?.seq ?? g.round}>
                    <p className="big">{action ? emphasize(action.played.text) : roundStart ? roundStart.text.replace(/ (Set aside|Your hand).*$/, '') : `Round ${g.round}`}</p>
                    {action?.sub && <p className="sub">{action.sub}</p>}
                    {!action && g.faceUp.length > 0 && <p className="sub">Out of play: {g.faceUp.map((r) => cardByRank(r).name).join(', ')}</p>}
                  </div>
                </div>
              )}
            </div>

            <div className={`me ${myTurn ? 'turn' : ''}`}>
              <p className="prompt">{prompt}{myTurn && secondsLeft !== null && <span className="clock">{secondsLeft} s</span>}</p>
              <div className="deck"><i className="flat" data-slot="deck" /><span><b>{g.deckSize}</b> left</span></div>
              <div className="hand">
                {hand.map((h) => (
                  <HandCard key={h.key} held={h} picked={picked === h.key} away={h.key === sent} disabled={!myTurn || sent !== null}
                    onTap={() => pickCard(h)} onOver={setOver} onDrop={(on, table) => drop(h, on, table)} />
                ))}
              </div>
              <div className="mine">
                <i className="flat" data-slot="pile" />
                {composing && targetIds.includes(meId)
                  ? <button className="btn btn-sm" data-drop={meId} onClick={() => pickTarget(meId)}>Yourself</button>
                  : <span><Shield seat={seatOf(view, meId)} size={18} /> You{me.alive && me.protected ? ', protected' : ''}</span>}
                <Played ranks={me.discards} />
              </div>
            </div>
          </>
        ) : !final && lastRound ? (
          <div className="result">
            {action && <p className="after">{action.played.text} {action.sub}</p>}
            <h1>{cap(winners.map(names).join(' and '))} {winners.includes(meId) || winners.length > 1 ? 'win' : 'wins'} the round</h1>
            <p>{lastRound['reason'] === 'deck_empty' ? 'The deck ran out, so the highest card wins.' : 'Everyone else is out.'}</p>
            {(lastRound['hands'] as Record<string, Rank>)[meId] !== undefined && <i className="place" data-slot="my-last" />}
            <button className="btn btn-cta btn-lg" onClick={() => act(() => api.next(id, token))}>Next round{nextIn !== null ? ` in ${nextIn}` : ''}</button>
          </div>
        ) : (
          <div className="result">
            <h1>{cap(names(g.winner))} reached the Princess</h1>
            <p>{[...g.players].sort((a, b) => b.tokens - a.tokens).map((p) => `${cap(names(p.id))} ${p.tokens}`).join(', ')}</p>
            {view.you!.host
              ? <button className="btn btn-cta btn-lg" onClick={() => act(() => api.start(id, token))}>Play again</button>
              : <p>Waiting for the host to start another game.</p>}
          </div>
        )}
      </main>

      <Side view={view} token={token} events={events} unseen={unseen} tab={tab} open={open} unread={unread}
        onTab={setTab} onClose={() => setOpen(false)} onLeave={onLeave} />
    </div>
  );
}

type Held = { key: string; rank: Rank };

/** The place of a card in your hand. Tap it, or pick it up and throw it. */
function HandCard({ held, picked, away, disabled, onTap, onOver, onDrop }: {
  held: Held; picked: boolean; away: boolean; disabled: boolean;
  onTap: () => void; onOver: (pid: string | null) => void; onDrop: (on: string | null, onTable: boolean) => void;
}) {
  const world = useWorld();
  const start = useRef<{ x: number; y: number; top: number; moved: boolean } | null>(null);
  const c = cardByRank(held.rank);

  const under = (x: number, y: number) => {
    let best: string | null = null, d = Infinity;
    for (const el of document.querySelectorAll<HTMLElement>('[data-drop]')) {
      const r = el.getBoundingClientRect();
      const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
      const e = Math.hypot(dx, dy);
      if (e < 36 && e < d) { d = e; best = el.dataset['drop']!; }
    }
    return best;
  };
  const end = (e: React.PointerEvent, cancelled: boolean) => {
    const s = start.current;
    start.current = null;
    if (!s?.moved) return;
    // The click that follows a drag is not a tap.
    window.addEventListener('click', (ev) => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true, signal: AbortSignal.timeout(60) });
    onOver(null);
    if (!cancelled) onDrop(under(e.clientX, e.clientY), e.clientY < s.top - 30);
    world?.carry(null);
  };
  return (
    <button
      type="button" data-slot={`h:${held.key}`} data-rank={held.rank} className={`${picked ? 'picked' : ''} ${away ? 'away' : ''}`}
      disabled={disabled} aria-pressed={picked} aria-label={`${c.name}, rank ${c.rank}. ${c.effect}`}
      onClick={onTap}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = { x: e.clientX, y: e.clientY, top: e.currentTarget.getBoundingClientRect().top, moved: false }; }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 8) return;
        s.moved = true;
        world?.carry(held.key, e.clientX, e.clientY);
        onOver(under(e.clientX, e.clientY));
      }}
      onPointerUp={(e) => end(e, false)} onPointerCancel={(e) => end(e, true)}
    />
  );
}
