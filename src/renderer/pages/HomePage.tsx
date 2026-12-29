// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useMemo, useState } from 'react';
import { Play, RefreshCw, Terminal, Gamepad2, X, Square } from 'lucide-react';
import { useProfileStore } from '@stores/profile-store';
import { useAuthStore } from '@stores/auth-store';
import { useNewsStore } from '@stores/news-store';
import { useGameStore } from '@stores/game-store';
import { useSettingsStore } from '@stores/settings-store';
import { Button } from '@components/ui/Button';
import { Banner } from '@components/ui/Banner';
import { GameFailureNotice } from '@components/GameFailureNotice';
import { LiveConsole } from '@components/LiveConsole';
import { NewsStrip } from '@components/NewsStrip';
import { ProfileAvatar } from '@components/ProfileAvatar';
import { CrashReporter } from '@components/CrashReporter';
import { ArticleReader, type Article } from '@components/ArticleReader';
import { announcementsShown } from '@components/announcement-queue';
import { ForgeBackdrop } from '@components/layout/ForgeBackdrop';
import { useLocale, useT } from '@renderer/i18n';
import { inLanguage } from '@shared/feed-language';
import { loaderLabel } from '@shared/labels';
import type { Profile } from '@shared/ipc-types';
import { useUpdaterStore } from '@stores/updater-store';

/** Feed dates are ISO strings from a file someone hand-edits; show what parses. */
function formatDate(iso: string, locale: string): string | undefined {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? undefined : date.toLocaleDateString(locale);
}

/** How long the refresh icon turns at the least; see `handleRefreshNews`. */
const REFRESH_SPIN_MS = 600;

function formatTime(timestamp: number, locale: string): string {
  return new Date(timestamp).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

/** The announcements of the feed, over everything else on the page. */
function Announcements({ onRead }: { onRead: (article: Article) => void }) {
  const locale = useLocale();
  const feedAnnouncements = useNewsStore((s) => s.announcements);
  const dismissedIds = useNewsStore((s) => s.dismissedIds);
  const dismiss = useNewsStore((s) => s.dismiss);
  const announcements = useMemo(
    () => feedAnnouncements.map((item) => inLanguage(item, locale)),
    [feedAnnouncements, locale],
  );

  // Only one with something more to say is clickable — a banner that opens a
  // dialog repeating its own single sentence teaches people the click is not
  // worth making.
  return announcementsShown(announcements, dismissedIds).map((announcement) => (
    // Everywhere else a banner sits on a page background; here it sits on
    // the backdrop, and its own `/10` tint is far too thin to be a surface
    // — over the Nether scene the text came out at 1.7:1. The wrapper is
    // the surface, so the tint has something known to be a tint *of*.
    <div key={announcement.id} className="rounded-lg bg-rf-bg">
      <Banner
        type={announcement.type}
        dismissible={announcement.dismissible}
        onDismiss={() => dismiss(announcement.id)}
      >
        {announcement.body || announcement.url ? (
          <button
            onClick={() =>
              onRead({
                title: announcement.title ?? announcement.message,
                subtitle: announcement.title ? announcement.message : undefined,
                body: announcement.body,
                excerpt: announcement.message,
                url: announcement.url,
              })
            }
            className="text-left underline decoration-current/40 underline-offset-2 hover:decoration-current"
          >
            {announcement.message}
          </button>
        ) : (
          announcement.message
        )}
      </Banner>
    </div>
  ));
}

/** Who the game would be started for. */
function AccountLine() {
  const t = useT();
  const activeAccount = useAuthStore((s) => s.accounts.find((a) => a.id === s.activeAccountId));
  const accountsLoaded = useAuthStore((s) => s.loaded);

  return (
    <div className="text-center">
      {activeAccount ? (
        <p className="text-sm text-rf-text-secondary">
          {t('home.signedInAs')}{' '}
          <span className="font-medium text-rf-text">{activeAccount.username}</span>
          {/* The union member itself was being printed here, so the line read
              "Zalogowano jako Nick (microsoft)" — an internal identifier, lowercase
              and untranslated, in the middle of a Polish sentence. */}
          <span className="ml-1 text-rf-text-muted">
            (
            {t(
              activeAccount.type === 'microsoft' ? 'home.accountMicrosoft' : 'home.accountOffline',
            )}
            )
          </span>
        </p>
      ) : (
        // Only once the accounts have been read. Until then nobody knows,
        // and a warning about an answer still on its way is a false alarm
        // at every start.
        accountsLoaded && <p className="text-sm text-rf-warning">{t('home.notSignedIn')}</p>
      )}
    </div>
  );
}

function ProfileSelector({ selectedProfile }: { selectedProfile: Profile | undefined }) {
  const t = useT();
  const profiles = useProfileStore((s) => s.profiles);
  const profilesLoaded = useProfileStore((s) => s.loaded);
  const selectedId = useProfileStore((s) => s.selectedProfileId);
  const selectProfile = useProfileStore((s) => s.select);

  return profiles.length > 0 ? (
    <div className="flex items-center gap-3">
      {selectedProfile && <ProfileAvatar profile={selectedProfile} size={40} />}
      <select
        aria-label={t('home.profile')}
        value={selectedId ?? ''}
        onChange={(e) => selectProfile(e.target.value)}
        className="rounded-lg border border-rf-border bg-rf-surface px-4 py-2 text-sm text-rf-text outline-none focus:border-rf-accent-text min-w-[200px]"
      >
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} — MC {p.minecraftVersion}
          </option>
        ))}
      </select>
    </div>
  ) : (
    // Not said until the list has been read: "no profiles" about a list
    // that is still on its way is the wrong thing to open on.
    <p className="text-sm text-rf-text-muted">
      {t(profilesLoaded ? 'home.noProfiles' : 'profiles.loading')}
    </p>
  );
}

