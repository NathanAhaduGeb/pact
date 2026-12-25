// Photos for messages: pick one, shrink it, upload it to the private message-images bucket.
// The picker, resizer and file reader load only when used, so a build without them still opens.
import { supabase } from './supabase';

export type Photo = { uri: string; width: number; height: number };

const BUCKET = 'message-images';
// Phone photos are 12 megapixels and more; 1600 on the long side looks sharp on a phone at a
// fraction of the size.
const LONG_SIDE = 1600;

// Opens the photo library (iOS needs no permission for this). Null if they backed out.
export async function pickPhoto(): Promise<Photo | null> {
  const [ImagePicker, { ImageManipulator, SaveFormat }] = await Promise.all([import('expo-image-picker'), import('expo-image-manipulator')]);
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  const asset = res.canceled ? null : res.assets[0];
  if (!asset) return null;
  const edit = ImageManipulator.manipulate(asset.uri);
  // The picker can report 0 for a size it doesn't know; then it goes up as it is.
  if (asset.width > LONG_SIDE || asset.height > LONG_SIDE) {
    edit.resize(asset.width >= asset.height ? { width: LONG_SIDE } : { height: LONG_SIDE });
  }
  const saved = await (await edit.renderAsync()).saveAsync({ compress: 0.75, format: SaveFormat.JPEG });
  return { uri: saved.uri, width: saved.width, height: saved.height };
}

// Uploads into my folder and returns its path for send_message. The name carries the size, so a
// thread can lay the photo out before it loads.
export async function uploadPhoto(me: string, photo: Photo): Promise<string> {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const path = `${me}/${id}_${photo.width}x${photo.height}.jpg`;
  const { File } = await import('expo-file-system');
  const bytes = await new File(photo.uri).arrayBuffer();
  const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: 'image/jpeg' });
  if (error) throw error;
  return path;
}

// For a send that failed after the upload.
export async function removePhoto(path: string) {
  await supabase.storage.from(BUCKET).remove([path]);
}

// The size stored in a photo's name, or null for one without it.
export function photoSize(path: string | null): { width: number; height: number } | null {
  const m = path?.match(/_(\d+)x(\d+)\.jpg$/);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

// How big to show a photo `width` wide: its own shape, kept between a letterbox and a tall portrait.
export function photoBox(path: string | null, width: number) {
  const size = photoSize(path);
  const ratio = size && size.width > 0 ? size.height / size.width : 1;
  return { width, height: Math.round(width * Math.min(1.4, Math.max(0.55, ratio))) };
}
