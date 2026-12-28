// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { app, BrowserWindow, Menu, session } from 'electron';
import { initLogger, log } from './logger';
import { establishAppHome, homeRefused, refuseHome, settleData } from './home';
import type { AppHome } from '../core/config/app-home';
import { createMainWindow, getMainWindow } from './window';
import {
  installContentSecurityPolicy,
  installPermissionPolicy,
  refuseRemoteDebugging,
} from './security';
import { holdHandlersUntil, registerAllIpcHandlers } from './ipc-handlers';
import { loadSettings } from '../core/config/settings-manager';
import { ensureDataDirectories } from './init';
import { applyProxySettings, proxyCredentialsFor } from '../core/net/proxy';
import { initUpdater, checkForUpdatesAtStart } from '../core/updater/launcher-updater';
import { checkAllProfilesForPackUpdates } from '../core/mods/mod-sync';

/**
 * Catch what nothing else was going to catch.
 *
 * Without these, an exception thrown from an event handler — rather than from
 * inside an `await` chain somebody wrapped — ends the main process on the spot:
 * no log line, no crash report, the window simply gone. The launcher writes a
 * careful crash report when *Minecraft* dies and had nothing at all to say about
 * its own death.
 *
 * Logged and survived rather than logged and quit. Node's default is to exit,
 * and that default suits a server, where a process in an unknown state should be
 * replaced by a fresh one. Here there is nothing to replace it with and no
 * supervisor to do it: the realistic faults are a write that failed on a full
 * disk or a socket that answered with nonsense, and the honest response to those
 * is to say so in the log and let the player keep the window they had. The log
 * is the record; a fault that has genuinely broken the process will show up
 * again immediately and be recorded again.
 */
function registerCrashHandlers(): void {
  process.on('uncaughtException', (err) => {
    log.error('Uncaught exception in the main process:', err);
  });

  process.on('unhandledRejection', (reason) => {
    log.error('Unhandled promise rejection in the main process:', reason);
  });

  app.on('render-process-gone', (_event, _contents, details) => {
    log.error(`Renderer process gone: ${details.reason} (exit code ${details.exitCode})`);
  });

  app.on('child-process-gone', (_event, details) => {
    log.error(
      `Child process gone: ${details.type} ${details.name ?? ''} — ${details.reason} ` +
        `(exit code ${details.exitCode})`,
    );
  });
}

/**
 * Everything the app does once it knows it is the only copy running.
 *
 * Behind the lock rather than beside it: `app.quit()` on the losing process
 * means it never becomes ready, so in practice `whenReady` never fires there —
 * but that is a race being relied on instead of a rule, and the window is now
 * created in the first tick of the handler, so losing the race would put a
 * second window on screen and take it away again.
 */
/** How long the page's requests wait for a start that has not finished. */
const STARTUP_PATIENCE_MS = 15_000;

/**
 * Make the data folders and put the proxy in place.
 *
 * Never rejects and never takes for ever: what waits on it is every request
 * the page makes, and a data folder on a drive that does not answer must leave
 * a launcher that says so rather than one that says nothing.
 */
async function startUp(): Promise<void> {
  const setup = (async () => {
    await ensureDataDirectories();
    await applyProxySettings(await loadSettings());
  })().catch((err: unknown) => log.error('Failed to initialize:', err));

  let timer: NodeJS.Timeout | undefined;
  const patience = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      log.warn(`Still starting after ${STARTUP_PATIENCE_MS / 1000} s — carrying on without it`);
      resolve();
    }, STARTUP_PATIENCE_MS);
  });
  await Promise.race([setup, patience]);
  clearTimeout(timer);
}

function registerAppLifecycle(home: AppHome): void {
  app.on('second-instance', () => {
    // The launcher's own window, not whichever one happens to be first: a
    // sign-in is a second BrowserWindow, and raising that instead would answer a
    // click on the desktop icon by focusing a Microsoft login page.
    const win = getMainWindow();
    if (win) {
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    initLogger();
    if (home.migratedFrom) log.info(`Renamed the home from ${home.migratedFrom}`);
    if (home.legacyInUse) {
      log.warn(`${home.legacyInUse} is in use, so it is the home for this session as it stands`);
    }

    // After the logger and before anything that can throw: these exist to write
    // to the log, so registering them earlier would only lose what they caught.
    registerCrashHandlers();

    // No spell checking. The launcher has a handful of one-line fields, and on
    // Linux the checker fetches a dictionary for the system's language from a
    // Google address the privacy page does not list — three megabytes, at every
    // first start, for a feature nobody asked for. Switching the checker off is
    // not enough: the dictionaries are loaded for whatever languages are set,
    // enabled or not, so the list is emptied too. Before the first window, which
    // is what starts that load; the Microsoft sign-in window shares this session.
    session.defaultSession.setSpellCheckerLanguages([]);
    session.defaultSession.setSpellCheckerEnabled(false);

    // A packaged launcher has no menu, and so none of the shortcuts Electron's
    // default one brings with it: reload, the developer tools, close-window.
    // Its window is frameless, so the menu was never seen — only its shortcuts
    // were live, and a reload in the middle of an install is nobody's intention.
    if (app.isPackaged) Menu.setApplicationMenu(null);

    // The window is opened before any of the setup below it. None of that setup
    // is slow — six mkdirs and a settings file — but all of it used to run with
    // nothing on screen, on top of the seconds Electron itself takes to boot on
    // a cold install. What the user saw was a desktop that did not react.
    //
    // CSP first regardless: it has to be installed before the very first
    // document, and handlers have to exist before the renderer can invoke one.
    installContentSecurityPolicy();
    installPermissionPolicy();
    registerAllIpcHandlers();

    // Before anything fetches. The handlers wait for this, so the page's first
    // requests cannot be on their way before the proxy is in place.
    const started = startUp();
    holdHandlersUntil(started);
    createMainWindow();
    await started;

    initUpdater();
    void checkForUpdatesAtStart();
    // The launcher's own update check has a counterpart for the packs profiles
    // follow. Both are fire-and-forget: neither should hold up the window.
    void checkAllProfilesForPackUpdates();

    log.info('Raven Forge Launcher ready.');
  });

  // A proxy that wants a name and a password asks Chromium, and Chromium asks
  // here. Only the proxy from Settings is answered, with what its address says.
  app.on('login', (event, _contents, _details, authInfo, callback) => {
    if (!authInfo.isProxy) return;
    const credentials = proxyCredentialsFor(authInfo.host, authInfo.port);
    if (!credentials) return;
    event.preventDefault();
    callback(credentials.username, credentials.password);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
}

// Ahead of everything, in the turn the script starts in: by the end of it the
// browser has read its command line.
refuseRemoteDebugging();

// Where the launcher lives is settled next: the single-instance lock below is
// kept in that directory, so it has to be the right one by the time it is asked
// for.
const home = establishAppHome();

// Prevent multiple instances — where the lock can be made at all.
if (homeRefused(home)) {
  refuseHome(home);
} else if (app.requestSingleInstanceLock()) {
  settleData(home);
  registerAppLifecycle(home);
} else {
  app.quit();
}