/** What the last game of this profile left behind, when it crashed. */
function CrashCard({ profile }: { profile: Profile }) {
  const crashInfo = useGameStore((s) => s.getCrashInfo(profile.id));
  const clearCrash = useGameStore((s) => s.clearCrash);
  if (!crashInfo?.crashed) return null;
  return (
    <div className="w-full max-w-lg">
      <CrashReporter
        crashInfo={crashInfo}
        profile={profile}
        onDismiss={() => clearCrash(profile.id)}
      />
    </div>
  );
}

/** Whether pressing Play installs the waiting launcher update instead of starting the game. */
const useUpdateFirst = (): boolean =>
  useUpdaterStore((s) => Boolean(s.available) && !s.postponed && s.stage !== 'failed');

// Selected as values, not as functions that work them out. A selector that
// hands back a function hands back the same one every time, so it never
// changes and never re-renders: closing the game left the button reading
// "Running" until some unrelated state (opening the console, say) forced a
// render.
const useRunning = (profileId: string | null): boolean =>
  useGameStore((s) => (profileId ? s.running.has(profileId) : false));
const usePreparing = (profileId: string | null): boolean =>
  useGameStore((s) => (profileId ? s.preparing.has(profileId) : false));

interface GameControlProps {
  /** The profile that is selected, which need not be on the list. */
  selectedId: string | null;
}

