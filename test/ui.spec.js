import { test, expect } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesk } from "../src/server.js";
test("operator workflow", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "community-ui-"));
  const server = createDesk(dir);
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const url = "http://127.0.0.1:" + server.address().port;
    const owner = readFileSync(join(dir, "owner.key"), "utf8");
    const errors = [];
    page.on("pageerror", (e) => {
      console.error(e.message);
      errors.push(e);
    });
    const click = (name) =>
      page
        .getByRole("button", { name, exact: true })
        .first()
        .click({ timeout: 5000 });
    const shot = async (name) => {
      if (process.env.SHOTS) {
        mkdirSync("docs/screens", { recursive: true });
        await page.mouse.move(2, 2);
        await page.screenshot({
          path: "docs/screens/" + name + ".png",
          fullPage: true,
        });
      }
    };
    await page.goto(url);
    await page.locator("[name=owner]").fill(owner);
    await click("Open dashboard");
    await click("Load examples");
    await expect(page.locator("button.service")).toHaveCount(4);
    await shot("overview");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("body")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
    await shot("mobile");
    await page.setViewportSize({ width: 1440, height: 960 });
    await click("Stanley Assist");
    await expect(page.locator("dialog pre")).not.toContainText("store-east");
    await click("Close");
    await click("VPS");
    await expect(page.locator("meter")).toHaveCount(8);
    await shot("vps");
    await click("Add service");
    await page.fill("[name=name]", "Payment gateway");
    await page.fill("[name=host]", "edge-west");
    await click("Create connector");
    const writer = await page.locator("dialog pre").first().textContent();
    await click("Close");
    await click("Sequences");
    await click("New sequence");
    await page.fill("[name=name]", "Verify a maintenance release");
    await page.fill(
      "[name=steps]",
      "Confirm a recent backup is available\nReview the deployment and check logs\nVerify checkout on the test account",
    );
    await page.locator("select[name=ttlMinutes]").selectOption("15");
    await click("Save sequence");
    await expect(page.getByText(/Temporary · Auto-delete/)).toBeVisible();
    await click("Lifetime");
    await page.locator("select[name=ttlMinutes]").selectOption("0");
    await click("Save lifetime");
    await expect(page.getByText(/Temporary · Auto-delete/)).toHaveCount(0);
    await click("Start checklist");
    await click("Mark step complete");
    await expect(page.locator("li.now")).toHaveText(
      "Review the deployment and check logs",
    );
    await shot("sequences");
    await click("Mark step complete");
    await click("Mark step complete");
    await click("Verify latest check");
    await expect(page.locator("#toast")).toContainText("successful check");
    const res = await page.request.post(url + "/api/observe", {
      data: { status: "http:200", ms: 38 },
      headers: { authorization: "Bearer " + writer },
    });
    expect(res.ok()).toBeTruthy();
    await click("Verify latest check");
    await expect(page.locator("ol+div")).toContainText("Start checklist");
    await click("Secrets");
    await click("Open vault");
    const phrase = "sample passphrase for test";
    await page.fill("[name=pass]", phrase);
    await page.fill("[name=confirm]", phrase);
    await click("Save passphrase");
    for (const label of [
      "Deployment credentials",
      "Staging API",
      "Storage access",
    ]) {
      await click("Add secret");
      await page.fill("[name=name]", label);
      await page.fill("[name=value]", "Synthetic value");
      await click("Save secret");
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    await page.waitForTimeout(3900);
    await shot("secrets");
    const snapshot = await (
      await page.request.get(url + "/api/export", {
        headers: { authorization: "Bearer " + owner },
      })
    ).text();
    expect(snapshot).not.toContain("Synthetic value");
    expect(snapshot).not.toContain(phrase);
    await click("Change passphrase");
    await page.fill("[name=pass]", phrase + " rotated");
    await page.fill("[name=confirm]", phrase + " rotated");
    await click("Save passphrase");
    await expect(page.locator("dialog")).not.toBeVisible();
    await click("Lock");
    await click("Open vault");
    await page.fill("[name=pass]", phrase);
    await click("Unlock");
    await expect(page.locator("dialog [role=alert]")).toContainText(
      "Incorrect",
    );
    await page.fill("[name=pass]", phrase + " rotated");
    await click("Unlock");
    await click("View / edit");
    expect(await page.locator("input[name=value]").inputValue()).toBe(
      "Synthetic value",
    );
    await click("Close");
    await click("Overview");
    await click("Log work");
    await page.fill("[name=note]", "Manual check");
    await click("Save note");
    await click("Report");
    await expect(page.locator("#draft")).toHaveValue(/Manual check/);
    await page.fill("#draft", "Revised maintenance summary");
    await click("Save to Files");
    await expect(page.locator("#toast")).toContainText("Saved");
    await expect(page.locator("#draft")).toHaveValue(
      "Revised maintenance summary",
    );
    await page.selectOption("#period", "30");
    await expect(page.locator("#draft")).toHaveValue(/last 30 days/);
    await page.selectOption("#period", "7");
    await expect(page.locator("#draft")).toHaveValue(
      "Revised maintenance summary",
    );
    await click("Files");
    await expect(page.locator(".panel")).toContainText("service-report.txt");
    await click("Delete");
    await click("Confirm");
    await click("Settings");
    await click("Sign out");
    await expect(page.locator("[name=owner]")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
