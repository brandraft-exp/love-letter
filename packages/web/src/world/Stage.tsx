import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { World } from './world';

const Ctx = createContext<World | null>(null);
export const useWorld = () => useContext(Ctx);

/** One canvas for the whole visit, so things travel between screens instead of being replaced. */
export function Stage({ children }: { children: React.ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [world, setWorld] = useState<World | null>(null);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    import('./world').then(({ World }) => World.create(canvas.current!)).then(setWorld)
      .catch((e: unknown) => { console.warn('3D view unavailable', e); setFailed(true); });
  }, []);
  return (
    <Ctx.Provider value={world}>
      <canvas ref={canvas} className={`world ${world ? 'ready' : ''}`} aria-hidden="true" />
      {failed && <p className="toast" role="alert">This game needs WebGL turned on.</p>}
      {children}
    </Ctx.Provider>
  );
}
