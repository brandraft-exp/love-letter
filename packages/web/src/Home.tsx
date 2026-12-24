import { useEffect, useRef, useState } from 'react';
import { CARDS, cardByRank, type Rank } from '@love-letter/engine';
import { api, ApiError, getName, setToken } from './api';
import { ThemeToggle } from './theme';
import { useWorld } from './world/Stage';

const near = (n: number) => Math.min(8, Math.max(1, Math.round(n))) as Rank;

export function Home({ navigate }: { navigate: (to: string) => void }) {
  const world = useWorld();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [rank, setRank] = useState<Rank>(8);
  const [help, setHelp] = useState(false);
  const drag = useRef<{ x: number; y: number; from: number; at: number } | null>(null);
  const card = cardByRank(rank);

  useEffect(() => {
    if (!world) return;
    world.setSeats([], 7);
    world.setCards(CARDS.map((c) => ({ key: `c:${c.rank}`, rank: c.rank, pose: { on: 'stair', rank: c.rank }, was: ['*'], delay: c.rank * 0.05 })));
  }, [world]);
  useEffect(() => { if (!drag.current) world?.climb(rank); }, [world, rank]);

  const down = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, from: rank, at: rank };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.at = d.from - (e.clientX - d.x) / 90 + (e.clientY - d.y) / 70;
    world?.climb(d.at);
    setRank(near(d.at));
  };
  const up = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    world?.climb(near(d.at));
  };

  const run = (fn: () => Promise<string>) => async () => {
    setBusy(true); setError('');
    try { navigate(`/r/${await fn()}`); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Couldn't reach the server."); setBusy(false); }
  };
  const invite = run(async () => (await api.createRoom()).id);
  /** One tap to a game: a room, a seat and two bots. */
  const solo = run(async () => {
    const { id } = await api.createRoom();
    const { token } = await api.join(id, getName() || 'Guest');
    setToken(id, token);
    await api.addBot(id, token);
    await api.addBot(id, token);
    await api.start(id, token);
    return id;
  });

  function join(e: React.FormEvent) {
    e.preventDefault();
    const id = code.trim().toLowerCase().replace(/^.*\/r\//, '').replace(/[/?#].*$/, '');
    if (id) navigate(`/r/${id}`);
  }

  return (
    <main className="home">
      <h1>Reach the Princess</h1>

      <div className="climb" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}><i data-slot="tower" /></div>

      <section className="rank-note">
        <div className="ranks" role="group" aria-label="The eight cards, lowest to highest">
          {CARDS.map((c) => <button key={c.rank} aria-pressed={c.rank === rank} aria-label={c.name} onClick={() => setRank(c.rank)}>{c.rank}</button>)}
        </div>
        <div aria-live="polite">
          <h2>{card.name}{card.count > 1 && <small> {card.count} in the deck</small>}</h2>
          <p>{card.effect}</p>
        </div>
      </section>

      <section className="doors">
        <p className="lede">A card game for 2 to 4 players.</p>
        <div className="actions">
          <button className="btn btn-cta" onClick={solo} disabled={busy}>Play against bots</button>
          <button className="btn" onClick={invite} disabled={busy}>Invite friends</button>
        </div>
        <form className="join" onSubmit={join}>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Room code or link" aria-label="Room code or link" autoCapitalize="off" autoCorrect="off" />
          {code.trim() ? <button className="link" type="submit">Join room</button> : <button className="link" type="button" onClick={() => setHelp(true)}>How to play</button>}
        </form>
        {error && <p className="error" role="alert">{error}</p>}
      </section>

      {help && <Help onClose={() => setHelp(false)} />}
    </main>
  );
}

function Help({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="help" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <div>
        <p className="how">On your turn, draw a second card and play one of the two. You win the round if you're the last player left or hold the highest card when the deck runs out.</p>
        <p>Each round you win lifts your letter up the tower, and it takes 7 to reach the top with 2 players, 5 with 3 or 4 with 4.</p>
        <h3>From a terminal</h3>
        <p>Fetch a room link with curl for the rules and API.</p>
        <pre>{`curl -s -X POST ${window.location.origin}/api/rooms\ncurl -s ${window.location.origin}/r/<room>`}</pre>
        <p className="fine">Pictures from the Codex Manesse, Zürich, about 1300 to 1340.</p>
        <div className="act"><button className="btn" onClick={() => ref.current?.close()}>Got it</button><ThemeToggle /></div>
      </div>
    </dialog>
  );
}
