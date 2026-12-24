import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
import Login from "./page";

afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); push.mockReset(); });

describe("login form", () => {
  it("validates credentials before calling the backend", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    render(<Login/>);
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByText("Enter a valid email address")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it("saves the real token response and follows the safe next route", async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ accessToken: "access", refreshToken: "refresh" }) });
    vi.stubGlobal("fetch", request);
    window.history.replaceState({}, "", "/login?next=%2Forders");
    render(<Login/>);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "person@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret123" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/orders"));
    expect(sessionStorage.getItem("twiggy_access")).toBe("access");
    expect(request).toHaveBeenCalledWith(expect.stringMatching(/\/api\/auth\/login$/), expect.objectContaining({ method: "POST" }));
  });

  it("falls back to the sessionStorage return URL for a group link", async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ accessToken: "access", refreshToken: "refresh" }) });
    vi.stubGlobal("fetch", request);
    sessionStorage.setItem("twiggy_auth_next", "/group/group-token");
    window.history.replaceState({}, "", "/login");
    render(<Login/>);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "friend@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret123" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/group/group-token"));
    expect(sessionStorage.getItem("twiggy_auth_next")).toBeNull();
  });
});
