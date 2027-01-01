import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { ApiError, apiRequest } from "../src/api/client.ts";
import { server } from "./server.ts";

describe("apiRequest", () => {
  it("returns the decoded JSON body", async () => {
    await expect(apiRequest("/health")).resolves.toEqual({ status: "ok", version: "1.0.0", db: "ok" });
  });

  it("throws an ApiError carrying the status and the server message", async () => {
    server.use(
      http.get("*/api/missing", () => HttpResponse.json({ detail: "Not Found" }, { status: 404 })),
    );
    const error = await apiRequest("/missing").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, message: "Not Found" });
  });
});

describe("apiRequest error messages", () => {
  it("turns a FastAPI validation error list into a readable message", async () => {
    server.use(
      http.post("*/api/form", () =>
        HttpResponse.json(
          {
            detail: [
              {
                type: "value_error",
                loc: ["body", "base_url"],
                msg: "Value error, L'adresse doit être une URL http(s) valide.",
              },
            ],
          },
          { status: 422 },
        ),
      ),
    );
    const error = await apiRequest("/form", { method: "POST", json: {} }).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 422, message: "L'adresse doit être une URL http(s) valide." });
  });
});
