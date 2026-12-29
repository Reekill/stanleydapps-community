export async function setup(page) {
  await page.addInitScript(() => {
    let vault = { rev: 0, payload: null };
    window.__TAURI_INTERNALS__ = {
      invoke: async (op, { action, body, changes } = {}) => {
        if (op === "ui_preferences") return changes;
        if (action === "s3-list")
          return {
            backend: "S3",
            files: [{ id: "a", name: "readme.md", size: 5, at: Date.now() }],
          };
        if (action === "s3-get") return btoa("hello");
        if (action === "s3-delete") window.deleted = true;
        if (action === "gateway" && body.confirmed)
          window.confirmed = body.action;
        if (action?.startsWith("report/"))
          await new Promise((r) => setTimeout(r, 550));
        if (action === "current-origin") return "";
        if (action === "services")
          return [
            {
              id: "s",
              name: "Catalog API",
              host: "edge-01",
              state: "Healthy",
              demo: 0,
              paused: 0,
              url: "https://example.invalid/health",
              samples: Array.from({ length: 60 }, (_, i) => ({
                at: Date.now() - (60 - i) * 60000,
                status: "http:200",
                ms: 56,
              })),
              project: "g",
              seconds: 60,
              timeout: 8,
            },
          ];
        if (action === "projects") return [{ id: "g", name: "Store" }];
        if (action === "sequences")
          return [
            {
              id: "seq",
              name: "Update",
              service: "s",
              step: -1,
              steps: ["Review", "Verify"],
              since: Date.now(),
              expiresAt: Date.now() + 900000,
            },
          ];
        if (action?.startsWith("report/"))
          return {
            checks: { total: 10, failed: 0, last: Date.now() },
            work: [],
          };
        if (action === "vault") {
          if (body?.payload)
            vault = { rev: vault.rev + 1, payload: body.payload };
          return vault;
        }
        if (action === "gateway")
          return {
            title: "Example",
            sandbox: true,
            items: [{ label: "Inbox", detail: "QA", preview: "Hello" }],
            actions: [{ label: "QA", key: "test" }],
          };
        return [];
      },
    };
  });
}
