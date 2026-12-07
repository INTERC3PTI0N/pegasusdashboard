'use client';

import { useMemo, useRef, useState, useTransition } from 'react';
import { Upload, Copy, Trash2, Check, Download, Folder, FolderOpen, FolderPlus, Pencil, Search, Sparkles, Inbox, Layers } from 'lucide-react';
import {
  uploadMedia,
  deleteMediaItem,
  importWebsiteMedia,
  moveMediaItems,
  renameFolder,
  sortMediaIntoFolders,
} from '../site/actions';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { MediaThumb } from '@/components/admin/media-thumb';

interface Item {
  id: string;
  path: string;
  filename: string;
  title: string;
  folder: string;
  contentType: string;
  size: number;
  createdAt: string;
  uploadedBy: string | null;
}

/** Sidebar selection: every file, only unsorted ones, or one folder (with its subfolders). */
type View = { kind: 'all' } | { kind: 'unsorted' } | { kind: 'folder'; path: string };

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const inFolder = (f: string, path: string) => f === path || f.startsWith(path + '/');
const leaf = (path: string) => path.split('/').pop() ?? path;

/** Every folder path, including parents that only hold subfolders ("Combs" for "Combs/Cut"). */
function folderPaths(items: Item[], extra: string[]): string[] {
  const all = new Set<string>();
  for (const f of [...items.map((i) => i.folder), ...extra]) {
    const parts = f.split('/').filter(Boolean);
    parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join('/')));
  }
  return [...all].sort((a, b) => a.localeCompare(b));
}

function NavButton({
  active,
  onClick,
  icon,
  label,
  n,
  depth = 0,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  n: number;
  depth?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ paddingLeft: `${0.75 + depth}rem` }}
      className={`flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm transition-colors ${
        active ? 'bg-secondary font-medium text-foreground' : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
      }`}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-xs tabular-nums text-muted-foreground">{n}</span>
    </button>
  );
}

function MoveSelect({
  folders,
  label,
  disabled,
  onMove,
  className = '',
}: {
  folders: string[];
  label: string;
  disabled: boolean;
  onMove: (folder: string | '__new') => void;
  className?: string;
}) {
  return (
    <select
      aria-label={label}
      disabled={disabled}
      value=""
      onChange={(e) => e.target.value !== '' && onMove(e.target.value === '__unsorted' ? '' : e.target.value)}
      className={`h-7 rounded-md border border-input bg-transparent px-2 text-xs ${className}`}
    >
      <option value="">{label}</option>
      {folders.map((f) => (
        <option key={f} value={f}>
          {'   '.repeat(f.split('/').length - 1)}
          {leaf(f)}
        </option>
      ))}
      <option value="__unsorted">Unsorted</option>
      <option value="__new">New folder…</option>
    </select>
  );
}

