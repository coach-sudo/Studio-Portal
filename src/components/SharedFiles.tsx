import { Download, Paperclip, X } from "lucide-react";
import { useRef, useState } from "react";
import type { SharedFile } from "../domain/model";
import { downloadShare, shareTypes as types } from "../data/sharedFiles";
import "./SharedFiles.css";

export function FileDrop({
  files,
  onChange,
  disabled,
  limit = 8,
}: {
  files: File[];
  onChange: (next: File[]) => void;
  disabled: boolean;
  limit?: number;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  function add(list: FileList | null) {
    if (!list || disabled) return;
    const next = [...files, ...Array.from(list)];
    if (next.length > limit)
      return setError("You can add up to " + limit + " files here.");
    if (
      next.some(
        (f) =>
          !types.includes(f.type) ||
          !f.size ||
          f.size > 52428800 ||
          f.name.length > 255,
      )
    )
      return setError(
        "Choose a nonempty PDF, DOCX, TXT, JPG, PNG, WebP, MP3, M4A or MP4 up to 50 MB.",
      );
    setError("");
    onChange(next);
  }
  return (
    <div
      className="share-drop"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        add(e.dataTransfer.files);
      }}
    >
      <input
        hidden
        type="file"
        multiple
        ref={picker}
        accept={types.join(",")}
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => picker.current?.click()}
      >
        <Paperclip />
        Attach files or drop here
      </button>
      <small>Documents, images, audio or video · 50 MB each</small>
      {files.map((f, i) => (
        <div key={i}>
          {f.name}{" "}
          <button
            type="button"
            disabled={disabled}
            aria-label={"Remove " + f.name}
            onClick={() => onChange(files.filter((_, j) => j !== i))}
          >
            <X />
          </button>
        </div>
      ))}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

export function SharedFiles({
  files,
  demo,
  remove,
}: {
  files?: SharedFile[];
  demo: boolean;
  remove?: (path: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  async function download(file: SharedFile) {
    setFailed(false);
    try {
      const blob = await downloadShare(file, demo);
      if (!blob) throw Error();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch {
      setFailed(true);
    }
  }
  if (!files?.length) return null;
  return (
    <div className="shared-files">
      {files.map((file) => (
        <div key={file.path}>
          <button type="button" onClick={() => void download(file)}>
            <Download />
            {file.name}
          </button>
          {remove && (
            <button
              type="button"
              aria-label={"Remove " + file.name}
              onClick={() => remove(file.path)}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      {failed && (
        <small role="alert">
          File unavailable. Check your access and try again.
        </small>
      )}
    </div>
  );
}
