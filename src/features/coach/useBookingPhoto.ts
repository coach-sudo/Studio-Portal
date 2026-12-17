import { useState, type ChangeEvent } from "react";
import { uploadStudioFile } from "../../data/uploads";
import { validateStudioImage } from "../../domain/settingsAssets";

export function useBookingPhoto(initialUrl?: string, initialPath?: string) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState(initialUrl);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [removed, setRemoved] = useState(false);

  function select(event: ChangeEvent<HTMLInputElement>, onChange?: () => void) {
    const image = event.target.files?.[0];
    if (!image) return;
    event.target.value = "";
    try {
      validateStudioImage(image);
      const reader = new FileReader();
      reader.onload = () => {
        setPreview(String(reader.result));
        setRemoved(false);
        setFile(image);
        setError("");
        onChange?.();
      };
      reader.onerror = () => setError("Could not read the image.");
      reader.onloadend = () => setReading(false);
      setReading(true);
      reader.readAsDataURL(image);
    } catch (reason) {
      setReading(false);
      setError((reason as Error).message);
    }
  }

  function remove() {
    setPreview(undefined);
    setFile(undefined);
    setRemoved(true);
    setError("");
  }

  async function save(studioId: string, isDemo: boolean) {
    if (removed) return { path: undefined, url: undefined };
    if (!file) return { path: initialPath, url: initialUrl };
    if (isDemo) return { path: "demo", url: preview };
    const upload = await uploadStudioFile({
      studioId,
      entityType: "studio",
      visibility: "public_actor",
      file,
    });
    return { path: upload.storagePath, url: undefined };
  }
  return { preview, reading, error, select, remove, removed, save };
}
