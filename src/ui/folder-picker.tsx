import {useEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {canRememberFolder, filesFromFileList, pickFolderWithHandle, type DirHandle, type FolderKind} from '../folder/pick.ts';
import type {PickedFile} from '../folder/resolve.ts';
import {FOLDER_NAMES} from './folders.ts';
import {bringNoticeShown, bringUrl, dismissBringNotice} from '../storage-move.ts';


/** What each folder is, said under its button, and the licence line that goes with it (verbatim). */
const ABOUT: Record<FolderKind, {gives: string; licence: string}> = {
  jeppesen: {
    gives: 'Terminal charts, airport information and chart NOTAMs.',
    licence: 'Reads Jeppesen terminal charts from your own copy on this computer, which needs your own valid Jeppesen licence. Nothing is uploaded.',
  },
  xplane: {
    gives: 'The navigation data for the map, and the simulator, flight plans and weather.',
    licence: 'Reads the navigation data from your own X-Plane folder, which needs your own valid licence for that data. Nothing is uploaded.',
  },
};

/** Said where the browser uploads the picked folder's file list (Safari, Firefox): the whole X-Plane folder is huge. */
const XPLANE_UPLOAD_HINT = "Pick X-Plane's Custom Data folder here, not the whole X-Plane folder.";

const INPUT_IDS: Record<FolderKind, string> = {jeppesen: 'folder-input', xplane: 'xplane-folder-input'};

/**
 * Asking for a folder of either kind: the browser's folder dialog where it has one (and remembers the
 * folder), else a hidden <input webkitdirectory>. `inputs` must be rendered for the second path.
 */
function useFolderChooser(onFiles: (kind: FolderKind, files: PickedFile[], handle?: DirHandle) => void, onError: (message: string) => void): {choose: (kind: FolderKind) => void; inputs: ReactNode} {
  const refs = {jeppesen: useRef<HTMLInputElement>(null), xplane: useRef<HTMLInputElement>(null)};
  const choose = async (kind: FolderKind) => {
    if (!canRememberFolder()) {
      refs[kind].current?.click();
      return;
    }
    try {
      const {files, handle} = await pickFolderWithHandle(undefined, kind);
      onFiles(kind, files, handle);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      onError(`Couldn't open the folder: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const inputs = (['jeppesen', 'xplane'] as const).map((kind) => (
    <input
      key={kind}
      ref={refs[kind]}
      data-testid={INPUT_IDS[kind]}
      type="file"
      // @ts-expect-error webkitdirectory is not in React's input attribute types
      webkitdirectory=""
      multiple
      hidden
      onChange={(e) => {
        if (e.currentTarget.files?.length) onFiles(kind, filesFromFileList(e.currentTarget.files));
        e.currentTarget.value = '';
      }}
    />
  ));
  return {choose: (kind) => void choose(kind), inputs};
}

interface PickerProps {
  onFiles: (kind: FolderKind, files: PickedFile[], handle?: DirHandle) => void;
  /** The folder dialog failed for a reason other than being cancelled. */
  onError: (message: string) => void;
  /** Folders from an earlier visit that need a click to regain permission. */
  reopenable: readonly FolderKind[];
  onReopen: (kind: FolderKind) => void;
  error?: string;
  /** The folder being read, if any. */
  busy?: FolderKind;
}

/**
 * On the new address, until the old one has handed its data over: Kōkūzu was at kokuzu.pages.dev, and what a browser
 * remembered there only comes along when it opens that address once, which this link does (it sends the data back).
 */
function BringSettings() {
  const [shown, setShown] = useState(() => {
    try {
      return bringNoticeShown(localStorage, location.origin);
    } catch {
      return false;
    }
  });
  if (!shown) return null;
  const dismiss = () => {
    try {
      dismissBringNotice(localStorage);
    } catch {
      // Not remembered: it shows again next time.
    }
    setShown(false);
  };
  return (
    <aside className="bring-settings" aria-label="Bring your settings over">
      <p>
        Used Kōkūzu at kokuzu.pages.dev before? <a href={bringUrl(location)}>Bring your settings over</a>: your flight plan, pins, notes and drawings come too.
      </p>
      <button type="button" onClick={dismiss}>
        Dismiss
      </button>
    </aside>
  );
}

/** The opening screen: either folder is enough to start; the other can be added from the header. */
export function FolderPicker({onFiles, onError, reopenable, onReopen, error, busy}: PickerProps) {
  const {choose, inputs} = useFolderChooser(onFiles, onError);
  const uploadsList = !canRememberFolder();

  return (
    <section className="folder-picker">
      <h1 className="folder-picker-title">
        <span lang="ja" className="folder-picker-ja">
          航空図
        </span>
        <span className="folder-picker-latin">Kōkūzu</span>
      </h1>
      <div className="folder-picker-body">
        <p className="folder-picker-what">Aeronautical chart viewer</p>
        <BringSettings />
        <p className="folder-picker-either">Open either folder to start, and add the other later from the header.</p>
        {(['jeppesen', 'xplane'] as const).map((kind) => (
          <div key={kind} className="folder-slot" role="group" aria-label={`${FOLDER_NAMES[kind]} folder`}>
            <p className="folder-slot-gives">{ABOUT[kind].gives}</p>
            <div className="folder-picker-actions">
              <button type="button" className="primary" onClick={() => choose(kind)} disabled={busy !== undefined}>
                Choose {FOLDER_NAMES[kind]} folder…
              </button>
              {reopenable.includes(kind) && (
                <button type="button" onClick={() => onReopen(kind)} disabled={busy !== undefined}>
                  Reopen {FOLDER_NAMES[kind]} folder
                </button>
              )}
            </div>
            {kind === 'xplane' && uploadsList && <p className="folder-slot-hint">{XPLANE_UPLOAD_HINT}</p>}
            <p className="folder-slot-licence">{ABOUT[kind].licence}</p>
          </div>
        ))}
        {inputs}
        {busy && <p role="status">Reading the {FOLDER_NAMES[busy]} folder…</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

/** Served by Kakunōko that holds neither folder (or can't open them): the folders are added on the server, not here. */
export function ServerWithoutFolders({error}: {error?: string}) {
  return (
    <section className="folder-picker">
      <h1 className="folder-picker-title">
        <span lang="ja" className="folder-picker-ja">
          航空図
        </span>
        <span className="folder-picker-latin">Kōkūzu</span>
      </h1>
      <div className="folder-picker-body">
        <p className="folder-picker-what">Aeronautical chart viewer</p>
        <p>Your Kakunōko has no Jeppesen or X-Plane folder to show. Add one where Kakunōko asks for its folders, then reload this page.</p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

interface MenuProps {
  open: {jeppesen: boolean; xplane: boolean};
  onFiles: (kind: FolderKind, files: PickedFile[], handle?: DirHandle) => void;
  onError: (message: string) => void;
  onRemove: (kind: FolderKind) => void;
  /** A folder change is running: its items are disabled, so changes cannot overlap. */
  busy?: boolean;
}

/** The header's Change folder menu: pick either folder anew, or remove one that is open. */
export function FolderMenu({open, onFiles, onError, onRemove, busy = false}: MenuProps) {
  const [shown, setShown] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const {choose, inputs} = useFolderChooser(onFiles, onError);

  // A click anywhere else closes it.
  useEffect(() => {
    if (!shown) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setShown(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [shown]);
  // Opening puts the focus on the first item, as menus do.
  useEffect(() => {
    if (shown) root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [shown]);

  const close = () => {
    setShown(false);
    trigger.current?.focus();
  };
  const run = (action: () => void) => {
    setShown(false);
    action();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (step) {
      e.preventDefault();
      items[(at + step + items.length) % items.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      setShown(false);
    }
  };

  const kinds = ['jeppesen', 'xplane'] as const;
  return (
    <div className="folder-menu" ref={root}>
      <button ref={trigger} type="button" className="change-folder" aria-haspopup="menu" aria-expanded={shown} aria-controls="folder-menu" onClick={() => setShown((s) => !s)}>
        <span className="label-long">Change folder</span>
        <span className="label-short">Folder</span>
      </button>
      {shown && (
        <div className="folder-menu-list" id="folder-menu" role="menu" aria-label="Folders" onKeyDown={onKey}>
          {kinds.map((kind) => (
            <button key={kind} type="button" role="menuitem" tabIndex={-1} aria-label={`${FOLDER_NAMES[kind]} folder…`} disabled={busy} onClick={() => run(() => choose(kind))}>
              {FOLDER_NAMES[kind]} folder…
              <span className="folder-menu-state" aria-hidden="true">
                {open[kind] ? 'open' : 'not open'}
              </span>
            </button>
          ))}
          {kinds.some((kind) => open[kind]) && <hr className="folder-menu-rule" />}
          {kinds.map(
            (kind) =>
              open[kind] && (
                <button key={kind} type="button" role="menuitem" tabIndex={-1} className="folder-menu-remove" disabled={busy} onClick={() => run(() => onRemove(kind))}>
                  Remove {FOLDER_NAMES[kind]} folder
                </button>
              ),
          )}
        </div>
      )}
      {inputs}
    </div>
  );
}