function PlayButton({
  selectedId,
  selectedProfile,
}: GameControlProps & { selectedProfile: Profile | undefined }) {
  const t = useT();
  const signedIn = useAuthStore((s) => s.accounts.some((a) => a.id === s.activeAccountId));
  const runningNow = useRunning(selectedId);
  const preparingNow = usePreparing(selectedId);
  const launch = useGameStore((s) => s.launch);
  const updateFirst = useUpdateFirst();
  const updateStage = useUpdaterStore((s) => s.stage);
  const downloadUpdate = useUpdaterStore((s) => s.download);
  const installUpdate = useUpdaterStore((s) => s.install);
  const busyNow = runningNow || preparingNow;

  const handleLaunch = async () => {
    if (!selectedId || !selectedProfile || busyNow) return;

    // A waiting launcher update is installed before the game starts, because a
    // launcher that is about to replace itself should not first spend minutes
    // downloading assets and then restart out from under a running game.
    //
    // Only a *known* update does this, and only until the player says "later":
    // that used to hide the notification and change nothing here, so the next
    // press of Play restarted the launcher all the same. The state comes from
    // the startup check's events, so a click never waits on the network — and a
    // failed or never-completed check leaves `available` null and play proceeds.
    if (updateFirst) {
      const ready = await downloadUpdate();
      // Quits and relaunches into the new version — unless it could not, or the
      // download was cancelled, and neither is a reason to be unable to play.
      if (ready && (await installUpdate())) return;
    }

    await launch(selectedId);
  };

  return (
    <Button
      variant="primary"
      size="lg"
      // Spinner only while preparing. Once the game is up nothing is
      // pending, so a spinning ring would be lying about ongoing work.
      icon={preparingNow ? undefined : runningNow ? <Gamepad2 size={18} /> : <Play size={18} />}
      loading={preparingNow}
      disabled={!selectedProfile || !signedIn || busyNow}
      onClick={() => void handleLaunch()}
      className={`px-12 py-3 text-base font-display font-bold tracking-wider uppercase ${
        busyNow ? '' : 'animate-pulse-glow'
      }`}
    >
      {updateStage === 'downloading'
        ? t('home.updatingLauncher')
        : preparingNow
          ? t('home.preparing')
          : runningNow
            ? t('home.running')
            : t('home.play')}
    </Button>
  );
}

/** The way out of a launch that is being prepared, or of a game that is up. */
function StopButton({ selectedId }: GameControlProps) {
  const t = useT();
  const runningNow = useRunning(selectedId);
  const preparingNow = usePreparing(selectedId);
  const cancellingNow = useGameStore((s) => (selectedId ? s.cancelling.has(selectedId) : false));
  const stoppingNow = useGameStore((s) => (selectedId ? s.stopping.has(selectedId) : false));
  const cancelLaunch = useGameStore((s) => s.cancelLaunch);
  const stop = useGameStore((s) => s.stop);
  if (!selectedId) return null;

  return (
    <>
      {/* Only while preparing: once the game is up there is no download to
          stop. It keeps turning until the launch has actually let go, which
          is the moment Play can be pressed again. */}
      {preparingNow && (
        <Button
          variant="ghost"
          size="sm"
          icon={<X size={14} />}
          loading={cancellingNow}
          onClick={() => void cancelLaunch(selectedId)}
        >
          {cancellingNow ? t('home.cancelling') : t('home.cancelLaunch')}
        </Button>
      )}

      {/* And once it is up, the other half of the same offer. */}
      {runningNow && !preparingNow && (
        <Button
          variant="ghost"
          size="sm"
          icon={<Square size={14} />}
          loading={stoppingNow}
          onClick={() => void stop(selectedId)}
        >
          {stoppingNow ? t('home.stopping') : t('home.stopGame')}
        </Button>
      )}
    </>
  );
}

/** What a waiting launcher update has to do with the button above. */
function UpdateNote() {
  const t = useT();
  const pendingUpdate = useUpdaterStore((s) => s.available);
  const updateStage = useUpdaterStore((s) => s.stage);
  const postponeUpdate = useUpdaterStore((s) => s.postpone);
  const updateFirst = useUpdateFirst();

  return (
    <>
      {/* Say it before the click, not after the restart. Someone who presses
          Play and gets a relaunching launcher deserves to have been told. */}
      {pendingUpdate && updateFirst && (
        <p className="max-w-md text-center text-xs text-rf-accent-text">
          {t('home.updateBeforePlay', { version: pendingUpdate.version })}{' '}
          <button onClick={postponeUpdate} className="underline hover:text-rf-text">
            {t('home.updateNotNow')}
          </button>
        </p>
      )}
      {updateStage === 'failed' && (
        <p className="text-xs text-rf-text-muted">
          {t('home.updateFailedPlayAnyway')}{' '}
          <button onClick={postponeUpdate} className="underline hover:text-rf-text">
            {t('common.dismiss')}
          </button>
        </p>
      )}
    </>
  );
}

