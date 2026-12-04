import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileArchive, FolderUp, Loader2, UploadCloud, X } from "lucide-react";
import { inspectZip, parseFrontmatter, type SkillMeta } from "~/lib/zip-inspect";

export type { SkillMeta };
import { cn, formatBytes } from "~/lib/format";

/**
 * Chunked, parallel, retrying uploader for very large skill packages.
 *
 * • A .zip/.skill file is sliced into 16 MB parts, 4 uploaded in parallel.
 * • A folder is zipped *in the browser as a stream* (client-zip) and each
 *   16 MB of zip output is uploaded as soon as it is produced — the whole
 *   archive is never held in memory, so multi-GB folders work.
 * • Every part retries with exponential backoff; one flaky request never
 *   kills a 2 GB upload. Cancel aborts the R2 multipart upload server-side.
 */

type FolderFile = { path: string; file: File };
type Manifest = [string, number][];
type Picked =
  | { kind: "file"; name: string; size: number; file: File; manifest?: Manifest; skillMd?: SkillMeta }
  | { kind: "folder"; name: string; size: number; files: FolderFile[]; manifest: Manifest; skillMd?: SkillMeta };


type Phase = "idle" | "ready" | "uploading" | "finishing" | "done" | "error";

const IGNORED = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|\.git|__MACOSX|\.Spotlight-V100|\.Trashes)(\/|$)/i;
const FILE_CONCURRENCY = 4;
const STREAM_CONCURRENCY = 3;
const MAX_RETRIES = 6;