export function MediaLibrary({ items }: { items: Item[] }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: 'all' });
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Folders made with "New folder" exist only here until a file is moved or uploaded into them.
  const [newFolders, setNewFolders] = useState<string[]>([]);

  const folders = useMemo(() => folderPaths(items, newFolders), [items, newFolders]);
  const count = (path: string) => items.filter((i) => inFolder(i.folder, path)).length;
  const unsorted = items.filter((i) => !i.folder).length;
  const current = view.kind === 'folder' ? view.path : '';

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (view.kind === 'unsorted' && i.folder) return false;
      if (view.kind === 'folder' && !inFolder(i.folder, view.path)) return false;
      return !q || `${i.title} ${i.filename} ${i.folder}`.toLowerCase().includes(q);
    });
  }, [items, view, query]);

  // Group the visible files by folder, so a parent like "Combs" reads as sections.
  const groups = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const i of shown) map.set(i.folder, [...(map.get(i.folder) ?? []), i]);
    return [...map.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  }, [shown]);

  const run = (fn: () => Promise<{ message: string }>) =>
    start(async () => {
      setMessage((await fn()).message);
      setSelected(new Set());
    });

  const upload = (files: FileList) =>
    start(async () => {
      const fd = new FormData();
      for (const f of Array.from(files)) fd.append('files', f);
      fd.append('folder', current);
      setMessage((await uploadMedia(fd)).message);
    });

  const askFolder = (title: string, initial = '') => {
    const name = prompt(title, initial)?.trim();
    return name ? name.split('/').map((s) => s.trim()).filter(Boolean).join('/') : null;
  };

  const newFolder = () => {
    const name = askFolder(
      current
        ? `New folder inside "${current}" (use / for subfolders):`
        : 'New folder name (use / for subfolders, e.g. Combs/Cut & Section):'
    );
    if (!name) return;
    const path = current ? `${current}/${name}` : name;
    setNewFolders((f) => [...f, path]);
    setView({ kind: 'folder', path });
  };

  const moveTo = (ids: string[], value: string) => {
    if (value === '__new') {
      const name = askFolder('Move to a new folder (use / for subfolders):', current);
      if (!name) return;
      value = name;
    }
    run(() => moveMediaItems(ids, value));
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
      {/* Folder tree */}
      <aside className="space-y-4">
        <nav className="space-y-0.5" aria-label="Folders">
          <NavButton
            active={view.kind === 'all'}
            onClick={() => setView({ kind: 'all' })}
            icon={<Layers className="size-4" />}
            label="All files"
            n={items.length}
          />
          {folders.map((f) => {
            const active = view.kind === 'folder' && view.path === f;
            return (
              <NavButton
                key={f}
                active={active}
                onClick={() => setView({ kind: 'folder', path: f })}
                icon={active ? <FolderOpen className="size-4 text-primary" /> : <Folder className="size-4" />}
                label={leaf(f)}
                n={count(f)}
                depth={f.split('/').length - 1}
              />
            );
          })}
          <NavButton
            active={view.kind === 'unsorted'}
            onClick={() => setView({ kind: 'unsorted' })}
            icon={<Inbox className="size-4" />}
            label="Unsorted"
            n={unsorted}
          />
        </nav>
        <div className="flex flex-col gap-2">
          <Button variant="outline" size="sm" onClick={newFolder} disabled={pending}>
            <FolderPlus /> New folder
          </Button>
          {unsorted > 0 && (
            <Button variant="outline" size="sm" onClick={() => run(sortMediaIntoFolders)} disabled={pending}>
              <Sparkles /> Sort unsorted files
            </Button>
          )}
        </div>
      </aside>

      <div className="min-w-0 space-y-4">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto text-lg font-medium">
            {view.kind === 'all' ? 'All files' : view.kind === 'unsorted' ? 'Unsorted' : view.path.split('/').join(' / ')}
          </h2>
          {view.kind === 'folder' && (
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => {
                const to = askFolder('Rename folder (use / to move it inside another):', view.path);
                if (!to || to === view.path) return;
                start(async () => {
                  const res = await renameFolder(view.path, to);
                  setMessage(res.message);
                  if (res.ok) {
                    setNewFolders((f) => f.map((x) => (inFolder(x, view.path) ? to + x.slice(view.path.length) : x)));
                    setView({ kind: 'folder', path: to });
                  }
                });
              }}
            >
              <Pencil /> Rename
            </Button>
          )}
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or comb number"
              className="pl-8"
            />
          </div>
        </div>

        {/* Upload into the open folder */}
        <div
          className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-dashed px-5 py-4"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
          }}
        >
          <Upload className="size-5 text-muted-foreground" />
          <p className="flex-1 text-sm text-muted-foreground">
            Drag files here to upload into <strong className="text-foreground">{current || 'Unsorted'}</strong>, or
          </p>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            accept="image/*,video/mp4,video/webm"
            onChange={(e) => e.target.files?.length && upload(e.target.files)}
          />
          <Button size="sm" disabled={pending} onClick={() => fileRef.current?.click()}>
            <Upload /> {pending ? 'Working…' : 'Choose files'}
          </Button>
        </div>

        {message && (
          <p className="rounded-md bg-secondary/60 px-3 py-2 text-sm" role="status">
            {message}
          </p>
        )}

        {/* Bulk actions */}
        {selected.size > 0 && (
          <div className="sticky top-2 z-10 flex flex-wrap items-center gap-3 rounded-lg border bg-background/95 px-4 py-2 shadow-sm backdrop-blur">
            <span className="text-sm font-medium">{selected.size} selected</span>
            <MoveSelect folders={folders} label="Move selected to…" disabled={pending} onMove={(f) => moveTo([...selected], f)} />
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSelected(new Set(shown.map((i) => i.id)))}>
              Select all {shown.length}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        )}

        {groups.map(([folder, list]) => (
          <section key={folder || '__unsorted'} className="space-y-3">
            {(groups.length > 1 || view.kind === 'all') && (
              <h3 className="flex items-center gap-2 border-b pb-2 text-sm font-medium">
                {folder ? <Folder className="size-4 text-primary" /> : <Inbox className="size-4" />}
                {folder ? folder.split('/').join(' / ') : 'Unsorted'}
                <span className="font-normal text-muted-foreground">{list.length}</span>
              </h3>
            )}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {list.map((m) => {
                const src = `/api/site/media/${m.id}`;
                const isSel = selected.has(m.id);
                return (
                  <Card key={m.id} className={`gap-0 overflow-hidden py-0 ${isSel ? 'ring-2 ring-primary' : ''}`}>
                    <div className="relative">
                      <MediaThumb
                        src={src}
                        alt={m.title}
                        video={m.contentType.startsWith('video/')}
                        comb={m.folder === 'Combs' || m.folder.startsWith('Combs/')}
                        controls
                        className="aspect-[4/3] border-b"
                      />
                      <label className="absolute left-2 top-2 flex size-6 cursor-pointer items-center justify-center rounded bg-background/90 shadow-sm">
                        <input type="checkbox" checked={isSel} onChange={() => toggle(m.id)} aria-label={`Select ${m.title}`} />
                      </label>
                    </div>
                    <div className="space-y-2 p-3">
                      <p className="truncate text-sm font-medium" title={m.title}>
                        {m.title}
                      </p>
                      <p className="truncate text-xs text-muted-foreground" title={m.filename}>
                        {kb(m.size)} · {m.filename.split('/').pop()}
                      </p>
                      <MoveSelect
                        folders={folders}
                        label={m.folder ? `Move from ${leaf(m.folder)}…` : 'Move to folder…'}
                        disabled={pending}
                        onMove={(f) => moveTo([m.id], f)}
                        className="w-full"
                      />
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 flex-1 text-xs"
                          onClick={async () => {
                            await navigator.clipboard.writeText(m.path);
                            setCopied(m.id);
                            setTimeout(() => setCopied(null), 1500);
                          }}
                        >
                          {copied === m.id ? <Check /> : <Copy />} {copied === m.id ? 'Copied' : 'Copy path'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-destructive"
                          aria-label={`Delete ${m.title}`}
                          disabled={pending}
                          onClick={() => {
                            if (!confirm(`Delete ${m.title}? Any page still using it will show a broken image.`)) return;
                            run(() => deleteMediaItem(m.id));
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        ))}

        {shown.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {items.length === 0
              ? 'No files uploaded yet.'
              : query
                ? 'No files match your search.'
                : 'This folder is empty. Upload files into it, or move files here.'}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-4">
          <div className="max-w-2xl">
            <p className="text-sm font-medium">Website files</p>
            <p className="text-sm text-muted-foreground">
              Copy any image or video the website ships with that is not in the library yet, and switch the site
              content to the library copies. Files already here are reused.
            </p>
          </div>
          <Button variant="outline" disabled={pending} onClick={() => run(importWebsiteMedia)}>
            <Download /> Import website files
          </Button>
        </div>
      </div>
    </div>
  );
}
