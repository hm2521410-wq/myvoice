const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const originalLoad = Module._load;
const modulePath = require.resolve("../../src/updater.js");

for (const platform of ["win32", "darwin", "linux"]) {
  for (const mode of ["production", "development"]) {
    test(`fork never contacts updater on ${platform}/${mode}`, async (t) => {
      const oldPlatform = process.platform,
        oldMode = process.env.NODE_ENV;
      Object.defineProperty(process, "platform", { value: platform, configurable: true });
      process.env.NODE_ENV = mode;
      t.after(() => {
        Module._load = originalLoad;
        delete require.cache[modulePath];
        Object.defineProperty(process, "platform", { value: oldPlatform, configurable: true });
        if (oldMode === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = oldMode;
      });
      t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
      const autoUpdater = new Proxy(
        {},
        {
          get(target, key) {
            if (key in target) return target[key];
            return () => assert.fail(`updater must not call ${String(key)}`);
          },
        }
      );
      Module._load = function (request, parent, isMain) {
        if (request === "electron-updater") return { autoUpdater };
        if (request === "electron") return { app: { getVersion: () => "1.10.3" } };
        return originalLoad.call(this, request, parent, isMain);
      };
      delete require.cache[modulePath];
      const manager = new (require(modulePath))();
      assert.equal(autoUpdater.autoDownload, false);
      assert.equal(autoUpdater.autoInstallOnAppQuit, false);
      manager.setAutoUpdatesEnabled(true);
      assert.equal(manager.autoUpdatesEnabled, false);
      manager.checkForUpdatesOnStartup();
      manager._autoCheckForUpdates("Manual regression probe");
      t.mock.timers.tick(4 * 60 * 60 * 1000 + 3000);
      assert.equal((await manager.checkForUpdates()).updateAvailable, false);
      manager.updateAvailable = manager.updateDownloaded = true;
      manager._autoDownloadIfEnabled();
      assert.equal((await manager.downloadUpdate()).success, false);
      assert.equal((await manager.installUpdate()).success, false);
      assert.equal(manager.hasStagedUpdate(), false);
      assert.equal((await manager.getUpdateStatus()).isSupported, false);
      assert.deepEqual(await manager.getAppVersion(), { version: "1.10.3" });
      manager.deferInstallOnQuit();
      manager.cleanup();
    });
  }
}

test("builder contains no upstream publish target", () => {
  assert.equal(require("../../electron-builder.json").publish, null);
});
