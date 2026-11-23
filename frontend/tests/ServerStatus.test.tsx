import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import ServerStatus from "../src/components/ServerStatus.tsx";
import { server } from "./server.ts";

describe("ServerStatus", () => {
  it("shows 'Serveur connecté' when the backend answers ok", async () => {
    render(<ServerStatus />);
    expect(await screen.findByText("Serveur connecté")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("data-status", "connected");
  });

  it("shows 'Serveur injoignable' when the backend returns a 500 error", async () => {
    server.use(
      http.get("*/api/health", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    render(<ServerStatus />);
    expect(await screen.findByText("Serveur injoignable")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("data-status", "unreachable");
  });

  it("shows 'Serveur injoignable' when the network fails", async () => {
    server.use(http.get("*/api/health", () => HttpResponse.error()));
    render(<ServerStatus />);
    expect(await screen.findByText("Serveur injoignable")).toBeInTheDocument();
  });
});