export function Uploader({
  skillId,
  suggestedVersion,
  onDetected,
  onComplete,
}: {
  skillId: string;
  suggestedVersion: string;
  onDetected?: (meta: SkillMeta) => void;
  onComplete?: () => void;
}) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [version, setVersion] = useState(suggestedVersion);
  const [changelog, setChangelog] = useState("");
  const [uploadedVersion, setUploadedVersion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState({ sent: 0, total: 0, speed: 0, parts: 0 });
  const abortRef = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  useEffect(() => setVersion(suggestedVersion), [suggestedVersion]);

  // Warn before closing the tab mid-upload
  useEffect(() => {
    if (phase !== "uploading" && phase !== "finishing") return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [phase]);

  async function accept(p: Picked) {
    setError(null);
    if (p.kind === "folder" && p.files.length === 0) {
      setError("That folder is empty.");
      return;
    }
    setPicked(p);
    setPhase("ready");
    if (p.skillMd) onDetected?.(p.skillMd);
  }

  async function acceptFile(f: File) {
    const inside = await inspectZip(f).catch(() => null);
    await accept({ kind: "file", name: f.name, size: f.size, file: f, manifest: inside?.manifest, skillMd: inside?.skillMd });
  }

  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDrag(false);
    if (busy) return;
    const items = [...e.dataTransfer.items];
    const entries = items.map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
    if (entries.length === 1 && entries[0].isFile) {
      const f = e.dataTransfer.files[0];
      if (f) return acceptFile(f);
    }
    if (entries.length) {
      const root = entries.length === 1 && entries[0].isDirectory ? entries[0].name : "skill";
      const files: FolderFile[] = [];
      for (const entry of entries) {
        const prefix = entries.length === 1 && entry.isDirectory ? "" : `${root}/`;
        await walk(entry, prefix, files);
      }
      return accept(await folderPick(root, files));
    }
  }

  async function onFolderInput(list: FileList | null) {
    if (!list?.length) return;
    const files: FolderFile[] = [...list].map((f) => ({ path: f.webkitRelativePath || `skill/${f.name}`, file: f }));
    const root = files[0].path.split("/")[0] || "skill";
    await accept(await folderPick(root, files));
  }

  function reset() {
    setPicked(null);
    setPhase("idle");
    setError(null);
    setChangelog("");
    setProgress({ sent: 0, total: 0, speed: 0, parts: 0 });
    if (fileInput.current) fileInput.current.value = "";
    if (folderInput.current) folderInput.current.value = "";
  }

  async function start() {
    if (!picked) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPhase("uploading");
    setUploadedVersion(version);
    setError(null);
    let versionId: string | null = null;

    // Progress bookkeeping (per-part bytes, so retries never double count)
    const partBytes = new Map<number, number>();
    let completedParts = 0;
    const total = picked.size;
    let lastBytes = 0;
    let lastT = performance.now();
    let speed = 0;
    const tick = setInterval(() => {
      const sent = sum(partBytes);
      const t = performance.now();
      const inst = ((sent - lastBytes) / (t - lastT)) * 1000;
      speed = speed ? speed * 0.7 + inst * 0.3 : inst;
      lastBytes = sent;
      lastT = t;
      setProgress({ sent, total, speed: Math.max(0, speed), parts: completedParts });
    }, 400);

    try {
      const fileName = picked.kind === "file" ? picked.name : `${picked.name}.zip`;
      const started = await json<{ versionId: string; partSize: number }>("/api/admin/uploads/start", {
        method: "POST",
        body: JSON.stringify({
          skillId,
          fileName,
          size: picked.kind === "file" ? picked.size : undefined,
          version,
          changelog,
          fileCount: picked.kind === "folder" ? picked.files.length : undefined,
        }),
        signal: ctrl.signal,
      });
      versionId = started.versionId;
      const { partSize } = started;
      const parts: { partNumber: number; etag: string }[] = [];

      const sendPart = async (n: number, blob: Blob) => {
        const res = await putPartWithRetry(`/api/admin/uploads/${versionId}/parts/${n}`, blob, (b) => partBytes.set(n, b), ctrl.signal);
        partBytes.set(n, blob.size);
        completedParts++;
        parts.push(res);
      };

      if (picked.kind === "file") {
        const count = Math.max(1, Math.ceil(picked.size / partSize));
        let next = 1;
        const worker = async () => {
          while (next <= count) {
            const n = next++;
            await sendPart(n, picked.file.slice((n - 1) * partSize, Math.min(n * partSize, picked.size)));
          }
        };
        await Promise.all(Array.from({ length: Math.min(FILE_CONCURRENCY, count) }, worker));
      } else {
        // Stream-zip the folder and upload fixed-size parts as they are produced.
        const { downloadZip } = await import("client-zip");
        const zip = downloadZip(
          picked.files.map((f) => ({ name: f.path, input: f.file, lastModified: new Date(f.file.lastModified) })),
        ).body!;
        const reader = zip.getReader();
        let chunks: Uint8Array[] = [];
        let buffered = 0;
        let n = 0;
        let failure: unknown = null;
        const inflight = new Set<Promise<void>>();
        const flush = async () => {
          const blob = new Blob(chunks as BlobPart[]);
          chunks = [];
          buffered = 0;
          const p = sendPart(++n, blob).catch((e) => {
            failure ??= e;
          });
          inflight.add(p);
          p.finally(() => inflight.delete(p));
          while (inflight.size >= STREAM_CONCURRENCY) await Promise.race(inflight);
          if (failure) throw failure;
        };
        while (true) {
          const { done, value } = await reader.read();
          if (ctrl.signal.aborted) throw new DOMException("Aborted", "AbortError");
          if (done) break;
          let off = 0;
          while (off < value.length) {
            const take = Math.min(partSize - buffered, value.length - off);
            chunks.push(value.subarray(off, off + take));
            buffered += take;
            off += take;
            if (buffered === partSize) await flush();
          }
        }
        if (buffered > 0 || n === 0) await flush();
        await Promise.all(inflight);
        if (failure) throw failure;
      }

      setPhase("finishing");
      await json(`/api/admin/uploads/${versionId}/complete`, {
        method: "POST",
        body: JSON.stringify({ parts, fileCount: picked.manifest?.length, manifest: picked.manifest }),
      });
      clearInterval(tick);
      setProgress((p) => ({ ...p, sent: p.total || p.sent, speed: 0 }));
      setPhase("done");
      onComplete?.();
    } catch (e) {
      clearInterval(tick);
      if (versionId) fetch(`/api/admin/uploads/${versionId}`, { method: "DELETE" }).catch(() => {});
      if ((e as Error).name === "AbortError") {
        reset();
        return;
      }
      setError((e as Error).message || "Upload failed");
      setPhase("error");
    }
  }

  const busy = phase === "uploading" || phase === "finishing";
  const pct = progress.total ? Math.min(phase === "done" ? 100 : 99.4, (progress.sent / progress.total) * 100) : 0;
  const eta = progress.speed > 0 ? (progress.total - progress.sent) / progress.speed : 0;

  return (
    <div>
      {!picked && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
          className={cn(
            "rounded-xl border-2 border-dashed px-5 py-10 text-center transition-colors",
            drag ? "border-link bg-[#e8eef9]" : "border-rule-strong bg-desk",
          )}
        >
          <FolderUp className="mx-auto size-8 text-graphite" aria-hidden="true" />
          <p className="mt-3 text-lg font-semibold">Drop the skill folder or its zip here</p>
          <p className="mt-1 text-[0.95rem] text-graphite">Large packages are sent in 16 MB pieces, so a dropped connection only retries one piece.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => folderInput.current?.click()} className="btn btn-ink btn-sm">
              Choose folder
            </button>
            <button type="button" onClick={() => fileInput.current?.click()} className="btn btn-line btn-sm">
              Choose zip file
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept=".zip,.skill,application/zip"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) acceptFile(f);
            }}
          />
          <input ref={folderInput} type="file" hidden multiple webkitdirectory="" onChange={(e) => onFolderInput(e.target.files)} />
          {error && <p role="alert" className="mt-4 font-medium text-danger">{error}</p>}
        </div>
      )}

      {picked && (
        <div className="rounded-xl border border-rule-strong p-4 md:p-5">
          <div className="flex items-start gap-3">
            {picked.kind === "folder" ? (
              <FolderUp className="mt-0.5 size-6 shrink-0 text-graphite" aria-hidden="true" />
            ) : (
              <FileArchive className="mt-0.5 size-6 shrink-0 text-graphite" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-semibold">{picked.kind === "folder" ? `${picked.name}/` : picked.name}</p>
              <p className="text-[0.95rem] text-graphite">
                {formatBytes(picked.size)}
                {picked.manifest ? `, ${picked.manifest.length} files` : ""}
                {picked.kind === "folder" ? ". It will be zipped in your browser while it uploads." : ""}
              </p>
              {picked.skillMd ? (
                <p className="mt-2 inline-flex items-center gap-1.5 text-[0.95rem] font-medium text-ok">
                  <CheckCircle2 className="size-4" aria-hidden="true" /> Found SKILL.md{picked.skillMd.name ? ` for ${picked.skillMd.name}` : ""}
                </p>
              ) : (
                picked.manifest && (
                  <p className="mt-2 inline-flex items-center gap-1.5 text-[0.95rem] font-medium text-warn">
                    <AlertTriangle className="size-4" aria-hidden="true" /> No SKILL.md at the top level. Claude needs one to load the skill.
                  </p>
                )
              )}
            </div>
            {!busy && phase !== "done" && (
              <button type="button" onClick={reset} className="grid size-11 shrink-0 place-items-center rounded-lg text-graphite hover:bg-desk hover:text-ink" aria-label="Choose a different file">
                <X className="size-5" aria-hidden="true" />
              </button>
            )}
          </div>

          {(phase === "ready" || phase === "error") && (
            <div className="mt-5 grid gap-4 sm:grid-cols-[9rem_1fr]">
              <div>
                <label htmlFor="up-version" className="field-label">Version</label>
                <input id="up-version" value={version} onChange={(e) => setVersion(e.target.value)} onKeyDown={stopEnter} className="input tabular-nums" />
              </div>
              <div>
                <label htmlFor="up-notes" className="field-label">What changed</label>
                <input id="up-notes" value={changelog} onChange={(e) => setChangelog(e.target.value)} onKeyDown={stopEnter} className="input" />
                <p className="field-hint mt-1.5">Optional. Shown in the version history.</p>
              </div>
            </div>
          )}

          {(busy || phase === "done") && (
            <div className="mt-5" aria-live="polite">
              <div
                className="h-2.5 overflow-hidden rounded-full bg-desk"
                role="progressbar"
                aria-label="Upload progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(phase === "done" ? 100 : pct)}
              >
                <div className={cn("h-full rounded-full transition-[width] duration-500", phase === "done" ? "bg-ok" : "progress-live")} style={{ width: `${phase === "done" ? 100 : Math.max(2, pct)}%` }} />
              </div>
              <div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-[0.92rem]">
                <span className="font-medium">
                  {phase === "done"
                    ? `Version ${uploadedVersion} is uploaded and live.`
                    : phase === "finishing"
                      ? "Putting the pieces together…"
                      : `${formatBytes(progress.sent)} of ${formatBytes(progress.total)} (${Math.floor(pct)}%)`}
                </span>
                {phase === "uploading" && (
                  <span className="tabular-nums text-graphite">
                    {formatBytes(progress.speed)}/s{eta > 0 && Number.isFinite(eta) ? `, about ${fmtEta(eta)} left` : ""}
                  </span>
                )}
              </div>
            </div>
          )}

          {error && <p role="alert" className="mt-4 rounded-lg bg-[#f8e6e2] px-3.5 py-2.5 font-medium text-danger">{error}</p>}

          <div className="mt-5 flex flex-wrap gap-2">
            {(phase === "ready" || phase === "error") && (
              <button type="button" onClick={start} className="btn btn-ink">
                <UploadCloud className="size-4" aria-hidden="true" /> {phase === "error" ? "Try again" : `Upload version ${version}`}
              </button>
            )}
            {phase === "uploading" && (
              <button type="button" onClick={() => abortRef.current?.abort()} className="btn btn-line">Cancel upload</button>
            )}
            {phase === "finishing" && (
              <span className="inline-flex min-h-11 items-center gap-2 text-graphite"><Loader2 className="size-4 animate-spin" aria-hidden="true" /> Finishing</span>
            )}
            {phase === "done" && (
              <button type="button" onClick={reset} className="btn btn-line">Upload another version</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const stopEnter = (e: React.KeyboardEvent) => {
  if (e.key === "Enter") e.preventDefault();
};

/* ───────────── helpers ───────────── */

async function walk(entry: FileSystemEntry, prefix: string, out: FolderFile[]) {
  const path = `${prefix}${entry.name}`;
  if (IGNORED.test(path)) return;
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ path, file });
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const child of batch) await walk(child, `${path}/`, out);
    }
  }
}

async function folderPick(root: string, all: FolderFile[]): Promise<Picked> {
  const files = all.filter((f) => !IGNORED.test(f.path));
  const skillFile = files.find((f) => f.path.toLowerCase() === `${root.toLowerCase()}/skill.md`);
  const skillMd = skillFile ? parseFrontmatter(await skillFile.file.text()) : undefined;
  return {
    kind: "folder",
    name: root,
    files,
    size: files.reduce((a, f) => a + f.file.size, 0),
    manifest: files.map((f) => [f.path, f.file.size] as [string, number]),
    skillMd,
  };
}

async function json<T = unknown>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json" } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function putPart(url: string, blob: Blob, onProgress: (b: number) => void, signal: AbortSignal) {
  return new Promise<{ partNumber: number; etag: string }>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve(xhr.response)
        : reject(new HttpError(xhr.status, xhr.response?.error ?? `Part upload failed (${xhr.status})`));
    xhr.onerror = () => reject(new HttpError(0, "Network error"));
    xhr.ontimeout = () => reject(new HttpError(0, "Timed out"));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    const onAbort = () => xhr.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", onAbort);
    xhr.send(blob);
  });
}

async function putPartWithRetry(url: string, blob: Blob, onProgress: (b: number) => void, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await putPart(url, blob, onProgress, signal);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : -1;
      const retryable = status === 0 || status === 408 || status === 429 || status >= 500;
      if (!retryable || attempt >= MAX_RETRIES || signal.aborted) throw e;
      onProgress(0);
      await new Promise((r) => setTimeout(r, Math.min(30_000, 800 * 2 ** attempt) + Math.random() * 400));
    }
  }
}

const sum = (m: Map<number, number>) => {
  let t = 0;
  for (const v of m.values()) t += v;
  return t;
};

function fmtEta(s: number) {
  if (s < 60) return `${Math.ceil(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${Math.ceil(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${Math.ceil((s % 3600) / 60)}m`;
}
