import {
  Mic,
  Music,
  Drama,
  Star,
  Clapperboard,
  Users,
  MessageCircle,
  GraduationCap,
} from "lucide-react";
export function ServiceIcon({ name, group }: { name: string; group: boolean }) {
  const Icon = /voice|vocal|singing/i.test(name)
    ? Mic
    : /audition/i.test(name)
      ? Star
      : /piano|music|guitar/i.test(name)
        ? Music
        : /camera|film|tape/i.test(name)
          ? Clapperboard
          : /acting|theat/i.test(name)
            ? Drama
            : /intro|consult/i.test(name)
              ? MessageCircle
              : group
                ? Users
                : GraduationCap;
  return (
    <span className="service-icon" aria-hidden="true">
      <Icon />
    </span>
  );
}
