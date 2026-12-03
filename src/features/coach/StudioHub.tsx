import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { studioNavigation } from "../../app/coachNavigation";
import { PageHeader } from "../../components/Primitives";
import "./StudioHub.css";

const studioGroups = [
  { name: "Studio operations", links: studioNavigation.slice(0, 4) },
  { name: "Scheduling", links: studioNavigation.slice(4, 7) },
  { name: "Management", links: studioNavigation.slice(7) },
];

export function StudioHub() {
  return (
    <div className="page studio-directory">
      <PageHeader title="Studio" />
      <nav aria-label="Studio tools">
        {studioGroups.map(({ name, links }) => (
          <section key={name} className="studio-directory-group">
            <h2>{name}</h2>
            <ul>
              {links.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <Link to={to}>
                    <Icon aria-hidden="true" />
                    <span>{label}</span>
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
    </div>
  );
}
