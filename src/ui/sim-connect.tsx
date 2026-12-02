// The Connect-to-X-Plane control: the four connection states (off / connecting / connected /
// unavailable) with a short error line when the sim can't be reached, plus a host-override field
// (remembered in this browser by the hook). Opt-in: nothing connects until the button is pressed.

import {useState} from 'react';
import type {SimState} from '../sim/xplane.ts';

export function SimConnect({state, host, onHostChange, onConnect, onRetry, onDisconnect, hostless = false}: {state: SimState; host: string; onHostChange: (host: string) => void; onConnect: () => void; onRetry: () => void; onDisconnect: () => void; /** No Host control: the sim is reached through the Kuukou server that serves the page. */ hostless?: boolean}) {
  const [showHost, setShowHost] = useState(false);
  return (
    <div className="sim-connect">
      {state === 'off' && (
        <button type="button" onClick={onConnect}>
          Connect to X-Plane
        </button>
      )}
      {state === 'connecting' && (
        <>
          <span className="sim-status">Connecting…</span>
          <button type="button" onClick={onDisconnect}>
            Cancel
          </button>
        </>
      )}
      {state === 'connected' && (
        <>
          <span className="sim-status sim-ok">Connected</span>
          <button type="button" onClick={onDisconnect}>
            Disconnect
          </button>
        </>
      )}
      {state === 'unavailable' && (
        <>
          <span className="sim-status sim-error">Can't reach X-Plane</span>
          <button type="button" onClick={onRetry}>
            Retry
          </button>
          <button type="button" onClick={onDisconnect}>
            Stop
          </button>
        </>
      )}
      {!hostless && (state === 'off' || state === 'unavailable') && (
        <button type="button" className="sim-host-toggle" aria-expanded={showHost} onClick={() => setShowHost((o) => !o)} title="X-Plane is running on another computer">
          Host
        </button>
      )}
      {!hostless && (state === 'off' || state === 'unavailable') && showHost && <input className="sim-host" type="text" spellCheck={false} placeholder="Its address, or address:port" aria-label="X-Plane host override" value={host} onChange={(e) => onHostChange(e.target.value)} />}
    </div>
  );
}
