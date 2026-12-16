/**
 * Everything the vendor does with their photos: cover and logo (cropped to the shape they are
 * shown in), adding photos and videos to the portfolio (up to MAX_GALLERY_ITEMS), and the
 * Instagram-style actions on one item: caption, crop, replace, set as cover, move to first, delete.
 * Shared by the business page, the portfolio screen and the onboarding "design" step.
 */
import { useState } from 'react';
import { Image as RNImage } from 'react-native';

import { MAX_GALLERY_ITEMS, type VendorMediaDTO } from '@soon/shared';

import { ImageCropper, needsCrop } from '@/components/ImageCropper';
import { COVER_ASPECT } from '@/components/VendorPage';

import { errorMessage } from './api';
import { confirm, notify } from './confirm';
import { pickImage, pickImages, pickMedia, uploadFile, uploadImage, type CropRect, type PickedImage, type PickedMedia } from './upload';
import { useOwnVendor } from './vendor-context';

export type SingleKind = 'cover' | 'logo';

/** Each single photo is cropped to the shape it is shown in: the page hero, and the round logo. */
export const SINGLE_ASPECT: Record<SingleKind, number> = { cover: COVER_ASPECT, logo: 1 };

/** Shapes a portfolio photo can be cropped to (width / height). */
export const PHOTO_SHAPES = [
  { key: 'square', label: 'ריבוע', aspect: 1 },
  { key: 'portrait', label: 'לאורך 4:5', aspect: 4 / 5 },
  { key: 'landscape', label: 'לרוחב 3:2', aspect: 3 / 2 },
] as const;

export const GALLERY_FULL_TITLE = 'תיק העבודות מלא';
export const GALLERY_FULL_TEXT = `אפשר לשמור עד ${MAX_GALLERY_ITEMS} תמונות וסרטונים. כדי להוסיף, מחקו קודם פריט ישן.`;

/** "37/120" */
export const galleryCount = (n: number) => `${n}/${MAX_GALLERY_ITEMS}`;

type Crop =
  | { target: SingleKind; image: PickedImage; aspect: number }
  | { target: 'media'; mediaId: string; image: PickedImage; aspect: number };

/** What is uploading now: the cover, the logo, one portfolio item, or a batch (done / total). */
export type MediaBusy = null | SingleKind | { mediaId: string } | { done: number; total: number };

function imageSize(uri: string) {
  return new Promise<{ width: number; height: number } | null>((resolve) => {
    RNImage.getSize(
      uri,
      (width, height) => resolve(width && height ? { width, height } : null),
      () => resolve(null),
    );
  });
}

