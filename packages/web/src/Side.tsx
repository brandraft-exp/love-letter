import { useEffect, useMemo, useRef, useState } from 'react';
import { CARDS, cardByRank, type Rank } from '@love-letter/engine';
import { api, type RoomView, type ViewEvent } from './api';
import { Card } from './Card';
import { copyText } from './copy';
import { emphasize, ledgerItems, type LedgerItem } from './history';
import { ThemeToggle } from './theme';

export type SideTab = 'history' | 'cards' | 'room';
export const SIDE_TABS: readonly [SideTab, string][] = [['cards', 'Cards'], ['history', 'History'], ['room', 'Room']];

/** Everything you look up rather than play: a column on wide screens, a sheet on a phone. */
export function Side({ view, token, events, unseen, tab, open, unread, onTab, onClose, onLeave }: {
  view: RoomView; token: string; events: ViewEvent[]; unseen: Map<Rank, number>;
  tab: SideTab; open: boolean; unread: number; onTab: (t: SideTab) => void; onClose: () => void; onLeave: () => void;
}) {
  return (
    <>
      {open && <div className="side-veil" onClick={onClose} />}
      <aside className={`side ${open ? 'open' : ''}`} aria-label="Cards, history and room">
        <div className="side-tabs">
          {SIDE_TABS.map(([t, label]) => (
            <button key={t} aria-pressed={tab === t} onClick={() => onTab(t)}>
              {label}{t === 'history' && unread > 0 && <b className="unread" aria-label={`${unread} new messages`}>{unread}</b>}
            </button>
          ))}
          <button className="side-close" onClick={onClose}>Close</button>
        </div>
        {tab === 'cards' && <Reference unseen={unseen} />}
        {tab === 'history' && <Ledger view={view} token={token} events={events} />}
        {tab === 'room' && <RoomTab view={view} onLeave={onLeave} />}
      </aside>
    </>
  );
}

function Reference({ unseen }: { unseen: Map<Rank, number> }) {
  return (
    <div className="side-body">
      <ul className="reference">
        {[...CARDS].reverse().map((c) => {
          const left = Math.max(0, unseen.get(c.rank) ?? 0);
          return (
            <li key={c.rank} className={left === 0 ? 'gone' : ''}>
              <Card rank={c.rank} size="sm" />
              <div>
                <h3>{c.name}</h3>
                <p>{c.effect}</p>
                <p className="left">{left === 0 ? 'None left' : `${left} of ${c.count} left`}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RoomTab({ view, onLeave }: { view: RoomView; onLeave: () => void }) {
  const [sure, setSure] = useState(false);
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/r/${view.id}`;
  return (
    <div className="side-body room-tab">
      <h3>Room {view.id}</h3>
      <p>Anyone with the link can watch.</p>
      <button className="btn btn-sec" onClick={async () => { setCopied(await copyText(link)); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy link'}</button>
      <ThemeToggle className="btn btn-sec" />
      {sure ? (
        <>
          <p>A bot will take your seat and you can't rejoin.</p>
          <button className="btn btn-cta" onClick={onLeave}>Leave the game</button>
          <button className="link" onClick={() => setSure(false)}>Stay</button>
        </>
      ) : <button className="btn btn-sec" onClick={() => setSure(true)}>Leave…</button>}
    </div>
  );
}

function Ledger({ view, token, events }: { view: RoomView; token: string; events: ViewEvent[] }) {
  const you = view.you!.id;
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => ledgerItems(events, you), [events, you]);

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [shown.length]);

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText(''); setFailed(false);
    api.say(view.id, token, t).catch(() => { setText(t); setFailed(true); });
  };

  const groups: { label: string; items: LedgerItem[] }[] = [];
  for (const it of shown) {
    if (groups.length === 0) groups.push({ label: 'Before the game', items: [] });
    if (it.kind === 'event' && it.e.type === 'round_started') groups.push({ label: `Round ${it.e['round']}`, items: [] });
    groups[groups.length - 1]!.items.push(it);
  }

  return (
    <>
      <div className="side-body ledger" ref={listRef}>
        {groups.map((g, i) => (
          <section key={i}>
            <h3>{g.label}</h3>
            {g.items.map((it) => it.kind === 'action' ? (
              <div key={it.seq} className="entry action">
                <span className="cards">{it.cards.slice(0, 2).map((c, j) => <Card key={j} rank={c.rank} size="sm" />)}</span>
                <span>
                  <b>{emphasize(it.played.text)}</b>
                  {it.sub && <span className="sub">{it.sub}</span>}
                </span>
              </div>
            ) : <Line key={it.seq} e={it.e} />)}
          </section>
        ))}
      </div>
      <form className="chat" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={failed ? "Couldn't send" : 'Say something'} maxLength={500} aria-label="Message to the table" />
        <button className="link" type="submit" disabled={!text.trim()}>Send</button>
      </form>
    </>
  );
}

function Line({ e }: { e: ViewEvent }) {
  if (e.type === 'chat') {
    const i = e.text.indexOf(': ');
    return <p className="entry said"><b>{e.text.slice(0, i)}</b> {e.text.slice(i + 2)}</p>;
  }
  if (e.type === 'drew') return <p className="entry">You drew the {cardByRank(e['card'] as Rank).name}.</p>;
  return <p className={`entry t-${e.type}`}>{e.text}</p>;
}
