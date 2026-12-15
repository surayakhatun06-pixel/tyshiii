import { useEffect, useState } from "react";

import { getDb } from "@/lib/firebase";

/**
 * Spotlight pictures uploaded from a computer.
 *
 * The picture is shrunk in the browser (wide, high quality WebP) and saved as ONE Firestore document in the
 * `spotlightImages` collection; the slide then stores the short reference `fsimg:<documentId>` instead of a link.
 * Everyone reads the same document, so every visitor sees the uploaded picture. A copy is kept on each device (images
 * never change under the same id), so the next visit paints the banner at once, without waiting for Firestore.
 *
 * A Firestore document can hold less than 1 MiB, so the picture is compressed until it fits; it starts at 1920 px and
 * high quality and only gets smaller when it has to.
 */
export const STORED_PREFIX = "fsimg:";
const COLLECTION = "spotlightImages";
const MAX_CHARS = 900_000; // the data URL; the document limit is 1,048,576 bytes
const CACHE_PREFIX = "tyshi-fsimg:";
const INDEX_KEY = "tyshi-fsimg-index";
const CACHE_BUDGET = 3_000_000; // characters kept on this device

export const isStoredImage = (v: unknown): v is string =>
  typeof v === "string" && v.startsWith(STORED_PREFIX) && /^[A-Za-z0-9]{8,40}$/.test(v.slice(STORED_PREFIX.length));
const idOf = (ref: string) => ref.slice(STORED_PREFIX.length);

/* ------------------------------------------------------------ device copy */

const memory = new Map<string, string>();

type Index = { id: string; size: number }[];
const readIndex = (): Index => {
  try {
    return JSON.parse(window.localStorage.getItem(INDEX_KEY) ?? "[]") as Index;
  } catch {
    return [];
  }
};

function remember(id: string, dataUrl: string) {
  memory.set(id, dataUrl);
  if (typeof window === "undefined") return;
  try {
    let index = readIndex().filter((e) => e.id !== id);
    index.push({ id, size: dataUrl.length });
    // Keep the newest pictures within the budget.
    let total = index.reduce((n, e) => n + e.size, 0);
    while (total > CACHE_BUDGET && index.length > 1) {
      const old = index.shift() as { id: string; size: number };
      total -= old.size;
      window.localStorage.removeItem(CACHE_PREFIX + old.id);
    }
    index = index.slice(-12);
    window.localStorage.setItem(CACHE_PREFIX + id, dataUrl);
    window.localStorage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch {
    /* not remembered on this device */
  }
}

/** The picture if this device already has it (instant), else null. */
export function peekStoredImage(ref: string): string | null {
  if (!isStoredImage(ref)) return null;
  const id = idOf(ref);
  const hit = memory.get(id);
  if (hit) return hit;
  if (typeof window === "undefined") return null;
  try {
    const saved = window.localStorage.getItem(CACHE_PREFIX + id);
    if (saved) {
      memory.set(id, saved);
      return saved;
    }
  } catch {
    /* unreadable */
  }
  return null;
}

const pending = new Map<string, Promise<string | null>>();

/** The picture: from this device, or read from Firestore once. */
export function resolveStoredImage(ref: string): Promise<string | null> {
  const hit = peekStoredImage(ref);
  if (hit) return Promise.resolve(hit);
  if (!isStoredImage(ref)) return Promise.resolve(null);
  const id = idOf(ref);
  let job = pending.get(id);
  if (!job) {
    job = (async () => {
      try {
        const [db, fs] = await Promise.all([getDb(), import("firebase/firestore")]);
        const snap = await fs.getDoc(fs.doc(db, COLLECTION, id));
        const data = snap.data()?.data;
        if (typeof data === "string" && data.startsWith("data:image/")) {
          remember(id, data);
          return data;
        }
      } catch {
        /* offline, or the rules do not allow it yet */
      }
      return null;
    })().finally(() => pending.delete(id));
    pending.set(id, job);
  }
  return job;
}

/** For previews: the displayable address of an image reference or a normal link. */
export function useStoredImage(value: string): string | null {
  const [url, setUrl] = useState<string | null>(() => (isStoredImage(value) ? peekStoredImage(value) : value || null));
  useEffect(() => {
    if (!isStoredImage(value)) {
      setUrl(value || null);
      return;
    }
    let live = true;
    setUrl(peekStoredImage(value));
    void resolveStoredImage(value).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [value]);
  return url;
}

/* -------------------------------------------------------------- uploading */

async function toBitmap(file: File): Promise<{ draw: (c: CanvasRenderingContext2D, w: number, h: number) => void; width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { draw: (c, w, h) => c.drawImage(bmp, 0, 0, w, h), width: bmp.width, height: bmp.height };
    } catch {
      /* fall back to an <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("That file could not be read as an image."));
      el.src = url;
    });
    return { draw: (c, w, h) => c.drawImage(img, 0, 0, w, h), width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Shrink a chosen picture until it fits in one Firestore document. Quality is kept as high as the limit allows. */
export async function compressForUpload(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (JPG, PNG, WebP or AVIF).");
  if (file.size > 25 * 1024 * 1024) throw new Error("That image is over 25 MB. Choose a smaller one.");
  const src = await toBitmap(file);
  if (!src.width || !src.height) throw new Error("That image has no size. Choose another one.");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot prepare images.");
  let side = 1920;
  const qualities = [0.9, 0.82, 0.74, 0.66];
  for (let round = 0; round < 6; round += 1) {
    const scale = Math.min(1, side / Math.max(src.width, src.height));
    const width = Math.max(1, Math.round(src.width * scale));
    const height = Math.max(1, Math.round(src.height * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, width, height);
    src.draw(ctx, width, height);
    for (const q of qualities) {
      // WebP where the browser can make it, JPEG otherwise (a PNG fallback would be far too large).
      let dataUrl = canvas.toDataURL("image/webp", q);
      if (!dataUrl.startsWith("data:image/webp")) dataUrl = canvas.toDataURL("image/jpeg", q);
      if (dataUrl.length <= MAX_CHARS) return { dataUrl, width, height };
    }
    side = Math.round(side * 0.82);
  }
  throw new Error("That picture is too detailed to store. Try a simpler or smaller one.");
}

/** Save an uploaded picture to Firestore and return the reference to put in the slide. */
export async function uploadSpotlightImage(file: File): Promise<string> {
  const { dataUrl, width, height } = await compressForUpload(file);
  const [db, fs] = await Promise.all([getDb(), import("firebase/firestore")]);
  const ref = fs.doc(fs.collection(db, COLLECTION));
  await fs.setDoc(ref, { data: dataUrl, width, height, bytes: dataUrl.length, createdAt: fs.serverTimestamp() });
  remember(ref.id, dataUrl);
  return STORED_PREFIX + ref.id;
}

/** Best effort: remove a picture nobody uses any more. */
export async function deleteStoredImage(ref: string): Promise<void> {
  if (!isStoredImage(ref)) return;
  try {
    const [db, fs] = await Promise.all([getDb(), import("firebase/firestore")]);
    await fs.deleteDoc(fs.doc(db, COLLECTION, idOf(ref)));
    memory.delete(idOf(ref));
    window.localStorage.removeItem(CACHE_PREFIX + idOf(ref));
  } catch {
    /* it stays; harmless */
  }
}
