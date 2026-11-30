import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

import { DEFAULT_PHONE, PhoneInput } from "./PhoneInput";

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

it("hydrates cleanly when the server names countries differently, then lists every country", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const el = <PhoneInput value={DEFAULT_PHONE} onChange={() => {}} />;
  const browserName = Intl.DisplayNames.prototype.of;

  // The server's names: everything but the default country differs.
  const of = vi.spyOn(Intl.DisplayNames.prototype, "of")
    .mockImplementation(function (this: Intl.DisplayNames, code: string) {
      return code === "IN" ? "India" : `Server ${code}`;
    });
  const html = renderToString(el);
  of.mockImplementation(function (this: Intl.DisplayNames, code: string) { return browserName.call(this, code); });

  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  const onRecoverableError = vi.fn();
  let app: ReturnType<typeof hydrateRoot>;
  await act(async () => { app = hydrateRoot(root, el, { onRecoverableError }); });

  expect(onRecoverableError).not.toHaveBeenCalled();
  const select = root.querySelector("select")!;
  expect(select.value).toBe("IN");
  expect(select.options.length).toBeGreaterThan(200);
  expect(select.textContent).not.toContain("Server");
  await act(async () => app.unmount());
});
