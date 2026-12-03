import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ActorPageContent, type PublicActor } from "./ActorPageRenderer";

const actor: PublicActor = {
  studio: { name: "Synthetic Studio", branding: {} },
  displayName: "Synthetic Performer",
  bio: "Approved biography",
  primaryHeadshotMaterialId: "approved-headshot",
  materials: [
    {
      id: "approved-headshot",
      title: "Approved headshot",
      category: "Headshot",
      url: "/approved-headshot.jpg",
      media_kind: "image",
    },
    {
      id: "gallery-photo",
      title: "Stage production",
      category: "Performance",
      url: "/approved-gallery.jpg",
      media_kind: "image",
    },
  ],
};

describe("Actor portrait context", () => {
  it("keeps the biography and removes an unavailable headshot without substituting a gallery photo", () => {
    render(
      <MemoryRouter>
        <ActorPageContent actor={actor} preview />
      </MemoryRouter>,
    );
    const headshot = screen.getByRole("img", {
      name: "Synthetic Performer headshot",
    });
    expect(headshot).toHaveAttribute("src", "/approved-headshot.jpg");
    fireEvent.error(headshot);
    expect(
      screen.queryByRole("img", { name: /headshot/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Approved biography")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Stage production" }),
    ).toBeInTheDocument();
  });

  it("leaves an unselected gallery photo in the gallery when no headshot is available", () => {
    render(
      <MemoryRouter>
        <ActorPageContent
          actor={{ ...actor, materials: actor.materials.slice(1) }}
          preview
        />
      </MemoryRouter>,
    );
    expect(
      screen.queryByRole("img", { name: /headshot/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Stage production" }),
    ).toBeInTheDocument();
  });
});
