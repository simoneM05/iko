import { beforeEach, describe, expect, it, vi } from "vitest";

const heard = vi.hoisted(() => ({ listeners: new Set<(event: { payload: unknown }) => void>() }));
vi.mock("@thock/ipc/transport", async (original) => ({
  ...(await original<object>()),
  listen: vi.fn(async (_name: string, on: (event: { payload: unknown }) => void) => {
    heard.listeners.add(on);
    return () => heard.listeners.delete(on);
  }),
}));

import { ipc } from "@thock/ipc/ipc";
import { useCloning } from "./cloning";

const shop = { url: "https://github.com/acme/shop", name: "shop", from: "github.com/acme" };
const say = (id: string, percent: number) => heard.listeners.forEach((on) => on({ payload: { id, percent } }));
const all = () => useCloning.getState().all;

describe("copying a repository", () => {
  let end: { resolve: (path: string) => void; reject: (error: unknown) => void };
  const clone = vi.spyOn(ipc, "cloneProject");
  const cancel = vi.spyOn(ipc, "cancelCloneProject");
  beforeEach(() => {
    heard.listeners.clear();
    useCloning.setState({ all: [], folder: "~/Projects" });
    clone.mockReset().mockImplementation(() => new Promise((resolve, reject) => (end = { resolve, reject })));
    cancel.mockReset().mockResolvedValue(true);
  });

  it("says how far it is, then opens the folder once", async () => {
    const done = vi.fn();
    const ended = useCloning.getState().start(shop, done);
    await vi.waitFor(() => expect(clone).toHaveBeenCalledWith(all()[0].id, shop.url, "~/Projects", "shop"));
    say("another", 90);
    expect(all()[0].percent).toBe(0);
    say(all()[0].id, 40);
    expect(all()[0].percent).toBe(40);
    end.resolve("/home/me/Projects/shop");
    await ended;
    expect(done.mock.calls).toEqual([["/home/me/Projects/shop"]]);
    expect(all()).toEqual([]);
    expect(heard.listeners.size).toBe(0);
  });

  it("stays, with its reason, when it fails; taking it away cancels nothing", async () => {
    const done = vi.fn();
    const ended = useCloning.getState().start(shop, done);
    await vi.waitFor(() => expect(clone).toHaveBeenCalled());
    end.reject("no route to host");
    await ended;
    expect(all()[0].error).toContain("no route to host");
    expect(done).not.toHaveBeenCalled();
    useCloning.getState().drop(all()[0].id);
    expect(all()).toEqual([]);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("stopped by the user, opens nothing and leaves no row, however it ends", async () => {
    for (const how of ["resolve", "reject"] as const) {
      const done = vi.fn();
      clone.mockClear();
      const ended = useCloning.getState().start(shop, done);
      await vi.waitFor(() => expect(clone).toHaveBeenCalled());
      const { id } = all()[0];
      useCloning.getState().drop(id);
      expect(cancel).toHaveBeenLastCalledWith(id);
      end[how]("late");
      await ended;
      expect(done).not.toHaveBeenCalled();
      expect(all()).toEqual([]);
    }
  });
});
