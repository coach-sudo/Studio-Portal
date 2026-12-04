import { useId, useState } from "react";

export function GiftCopyLink({ link, label }: { link: string; label: string }) {
  const inputId = useId();
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState(false);
  return (
    <div className="gift-copy-control">
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
          } catch {
            setShow(true);
          }
        }}
      >
        {label}
      </button>
      <span role="status">{copied ? "Link copied." : ""}</span>
      {show && (
        <label htmlFor={inputId}>
          Private link
          <input
            id={inputId}
            readOnly
            value={link}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
    </div>
  );
}
