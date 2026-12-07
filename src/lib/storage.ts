import type { RemovedClipRecord, VideoProject } from "../types";

const DB_NAME = "clipforge_studio_db";
const DB_VERSION = 1;
const STORE_PROJECTS = "projects";
const STORE_BLOBS = "blobs";
const STORE_EXPORTS = "exports";
const OPFS_DIR_NAME = "clipforge_media";
const REMOVED_CLIPS_STORAGE_KEY = "clipforge_removed_clips_v1";

export function formatRemovedDateTime(ts: number): { date: string; time: string } {
  const d = new Date(ts);
  const date = d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const time = d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return { date, time };
}

export function listRemovedClips(): RemovedClipRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(REMOVED_CLIPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RemovedClipRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveRemovedClips(items: RemovedClipRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(REMOVED_CLIPS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota errors on metadata localStorage
  }
}

const OPFS_STREAM_THRESHOLD_BYTES = 256 * 1024 * 1024;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
      if (!db.objectStoreNames.contains(STORE_EXPORTS)) {
        db.createObjectStore(STORE_EXPORTS, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOpfsDir(create = false): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) {
    return null;
  }
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_DIR_NAME, { create });
  } catch {
    return null;
  }
}

async function writeOpfsBlob(key: string, blob: Blob): Promise<boolean> {
  const dir = await getOpfsDir(true);
  if (!dir) return false;
  try {
    const fileHandle = await dir.getFileHandle(key, { create: true });
    const writable = await fileHandle.createWritable();
    await blob.stream().pipeTo(writable);
    return true;
  } catch {
    return false;
  }
}

async function readOpfsBlob(key: string): Promise<Blob | null> {
  const dir = await getOpfsDir(false);
  if (!dir) return null;
  try {
    const fileHandle = await dir.getFileHandle(key, { create: false });
    return await fileHandle.getFile();
  } catch {
    return null;
  }
}

async function deleteOpfsBlob(key: string): Promise<void> {
  const dir = await getOpfsDir(false);
  if (!dir) return;
  try {
    await dir.removeEntry(key);
  } catch {
    // Ignore if entry was stored in IndexedDB only
  }
}

export async function saveProject(project: VideoProject, videoBlob?: Blob): Promise<void> {
  const db = await openDb();
  const key = `video_${project.id}`;
  const preferOpfs = Boolean(videoBlob && videoBlob.size > OPFS_STREAM_THRESHOLD_BYTES);

  let storedInOpfs = false;
  if (preferOpfs && videoBlob) {
    storedInOpfs = await writeOpfsBlob(key, videoBlob);
  }

  const writeTx = (includeIdbBlob: boolean) =>
    new Promise<void>((resolve, reject) => {
      const stores = includeIdbBlob ? [STORE_PROJECTS, STORE_BLOBS] : [STORE_PROJECTS];
      const tx = db.transaction(stores, "readwrite");
      tx.objectStore(STORE_PROJECTS).put(project);
      if (includeIdbBlob && videoBlob) {
        tx.objectStore(STORE_BLOBS).put(videoBlob, key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

  const storeInIdb = Boolean(videoBlob && !storedInOpfs);
  try {
    await writeTx(storeInIdb);
  } catch (err) {
    if (storeInIdb && videoBlob) {
      const opfsOk = await writeOpfsBlob(key, videoBlob);
      if (opfsOk) {
        await writeTx(false);
        return;
      }
      await writeTx(false);
    } else {
      throw err;
    }
  }
}

export async function listProjects(): Promise<VideoProject[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, "readonly");
    const req = tx.objectStore(STORE_PROJECTS).getAll();
    req.onsuccess = () => {
      const list = (req.result as VideoProject[]) || [];
      resolve(list.sort((a, b) => b.createdAt - a.createdAt));
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getProjectVideoBlob(projectId: string): Promise<Blob | null> {
  const key = `video_${projectId}`;
  const db = await openDb();
  const idbBlob = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, "readonly");
    const req = tx.objectStore(STORE_BLOBS).get(key);
    req.onsuccess = () => resolve((req.result as Blob) || null);
    req.onerror = () => reject(req.error);
  });
  if (idbBlob) return idbBlob;
  return await readOpfsBlob(key);
}

export async function deleteProject(projectId: string): Promise<void> {
  const key = `video_${projectId}`;
  const db = await openDb();
  await Promise.all([
    new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_BLOBS], "readwrite");
      tx.objectStore(STORE_PROJECTS).delete(projectId);
      tx.objectStore(STORE_BLOBS).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }),
    deleteOpfsBlob(key),
  ]);
}