export function useMediaTools() {
  const { vendor, mutate } = useOwnVendor();
  const [busy, setBusy] = useState<MediaBusy>(null);
  const [crop, setCrop] = useState<Crop | null>(null);
  const count = vendor.media.length;
  const remaining = Math.max(0, MAX_GALLERY_ITEMS - count);

  async function chooseSingle(kind: SingleKind) {
    const image = await pickImage();
    if (!image) return;
    if (needsCrop(image, SINGLE_ASPECT[kind])) setCrop({ target: kind, image, aspect: SINGLE_ASPECT[kind] });
    else await uploadSingle(kind, image.uri);
  }

  async function uploadSingle(kind: SingleKind, uri: string, rect?: CropRect) {
    setBusy(kind);
    try {
      const url = await uploadImage(uri, kind === 'cover' ? 'vendor-cover' : 'vendor-logo', rect);
      await mutate('/api/vendors/me', { method: 'PATCH', json: kind === 'cover' ? { coverUrl: url } : { logoUrl: url } });
    } catch (err) {
      notify('ההעלאה נכשלה', errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function removeSingle(kind: SingleKind) {
    const ok = await confirm(
      kind === 'logo' ? 'הסרת הלוגו' : 'הסרת תמונת הקאבר',
      kind === 'logo' ? 'במקום הלוגו תופיע האות הראשונה של שם העסק.' : 'העמוד יוצג בלי תמונת קאבר עד שתבחרו חדשה.',
      'הסרה',
      { destructive: true },
    );
    if (!ok) return;
    setBusy(kind);
    try {
      await mutate('/api/vendors/me', { method: 'PATCH', json: kind === 'cover' ? { coverUrl: null } : { logoUrl: null } });
    } catch (err) {
      notify('ההסרה נכשלה', errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  /** Photos (with `videos`, videos too) from the library, uploaded one by one. */
  async function addMedia(opts: { videos?: boolean } = {}) {
    if (remaining <= 0) return notify(GALLERY_FULL_TITLE, GALLERY_FULL_TEXT, 'info');
    const picked: PickedMedia[] = opts.videos
      ? await pickMedia({ limit: remaining })
      : (await pickImages({ multiple: true, limit: remaining })).map((uri) => ({ uri, kind: 'image', mimeType: null }));
    if (!picked.length) return;
    // The web picker does not always respect the limit.
    const batch = picked.slice(0, remaining);
    let failed = 0;
    for (const [i, m] of batch.entries()) {
      setBusy({ done: i, total: batch.length });
      try {
        const url =
          m.kind === 'video' ? await uploadFile(m.uri, 'vendor-video', m.mimeType ?? 'video/mp4') : await uploadImage(m.uri, 'vendor-gallery');
        await mutate('/api/vendors/me/media', { method: 'POST', json: { url, kind: m.kind } });
      } catch {
        failed++;
      }
    }
    setBusy(null);
    if (picked.length > batch.length) {
      notify(GALLERY_FULL_TITLE, `העלינו ${batch.length - failed} מתוך ${picked.length}. ${GALLERY_FULL_TEXT}`, 'info');
    } else if (failed) {
      notify('חלק מהקבצים לא הועלו', `${failed} מתוך ${batch.length} נכשלו. נסו שוב.`);
    }
  }

  /** Deletes one item. With `ask`, asks first. Returns true when it was deleted. */
  async function remove(m: VendorMediaDTO, ask = true) {
    if (ask && !(await confirm(m.kind === 'video' ? 'מחיקת סרטון' : 'מחיקת תמונה', 'למחוק מתיק העבודות?', 'מחיקה', { destructive: true }))) {
      return false;
    }
    setBusy({ mediaId: m.id });
    try {
      await mutate(`/api/vendors/me/media/${m.id}`, { method: 'DELETE' });
      return true;
    } catch (err) {
      notify('המחיקה נכשלה', errorMessage(err));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function reorder(ids: string[]) {
    try {
      await mutate('/api/vendors/me/media/order', { method: 'PUT', json: { ids } });
    } catch (err) {
      notify('לא הצלחנו לשנות סדר', errorMessage(err));
    }
  }

  const moveToFirst = (id: string) => reorder([id, ...vendor.media.map((m) => m.id).filter((x) => x !== id)]);

  async function move(index: number, delta: -1 | 1) {
    const ids = vendor.media.map((m) => m.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    await reorder(ids);
  }

  async function setCover(m: VendorMediaDTO) {
    setBusy('cover');
    try {
      await mutate('/api/vendors/me', { method: 'PATCH', json: { coverUrl: m.url } });
      notify('תמונת הקאבר עודכנה');
    } catch (err) {
      notify('לא הצלחנו לעדכן את הקאבר', errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  /** Throws on failure, so the caption editor can show the error next to the field. */
  async function saveCaption(id: string, caption: string) {
    await mutate(`/api/vendors/me/media/${id}`, { method: 'PATCH', json: { caption: caption.trim() || null } });
  }

  async function replaceItem(mediaId: string, uri: string, rect?: CropRect) {
    setBusy({ mediaId });
    try {
      const url = await uploadImage(uri, 'vendor-gallery', rect);
      await mutate(`/api/vendors/me/media/${mediaId}`, { method: 'PATCH', json: { url } });
      return true;
    } catch {
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** A new photo from the library in place of this one (same place, same caption). */
  async function replace(m: VendorMediaDTO) {
    const image = await pickImage();
    if (!image) return;
    if (!(await replaceItem(m.id, image.uri))) notify('ההחלפה נכשלה', 'נסו שוב בעוד רגע.');
  }

  /** Crops the photo itself to one of PHOTO_SHAPES. */
  async function cropPhoto(m: VendorMediaDTO, aspect: number) {
    const size = await imageSize(m.url);
    if (!size) return notify('לא הצלחנו לפתוח את התמונה', 'נסו שוב, או החליפו אותה בתמונה מהמכשיר.');
    setCrop({ target: 'media', mediaId: m.id, image: { uri: m.url, ...size }, aspect });
  }

  async function confirmCrop(c: Crop, rect: CropRect) {
    setCrop(null);
    if (c.target !== 'media') return uploadSingle(c.target, c.image.uri, rect);
    if (!(await replaceItem(c.mediaId, c.image.uri, rect))) {
      notify('לא הצלחנו לחתוך את התמונה', 'נסו להחליף אותה בתמונה מהמכשיר ולחתוך אותה שם.');
    }
  }

  const cropper = crop ? (
    <ImageCropper
      image={crop.image}
      aspect={crop.aspect}
      round={crop.target === 'logo'}
      title={crop.target === 'cover' ? 'מיקום תמונת הקאבר' : crop.target === 'logo' ? 'מיקום הלוגו' : 'חיתוך התמונה'}
      onCancel={() => setCrop(null)}
      onConfirm={(rect) => void confirmCrop(crop, rect)}
    />
  ) : null;

  return {
    vendor,
    busy,
    count,
    remaining,
    full: remaining === 0,
    chooseSingle,
    removeSingle,
    addMedia,
    remove,
    move,
    moveToFirst,
    setCover,
    saveCaption,
    replace,
    cropPhoto,
    /** Render it once in the screen: the crop step when one is open. */
    cropper,
  };
}

export type MediaTools = ReturnType<typeof useMediaTools>;