/** The loader and the memory the selected profile starts with. */
function ProfileSummary({ profile }: { profile: Profile }) {
  const t = useT();
  return (
    <p className="text-xs text-rf-text-muted">
      {profile.modLoader !== 'vanilla'
        ? `${loaderLabel(profile.modLoader)} ${profile.modLoaderVersion ?? ''}`
        : 'Vanilla'}{' '}
      • {t('home.ram', { mb: profile.allocatedRamMb })}
    </p>
  );
}

/** The game's console and the button that opens it, where the settings offer one. */
function ConsolePanel({ profileId }: { profileId: string }) {
  const t = useT();
  const offered = useSettingsStore((s) => s.settings?.showLiveConsole);
  const runningNow = useRunning(profileId);
  const isConsoleVisible = useGameStore((s) => s.isConsoleVisible(profileId));
  const toggleConsole = useGameStore((s) => s.toggleConsole);
  if (!offered) return null;

  return (
    <>
      {/* Deliberately outlives the game: gated on `runningNow` alone it
          vanished the instant the game exited and left an open console that
          only its own ✕ could dismiss. The log is worth keeping after an exit
          — that is when it explains something — so the console stays, and the
          button that closes it stays with it. */}
      {(runningNow || isConsoleVisible) && (
        <Button
          variant="ghost"
          size="sm"
          icon={<Terminal size={14} />}
          onClick={() => toggleConsole(profileId, !isConsoleVisible)}
        >
          {isConsoleVisible ? t('home.hideConsole') : t('home.showConsole')}
        </Button>
      )}

      {isConsoleVisible && (
        <div className="w-full max-w-2xl">
          {/* One for each profile. The same one, told another profile, went on
              showing what the game of the first had printed. */}
          <LiveConsole
            key={profileId}
            profileId={profileId}
            onClose={() => toggleConsole(profileId, false)}
          />
        </div>
      )}
    </>
  );
}

