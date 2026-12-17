import type { SharedFile } from "../domain/model";
import { supabase } from "../lib/supabase";
export const shareTypes = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "audio/mpeg",
  "audio/mp4",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
const bucket = "studio-shares";

export async function uploadShares(
  files: File[],
  studio: string,
  demo: boolean,
) {
  const result: SharedFile[] = [];
  for (const file of files) {
    const path = studio + "/" + crypto.randomUUID();
    if (demo) {
      const cache = await caches.open(bucket);
      await cache.put("/demo-files/" + path, new Response(file));
    } else {
      if (!supabase) throw Error("Sign in to share files.");
      const { error } = await supabase.storage.from(bucket).upload(path, file);
      if (error)
        throw Error("Could not upload " + file.name + ". Please retry.");
    }
    result.push({ path, name: file.name });
  }
  return result;
}

export async function downloadShare(file: SharedFile, demo: boolean) {
  if (demo) {
    const cache = await caches.open(bucket);
    return (await cache.match("/demo-files/" + file.path))?.blob();
  }
  return (await supabase?.storage.from(bucket).download(file.path))?.data;
}
