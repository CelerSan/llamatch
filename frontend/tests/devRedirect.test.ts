import { describe, expect, it } from "vitest";
import { hostOf, localhostRedirect } from "../devRedirect.ts";

describe("localhost redirect", () => {
  it("sends 127.0.0.1 and [::1] to localhost, keeping port and path", () => {
    expect(localhostRedirect("127.0.0.1:5173", "/docs?x=1", "https")).toBe(
      "https://localhost:5173/docs?x=1",
    );
    expect(localhostRedirect("[::1]:5173", "/", "https")).toBe("https://localhost:5173/");
    expect(localhostRedirect("127.0.0.1", "/", "http")).toBe("http://localhost/");
  });

  it("leaves every other address untouched (other devices, localhost itself)", () => {
    for (const host of [
      "localhost:5173",
      "192.168.1.70:5173",
      "NeoCreate:5173",
      "neocreate.local:5173",
      "127.0.0.10:5173",
      "10.127.0.0.1:5173",
      undefined,
    ]) {
      expect(localhostRedirect(host, "/", "https")).toBeNull();
    }
  });
});

describe("hostOf", () => {
  it("reads Host (HTTP/1.1) or :authority (HTTP/2, used with HTTPS)", () => {
    expect(hostOf({ host: "127.0.0.1:5173" })).toBe("127.0.0.1:5173");
    expect(hostOf({ ":authority": "127.0.0.1:5173" })).toBe("127.0.0.1:5173");
    expect(hostOf({})).toBeUndefined();
  });
});