function NewsSection({ onRead }: { onRead: (article: Article) => void }) {
  const t = useT();
  const locale = useLocale();
  const feedNews = useNewsStore((s) => s.news);
  const refreshNews = useNewsStore((s) => s.refresh);
  const feedError = useNewsStore((s) => s.newsFailed || s.announcementsFailed);
  const newsLoading = useNewsStore((s) => s.loading);
  const lastRefresh = useNewsStore((s) => s.lastRefresh);
  /** Outlives the fetch itself, so a refresh that answers instantly is still seen to turn. */
  const [refreshSpinning, setRefreshSpinning] = useState(false);
  const news = useMemo(() => feedNews.map((item) => inLanguage(item, locale)), [feedNews, locale]);

  /**
   * Refresh both feeds, visibly.
   *
   * The feed usually has not moved, so the cards do not change — and a button
   * that changes nothing reads as a button that did nothing. The icon turns for
   * at least `REFRESH_SPIN_MS` because a warm connection answers faster than an
   * eye catches, and the line beside it then says how the attempt ended.
   */
  const handleRefreshNews = async () => {
    if (refreshSpinning) return;
    setRefreshSpinning(true);
    const started = Date.now();
    try {
      await refreshNews();
    } finally {
      const rest = REFRESH_SPIN_MS - (Date.now() - started);
      if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
      setRefreshSpinning(false);
    }
  };

  const refreshing = newsLoading || refreshSpinning;
  // A failed refresh is reported by the warning under the heading, which stays
  // until a later attempt works; this line only ever reports one that did.
  const refreshNote = refreshing
    ? t('home.newsRefreshing')
    : lastRefresh && !feedError
      ? lastRefresh.added > 0
        ? t.plural('home.newsRefreshedNew', lastRefresh.added, {
            time: formatTime(lastRefresh.at, locale),
          })
        : t('home.newsRefreshedSame', { time: formatTime(lastRefresh.at, locale) })
      : null;

  return (
    <div className="shrink-0">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-display font-semibold text-rf-text-secondary uppercase tracking-wider">
          {t('home.news')}
        </h2>
        <div className="flex items-center gap-2">
          {/* `role="status"` so the outcome is announced, not only drawn. */}
          <span role="status" className="text-xs text-rf-text-muted">
            {refreshNote}
          </span>
          <button
            onClick={() => void handleRefreshNews()}
            disabled={refreshing}
            aria-label={t('home.refreshNews')}
            title={t('home.refreshNews')}
            className="text-rf-text-muted hover:text-rf-text-secondary disabled:cursor-default"
          >
            <RefreshCw size={14} className={refreshing ? 'motion-safe:animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* A feed that cannot be reached says so. Left silent, a dead or
          mistyped URL is indistinguishable from a quiet week — the entries
          below simply stop being current and nothing marks the moment. */}
      {feedError && (
        <p className="mb-2 text-xs text-rf-warning">
          {news.length > 0 ? t('home.newsStale') : t('home.newsUnavailable')}
        </p>
      )}

      <NewsStrip
        items={news}
        onOpen={(item) =>
          onRead({
            title: item.title,
            subtitle: formatDate(item.publishedAt, locale),
            body: item.body,
            excerpt: item.excerpt,
            url: item.url,
          })
        }
      />
    </div>
  );
}

export function HomePage() {
  const selectedId = useProfileStore((s) => s.selectedProfileId);
  const selectedProfile = useProfileStore((s) => s.profiles.find((p) => p.id === selectedId));
  /** The news item or announcement currently open in the reader. */
  const [reading, setReading] = useState<Article | null>(null);

  return (
    // `isolate` is load-bearing: without it this container is no stacking
    // context (position alone doesn't make one), so the backdrop's -z-10
    // resolves against the root context and paints UNDER the app shell's
    // opaque `bg-rf-bg` — i.e. invisibly.
    <div className="relative isolate flex h-full flex-col gap-4 p-6 overflow-y-auto">
      <ForgeBackdrop />

      <Announcements onRead={setReading} />
      {reading && <ArticleReader article={reading} onClose={() => setReading(null)} />}

      {/* Main launch area */}
      <div className="relative flex flex-1 flex-col items-center justify-center gap-6">
        {/* The only text in the app with artwork behind it rather than a
            surface, and the artwork is four scenes on a 45-second rotation —
            pale overworld, lava, cave, workshop — so there is no such thing as
            "the" background colour here to check a token against. Measured on
            the light theme's overworld, the loader/RAM line came out at 3.0:1.
            This pool of `--rf-bg` is what the column is read against instead;
            `-z-[5]` puts it over the backdrop's own -z-10 and under every
            sibling in normal flow. */}
        <div aria-hidden className="rf-launch-scrim pointer-events-none absolute inset-0 -z-[5]" />

        <AccountLine />
        <ProfileSelector selectedProfile={selectedProfile} />
        {selectedProfile && <CrashCard profile={selectedProfile} />}
        <PlayButton selectedId={selectedId} selectedProfile={selectedProfile} />
        <StopButton selectedId={selectedId} />
        <UpdateNote />
        {selectedId && <GameFailureNotice profileId={selectedId} />}
        {selectedProfile && <ProfileSummary profile={selectedProfile} />}
        {selectedId && <ConsolePanel profileId={selectedId} />}
      </div>

      <NewsSection onRead={setReading} />
    </div>
  );
}
