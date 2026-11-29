import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'react-native';

import type { UploadPurpose, UploadTicket } from '@soon/shared';

import { api } from './api';

/** Longest side we keep. Big enough for a full-width cover on a desktop screen. */
const MAX_WIDTH = 2000;

/** Opens the photo library. Returns local URIs (empty if cancelled). */
export async function pickImages(opts: { multiple?: boolean; limit?: number } = {}): Promise<string[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: 'images',
    allowsMultipleSelection: Boolean(opts.multiple),
    selectionLimit: opts.limit ?? 0,
    quality: 1,
  });
  if (result.canceled) return [];
  return result.assets.map((a) => a.uri);
}

/** A photo from the library with its size in pixels (0 when the size could not be read). */
export type PickedImage = { uri: string; width: number; height: number };

/** The part of a photo to keep, in the photo's own pixels. */
export type CropRect = { originX: number; originY: number; width: number; height: number };

/** Opens the photo library for one photo. Null if cancelled. */
export async function pickImage(): Promise<PickedImage | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 1 });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;
  if (asset.width && asset.height) return { uri: asset.uri, width: asset.width, height: asset.height };
  // The picker reports 0 when the system gives no size; ask the image loader instead.
  const size = await new Promise<{ width: number; height: number }>((resolve) => {
    Image.getSize(asset.uri, (width, height) => resolve({ width, height }), () => resolve({ width: 0, height: 0 }));
  });
  return { uri: asset.uri, ...size };
}

/**
 * Shrinks on-device (saves the user's data plan), uploads straight to object storage
 * with a presigned URL, and returns the public URL to save on the vendor.
 * With `crop`, only that part of the photo is kept.
 */
export async function uploadImage(uri: string, purpose: UploadPurpose, crop?: CropRect): Promise<string> {
  // The crop rect is in full-size pixels, so a cropped photo is decoded at full size and shrunk after the crop.
  const context = crop
    ? ImageManipulator.manipulate(uri).crop(crop)
    : ImageManipulator.manipulate(uri, { maxWidth: MAX_WIDTH });
  if (crop && crop.width > MAX_WIDTH) context.resize({ width: MAX_WIDTH });
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.82 });
  const blob = await (await fetch(saved.uri)).blob();

  const ticket = await api<UploadTicket>('/api/uploads', {
    method: 'POST',
    json: { purpose, contentType: 'image/jpeg', size: blob.size },
  });
  const put = await fetch(ticket.uploadUrl, { method: 'PUT', headers: ticket.headers, body: blob });
  if (!put.ok) throw new Error(`Upload failed (${put.status})`);
  return ticket.publicUrl;
}

export type PickedMedia = { uri: string; kind: 'image' | 'video'; mimeType: string | null };

/** Photo library, images and videos together (portfolio). */
export async function pickMedia(opts: { limit?: number } = {}): Promise<PickedMedia[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: true,
    selectionLimit: opts.limit ?? 0,
    quality: 1,
  });
  if (result.canceled) return [];
  return result.assets.map((a) => ({
    uri: a.uri,
    kind: a.type === 'video' ? 'video' : 'image',
    mimeType: a.mimeType ?? null,
  }));
}

/** Uploads a file as-is (videos, PDFs). Images should go through uploadImage (resized). */
export async function uploadFile(uri: string, purpose: UploadPurpose, contentType: string): Promise<string> {
  const blob = await (await fetch(uri)).blob();
  const type = contentType || blob.type;
  const ticket = await api<UploadTicket>('/api/uploads', {
    method: 'POST',
    json: { purpose, contentType: type, size: blob.size },
  });
  const put = await fetch(ticket.uploadUrl, { method: 'PUT', headers: ticket.headers, body: blob });
  if (!put.ok) throw new Error(`Upload failed (${put.status})`);
  return ticket.publicUrl;
}
