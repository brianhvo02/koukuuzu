// The SimBrief header control. Nothing is requested until it is pressed. With no saved user it asks for the
// username or Pilot ID first (inline, like the X-Plane host field); once a fetch succeeds the user is remembered
// here and a press fetches straight away. Forget drops the saved user. `begin` starts each fetch and says later
// whether it is still wanted: a plan loaded or cleared meanwhile makes the answer stale, and it is dropped.

import {useState, type FormEvent} from 'react';
import type {Briefing} from '../flightplan/briefing.ts';
import {fetchSimbrief} from '../flightplan/simbrief.ts';
import {forgetSimbriefId, loadSimbriefId, saveSimbriefId} from './simbrief-id.ts';

interface Props {
  begin: () => () => boolean;
  onLoad: (b: Briefing) => void;
  onError: (message: string) => void;
}

export function SimbriefButton({begin, onLoad, onError}: Props) {
  const [savedId, setSavedId] = useState(loadSimbriefId);
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (id: string) => {
    const current = begin();
    setBusy(true);
    const result = await fetchSimbrief(id);
    setBusy(false);
    if ('error' in result) {
      if (current()) onError(result.error);
      return;
    }
    // The user worked, so it is remembered even when the plan itself came too late to be wanted.
    saveSimbriefId(id);
    setSavedId(id);
    setAsking(false);
    if (current()) onLoad(result);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = draft.trim();
    if (id) void run(id);
  };

  return (
    <div className="simbrief">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (savedId) void run(savedId);
          else setAsking((o) => !o);
        }}
      >
        {busy ? 'SimBrief…' : 'SimBrief'}
      </button>
      {savedId && (
        <button
          type="button"
          className="simbrief-forget"
          disabled={busy}
          title="Forget the SimBrief user saved in this browser"
          onClick={() => {
            forgetSimbriefId();
            setSavedId('');
          }}
        >
          Forget
        </button>
      )}
      {asking && !savedId && (
        <form className="simbrief-form" onSubmit={submit}>
          <input type="text" spellCheck={false} autoFocus aria-label="SimBrief username or Pilot ID" placeholder="Username or Pilot ID" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button type="submit" disabled={busy || !draft.trim()}>
            Load
          </button>
          <button type="button" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
