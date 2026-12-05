import { useId, useState } from "react";

export function GiftCopyLink({
  link,
  label,
  multiline,
}: {
  link: string;
  label: string;
  multiline?: boolean;
}) {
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
      <span role="status">
        {copied ? (multiline ? "Message copied." : "Link copied.") : ""}
      </span>
      {show && (
        <div>
          <span id={inputId}>
            {multiline ? "Private message" : "Private link"}
          </span>
          {multiline ? (
            <textarea
              aria-labelledby={inputId}
              readOnly
              value={link}
              rows={5}
              onFocus={(event) => event.currentTarget.select()}
            />
          ) : (
            <input
              aria-labelledby={inputId}
              readOnly
              value={link}
              onFocus={(event) => event.currentTarget.select()}
            />
          )}
        </div>
      )}
    </div>
  );
}
