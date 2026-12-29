// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Copy,
  X,
  Edit3,
  Download,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Package,
} from 'lucide-react';
import { useProfileStore } from '@stores/profile-store';
import { useAuthStore } from '@stores/auth-store';
import { useGameStore } from '@stores/game-store';
import { Button } from '@components/ui/Button';
import { ConfirmButton } from '@components/ui/ConfirmButton';
import { EmptyState } from '@components/ui/EmptyState';
import { ProfileAvatar } from '@components/ProfileAvatar';
import { ProfileForm } from '@components/ProfileForm';
import { FALLBACK_MINECRAFT_VERSION, type DraftProfile } from '@components/profile-form';
import { ProfileDeleteDialog } from '@components/ProfileDeleteDialog';
import { ProfileSourcePicker } from '@components/ProfileSourcePicker';
import { GameFailureNotice } from '@components/GameFailureNotice';
import { CrashReporter } from '@components/CrashReporter';
import { WorldBackupCard } from '@components/WorldBackupCard';
import { VersionChangeDialog } from '@components/VersionChangeDialog';
import { Banner } from '@components/ui/Banner';
import { formatBytes } from '@renderer/format';
import { useMachineMemoryMb } from '@hooks/use-machine-memory';
import { failureText, useLocale, useT, type TranslationKey } from '@renderer/i18n';
import { loaderLabel } from '@shared/labels';
import { recommendedRamMb } from '@shared/memory';
import type {
  MrpackExport,
  OrphanedProfile,
  Profile,
  ProfileFileSummary,
  ProfileSyncStatus,
  ManifestVerification,
  UnreadableProfileEntries,
} from '@shared/ipc-types';
import { openProfileFolder } from '@renderer/open';

const api = window.ravenforge;

/**
 * The form labels of the fields a profile import leaves out, keyed by field.
 *
 * `Partial`, because the list of fields is the main process's to extend: one
 * added there and not here is shown under its own name instead of a label.
 */
const DROPPED_FIELD_LABELS: Partial<Record<string, TranslationKey>> = {
  customJavaPath: 'profileForm.java',
  javaArgs: 'profileForm.javaArgsShort',
  manifestUrl: 'profiles.manifestUrl',
};

/** `totalMb` is the machine's memory, or undefined when it could not be read. */
function emptyDraft(totalMb: number | undefined): DraftProfile {
  return {
    name: '',
    minecraftVersion: FALLBACK_MINECRAFT_VERSION,
    modLoader: 'fabric',
    modLoaderVersion: undefined,
    manifestUrl: undefined,
    serverIp: undefined,
    serverPort: undefined,
    javaArgs: undefined,
    allocatedRamMb: recommendedRamMb(totalMb),
    customJavaPath: undefined,
    windowWidth: undefined,
    windowHeight: undefined,
    fullscreen: undefined,
    gameLanguage: undefined,
    notes: undefined,
  };
}

/**
 * The part of a profile the form edits.
 *
 * Not the pictures and not the play statistics. Save sends the whole draft, and
 * the main process merges it over the profile — so a draft that carried them
 * wrote back whatever they had been when Edit was pressed: the avatar picked a
 * moment ago in this same form went back to the old one, and a game that ended
 * while the form was open lost that session's hours.
 */
function profileToDraft(p: Profile): DraftProfile {
  const {
    id: _id,
    createdAt: _ca,
    updatedAt: _ua,
    iconPath: _iconPath,
    iconUrl: _iconUrl,
    iconPreset: _iconPreset,
    lastPlayed: _lastPlayed,
    totalPlayTimeMinutes: _playTime,
    ...draft
  } = p;
  return draft;
}

export function ProfilesPage() {
  const profiles = useProfileStore((s) => s.profiles);
  const profilesLoaded = useProfileStore((s) => s.loaded);
  const selectedId = useProfileStore((s) => s.selectedProfileId);
  const select = useProfileStore((s) => s.select);
  const createProfile = useProfileStore((s) => s.create);
  const updateProfile = useProfileStore((s) => s.update);
  const removeProfile = useProfileStore((s) => s.remove);
  const duplicateProfile = useProfileStore((s) => s.duplicate);
  const duplicating = useProfileStore((s) =>
    s.selectedProfileId ? s.duplicating.has(s.selectedProfileId) : false,
  );
  const removing = useProfileStore((s) =>
    s.selectedProfileId ? s.removing.has(s.selectedProfileId) : false,
  );
  const reload = useProfileStore((s) => s.load);

  const t = useT();
  const machineMemoryMb = useMachineMemoryMb();
  const [mode, setMode] = useState<'view' | 'create' | 'edit'>('view');
  const [draft, setDraft] = useState<DraftProfile>(() => emptyDraft(undefined));
  const [syncStatus, setSyncStatus] = useState<ProfileSyncStatus | null>(null);
  const [verification, setVerification] = useState<ManifestVerification | null>(null);
  /** The profile whose delete confirmation is open. */
  const [deleting, setDeleting] = useState<Profile | null>(null);
  /** True while the "where does this profile come from?" dialog is open. */
  const [choosingSource, setChoosingSource] = useState(false);
  /** Profile files left on disk by a "delete, keep files". */
  const [orphans, setOrphans] = useState<OrphanedProfile[]>([]);
  /** Entries of the stored list that are not profiles, and so are not above. */
  const [unreadable, setUnreadable] = useState<UnreadableProfileEntries | null>(null);
  /** The last pack export, so its result can be reported instead of vanishing. */
  const [exported, setExported] = useState<MrpackExport | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  /** Something worth saying that is not a failure — what an import left out. */
  const [notice, setNotice] = useState<string | null>(null);
  const [exportingPack, setExportingPack] = useState(false);
  /** Open while the player is asked what a pack export should hold. */
  const [askingExport, setAskingExport] = useState(false);
  const [exportSettings, setExportSettings] = useState(true);
  /** Set while a Minecraft version change is waiting to be confirmed. */
  const [versionChange, setVersionChange] = useState<ProfileFileSummary | null>(null);

  const refreshOrphans = useCallback(async () => {
    const result = await api.profiles.listOrphaned();
    setOrphans(result.success && result.data ? result.data : []);
  }, []);

  useEffect(() => {
    void refreshOrphans();
  }, [refreshOrphans, profiles.length]);

  useEffect(() => {
    let cancelled = false;
    void api.profiles.unreadableEntries().then((result) => {
      if (!cancelled) setUnreadable(result.success && result.data ? result.data : null);
    });
    return () => {
      cancelled = true;
    };
  }, [profiles.length]);
  const unreadableCount = unreadable?.count ?? 0;

  /**
   * The kept profiles being put back or deleted right now. Deleting one removes
   * its worlds, which takes as long as they are large, and both buttons used to
   * sit there looking unpressed for all of it.
   */
  const [orphanBusy, setOrphanBusy] = useState<ReadonlySet<string>>(new Set());
  const whileOrphanBusy = async (profileId: string, work: () => Promise<void>) => {
    if (orphanBusy.has(profileId)) return;
    setActionError(null);
    setOrphanBusy((ids) => new Set(ids).add(profileId));
    try {
      await work();
      await refreshOrphans();
    } finally {
      setOrphanBusy((ids) => {
        const next = new Set(ids);
        next.delete(profileId);
        return next;
      });
    }
  };

  const adopt = (profileId: string) =>
    whileOrphanBusy(profileId, async () => {
      const result = await api.profiles.adoptOrphaned(profileId);
      if (result.success) {
        await reload();
        select(profileId);
      } else {
        setActionError(failureText(result, t('orphans.restoreFailed')));
      }
    });

  const discard = (profileId: string) =>
    whileOrphanBusy(profileId, async () => {
      const r = await api.profiles.discardOrphaned(profileId);
      if (!r.success) setActionError(failureText(r, t('orphans.discardFailed')));
    });
  /**
   * The profiles a sync was started for from this page and has not come back.
   *
   * By id. This was one flag for the page, so a sync started on one profile
   * showed as running on whichever profile was looked at next — with a Cancel
   * that stopped that other profile's launch instead — and its result, when it
   * arrived, was written onto the badge of the profile then on screen.
   */
  const [syncingIds, setSyncingIds] = useState<ReadonlySet<string>>(new Set());
  const syncing = selectedId ? syncingIds.has(selectedId) : false;
  /** Whichever profile is on screen now, for a reply that arrives later. */
  const shownId = useRef(selectedId);
  useEffect(() => {
    shownId.current = selectedId;
  }, [selectedId]);
  // A sync rewrites the mods folder, and a launch being prepared or a game
  // that is up is reading it. Starting one under the other also aborted the
  // launch without a word: both register a job for the profile, and the second
  // cancels the first.
  const gameBusy = useGameStore((s) =>
    selectedId ? s.preparing.has(selectedId) || s.running.has(selectedId) : false,
  );
  /** Why the main process would not save what is in the form. */
  const [saveError, setSaveError] = useState<string | null>(null);

  const selectedProfile = profiles.find((p) => p.id === selectedId);
  /**
   * The profile the edit form was opened for, which is the one it saves. Not
   * whichever is selected by then: a profile that was put back, or made, while
   * the form is open takes the selection, and "Save" under "Edit: Survival" then
   * wrote Survival's settings into that one.
   */
  const [editedId, setEditedId] = useState<string | null>(null);
  const editedProfile = mode === 'edit' ? profiles.find((p) => p.id === editedId) : undefined;

  useEffect(() => {
    if (!selectedId) {
      setSyncStatus(null);
      setVerification(null);
      return;
    }
    // The guard every other effect on this page has, and this one did not.
    // Both answers come back a moment after they are asked for, so switching
    // profiles in between used to land profile A's sync state and signature
    // badge on the screen showing profile B — and a signature badge is the one
    // thing here that must never be about a different pack than the one being
    // read.
    let cancelled = false;
    void api.profiles.getSyncStatus(selectedId).then((r) => {
      if (!cancelled && r.success && r.data) setSyncStatus(r.data);
    });
    if (selectedProfile?.manifestUrl) {
      void api.manifest.verify(selectedId).then((r) => {
        if (!cancelled && r.success && r.data) setVerification(r.data);
      });
    } else {
      setVerification(null);
    }
    return () => {
      cancelled = true;
    };
  }, [selectedId, selectedProfile?.manifestUrl]);

  // The startup pack check lands after this page is already on screen, so the
  // badge has to be told rather than asked. Without this it would keep the
  // answer it read on selection until the profile was selected again — which is
  // how it managed to say "Synced" about a pack that had moved twice.
  useEffect(() => {
    return api.on('profiles:sync-status-changed', (status) => {
      if (status.profileId === selectedId) setSyncStatus(status);
    });
  }, [selectedId]);

  const startCreate = () => setChoosingSource(true);

  /** The by-hand route, reached from the source picker. */
  const startFromScratch = () => {
    setChoosingSource(false);
    setDraft(emptyDraft(machineMemoryMb));
    setSaveError(null);
    setMode('create');
  };

  const startEdit = () => {
    if (!selectedProfile) return;
    setDraft(profileToDraft(selectedProfile));
    setEditedId(selectedProfile.id);
    setSaveError(null);
    setMode('edit');
  };

  const cancel = () => setMode('view');

  /**
   * True from Save until the profile is written. Two things in between take
   * time and showed nothing: counting a profile's files before a version
   * change, and copying its worlds aside when that was asked for.
   */
  const [saving, setSaving] = useState(false);
  const whileSaving = async (work: () => Promise<void>) => {
    setSaving(true);
    try {
      await work();
    } finally {
      setSaving(false);
    }
  };

  const save = () => whileSaving(saveDraft);

  const saveDraft = async () => {
    if (!draft.name.trim()) return;
    // Changing the Minecraft version is not an edit like the others: the mods
    // stay behind at the version they were built for, and a world opened by a
    // newer Minecraft is upgraded in place and will not open on the old one
    // again. Ask, but only where this profile actually has something to lose.
    if (editedProfile && draft.minecraftVersion !== editedProfile.minecraftVersion) {
      const r = await api.profiles.getFileSummary(editedProfile.id);
      const summary = r.success ? r.data : undefined;
      if (summary && (summary.mods > 0 || summary.worlds > 0)) {
        setVersionChange(summary);
        return;
      }
    }
    await commit();
  };

  /** Write the draft out. Split from `save` so the dialog can call it too. */
  const commit = async (backupFirst = false) => {
    setSaveError(null);
    if (editedProfile && backupFirst) {
      // Before the profile moves, not after: a failed copy must leave the
      // profile exactly as it was rather than half-changed.
      const backup = await api.profiles.backupWorlds(editedProfile.id, 'version-change');
      if (!backup.success) {
        setActionError(failureText(backup, t('versionChange.backupFailed')));
        return;
      }
    }

    const saved =
      mode === 'create'
        ? await createProfile(draft)
        : editedProfile
          ? await updateProfile(editedProfile.id, draft)
          : undefined;
    // The form stays open over what was typed. It used to close either way,
    // and a profile the main process had refused was simply not there.
    if (saved && !saved.success) {
      setSaveError(failureText(saved, t('profileForm.saveFailed')));
      return;
    }
    setMode('view');
  };

  const handleSync = async () => {
    const id = selectedId;
    if (!id || syncingIds.has(id) || gameBusy) return;
    const hasAddress = Boolean(selectedProfile?.manifestUrl);
    setSyncingIds((ids) => new Set(ids).add(id));
    try {
      await api.mods.syncManifest(id);
      // Both badges are asked again, and only shown if this profile is still
      // the one on screen. The signature badge was not asked at all, so a
      // profile that read "Not checked yet" went on reading it after the sync
      // that had just checked.
      const [status, verified] = await Promise.all([
        api.profiles.getSyncStatus(id),
        hasAddress ? api.manifest.verify(id) : undefined,
      ]);
      if (shownId.current !== id) return;
      if (status.success && status.data) setSyncStatus(status.data);
      if (verified?.success && verified.data) setVerification(verified.data);
    } finally {
      setSyncingIds((ids) => {
        const next = new Set(ids);
        next.delete(id);
        return next;
      });
      stopCancelling(id);
    }
  };

  /** Profiles whose sync has been asked to stop and has not let go yet. */
  const [cancellingSync, setCancellingSync] = useState<ReadonlySet<string>>(new Set());
  const stopCancelling = (id: string) =>
    setCancellingSync((ids) => {
      const next = new Set(ids);
      next.delete(id);
      return next;
    });

  const handleCancelSync = async () => {
    const id = selectedId;
    if (!id || cancellingSync.has(id)) return;
    setActionError(null);
    setCancellingSync((ids) => new Set(ids).add(id));
    const r = await api.game.cancel(id);
    // `false` is the main process having nothing registered for the profile at
    // that moment — a sync between two of its steps, or one just finishing. The
    // button is given back so it can be pressed again, with a word about why
    // nothing stopped; when it did stop, the sync returning is what clears this.
    if (!r.success || !r.data) {
      stopCancelling(id);
      setActionError(failureText(r, t('profiles.cancelSyncFailed')));
    }
  };

  const handleDuplicate = async () => {
    if (!selectedProfile) return;
    setActionError(null);
    setNotice(null);
    const r = await duplicateProfile(
      selectedProfile.id,
      t('profiles.copyName', { name: selectedProfile.name }),
    );
    // Said either way: the copy is everything but the world backups, and
    // whoever goes looking for those in it should not conclude they were lost.
    if (r.success) setNotice(t('profiles.duplicated'));
    else setActionError(failureText(r, t('profiles.duplicateFailed')));
  };

  const handleExport = async () => {
    if (!selectedId) return;
    const r = await api.profiles.export(selectedId);
    if (!r.success || !r.data) {
      setActionError(failureText(r, t('profiles.exportFailed')));
      return;
    }
    const blob = new Blob([r.data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${selectedProfile?.name ?? 'profile'}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  /**
   * Export the profile as a `.mrpack` — the mods, not just the settings.
   *
   * Asked about first: a pack carries the author's own game settings and mod
   * configuration unless they say otherwise, and it used to carry them without
   * saying so. Where it goes is asked in the main process, so nothing here names
   * a path. A `null` result is the player closing that dialog, which is not a
   * failure and should say nothing at all.
   */
  // The question is about one profile; it does not follow the selection to another.
  useEffect(() => {
    setAskingExport(false);
  }, [selectedId]);

  const askExportPack = () => {
    setExported(null);
    setActionError(null);
    setAskingExport(true);
  };

  const handleExportPack = async () => {
    if (!selectedId) return;
    setExportingPack(true);
    try {
      const r = await api.profiles.exportPack(selectedId, { settings: exportSettings });
      if (!r.success) setActionError(failureText(r, t('profiles.exportPackFailed')));
      else if (r.data) setExported(r.data);
      setAskingExport(false);
    } finally {
      setExportingPack(false);
    }
  };

  return (
    <div className="flex h-full">
      {/* Profile list */}
      <div className="flex w-64 flex-col border-r border-rf-border bg-rf-bg-secondary">
        <div className="flex items-center justify-between border-b border-rf-border p-3">
          <h2 className="text-xs font-display font-semibold text-rf-text-secondary uppercase tracking-wider">
            {t('profiles.title')}
          </h2>
          <Button
            variant="ghost"
            size="sm"
            icon={<Plus size={14} />}
            onClick={startCreate}
            title={t('profiles.new')}
          />
        </div>

        <div className="flex-1 overflow-y-auto">
          {profiles.map((profile) => (
            <button
              key={profile.id}
              aria-current={profile.id === selectedId ? 'true' : undefined}
              onClick={() => {
                select(profile.id);
                setMode('view');
              }}
              className={`flex w-full items-center gap-2.5 border-b border-rf-border px-3 py-2.5 text-left transition-colors ${
                profile.id === selectedId
                  ? 'bg-rf-accent/10 border-l-2 border-l-rf-accent'
                  : 'hover:bg-rf-surface'
              }`}
            >
              <ProfileAvatar profile={profile} size={32} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-medium text-rf-text">{profile.name}</span>
                <span className="truncate text-xs text-rf-text-muted">
                  MC {profile.minecraftVersion} • {loaderLabel(profile.modLoader)}
                </span>
              </span>
            </button>
          ))}
          {!profilesLoaded && (
            <p className="p-4 text-sm text-rf-text-muted">{t('profiles.loading')}</p>
          )}
          {profilesLoaded &&
            profiles.length === 0 &&
            orphans.length === 0 &&
            unreadableCount === 0 && (
              <EmptyState
                kind="profiles"
                title={t('profiles.empty')}
                hint={t('profiles.emptyHint')}
                // The "+" in the header is small and easy to miss on a first
                // visit, so the first profile gets a button that says what it does.
                action={
                  <Button size="sm" icon={<Plus size={14} />} onClick={startCreate}>
                    {t('profiles.createFirst')}
                  </Button>
                }
                className="p-4"
              />
            )}

          {/* Files kept behind by a delete. Directories are keyed by id, so
              nothing else in the launcher would ever lead back to them — without
              this list, "keep the files" is an offer with no way to collect. */}
          {orphans.length > 0 && (
            <div className="border-t border-rf-border p-3">
              <h3 className="text-xs font-display font-semibold uppercase tracking-wider text-rf-text-secondary">
                {t('orphans.title')}
              </h3>
              <p className="mt-1 text-xs text-rf-text-muted">{t('orphans.hint')}</p>
              {orphans.map(({ profile, files }) => (
                <div key={profile.id} className="mt-2 rounded-lg border border-rf-border p-2">
                  <p className="truncate text-sm font-medium text-rf-text">{profile.name}</p>
                  <p className="text-xs text-rf-text-muted">
                    MC {profile.minecraftVersion} • {loaderLabel(profile.modLoader)} •{' '}
                    {formatBytes(files.bytes)}
                  </p>
                  {files.worlds > 0 && (
                    <p className="text-xs text-rf-warning">
                      {t.plural('delete.worlds', files.worlds)}
                    </p>
                  )}
                  <div className="mt-1.5 flex gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={orphanBusy.has(profile.id)}
                      onClick={() => void adopt(profile.id)}
                    >
                      {t('orphans.restore')}
                    </Button>
                    <ConfirmButton
                      question={t('orphans.confirmDiscard')}
                      confirmLabel={t('common.delete')}
                      loading={orphanBusy.has(profile.id)}
                      onConfirm={() => void discard(profile.id)}
                    >
                      {t('orphans.discard')}
                    </ConfirmButton>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* A profile that is in the file and not on this list, with nothing
              said, reads as a profile the launcher lost. */}
          {unreadable && unreadableCount > 0 && (
            <div className="border-t border-rf-border p-3">
              <h3 className="text-xs font-display font-semibold uppercase tracking-wider text-rf-text-secondary">
                {t('unreadable.title')}
              </h3>
              <p className="mt-1 text-xs text-rf-text-muted">
                {t.plural('unreadable.body', unreadableCount)}
              </p>
              <p className="mt-1 break-all text-xs text-rf-text select-text">{unreadable.file}</p>
            </div>
          )}
        </div>
      </div>

      {/* Detail / form */}
      <div className="flex-1 overflow-y-auto p-6">
        {/* Above the pane switch on purpose: a save that fails leaves the form
            open, and a notice rendered inside the detail view would never be
            seen by the person who caused it. */}
        {actionError && (
          <div className="mx-auto mb-4 max-w-2xl">
            <Banner type="urgent" dismissible onDismiss={() => setActionError(null)}>
              {actionError}
            </Banner>
          </div>
        )}
        {notice && (
          <div className="mx-auto mb-4 max-w-2xl">
            <Banner type="info" dismissible onDismiss={() => setNotice(null)}>
              {notice}
            </Banner>
          </div>
        )}
        {askingExport && (
          <div
            className="mx-auto mb-4 max-w-2xl rounded-lg border border-rf-border bg-rf-surface p-4"
            role="group"
            aria-label={t('profiles.exportPack')}
          >
            <p className="text-sm text-rf-text">{t('profiles.exportPackAsk')}</p>
            <label className="mt-3 flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={exportSettings}
                onChange={(e) => setExportSettings(e.target.checked)}
                className="mt-0.5 accent-rf-accent"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-rf-text">
                  {t('profiles.exportPackSettings')}
                </span>
                <span className="mt-0.5 block text-xs text-rf-text-muted">
                  {t('profiles.exportPackSettingsHint')}
                </span>
              </span>
            </label>
            <div className="mt-3 flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={exportingPack}
                onClick={() => setAskingExport(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button size="sm" loading={exportingPack} onClick={() => void handleExportPack()}>
                {t('profiles.exportPackGo')}
              </Button>
            </div>
          </div>
        )}
        {exported && (
          <div className="mx-auto mb-4 max-w-2xl">
            <Banner
              type="info"
              dismissible
              onDismiss={() => {
                setExported(null);
                setActionError(null);
              }}
            >
              {t.plural('profiles.exportPackDone', exported.files, { path: exported.path })}
              {/* Bundled files are why a 20 KB pack is sometimes 300 MB, and why
                  a recipient with no network still gets those. Worth a sentence. */}
              {exported.bundled > 0 &&
                ` ${t.plural('profiles.exportPackBundled', exported.bundled, {
                  size: formatBytes(exported.bundledBytes),
                })}`}
              {exported.skippedDisabled > 0 &&
                ` ${t.plural('profiles.exportPackSkipped', exported.skippedDisabled)}`}
              {/* Said, because it is theirs: whoever gets the pack gets these. */}
              {exported.settingsFiles > 0 &&
                ` ${t.plural('profiles.exportPackCarried', exported.settingsFiles)}`}
            </Banner>
          </div>
        )}
        {mode !== 'view' ? (
          <ProfileForm
            draft={draft}
            onChange={setDraft}
            onCancel={cancel}
            onSave={() => void save()}
            saving={saving}
            saveError={saveError}
            isCreate={mode === 'create'}
            profile={editedProfile}
            machineMemoryMb={machineMemoryMb}
          />
        ) : selectedProfile ? (
          <ProfileDetail
            profile={selectedProfile}
            syncStatus={syncStatus}
            verification={verification}
            syncing={syncing}
            syncBlocked={gameBusy}
            onCancelSync={() => void handleCancelSync()}
            cancellingSync={cancellingSync.has(selectedProfile.id)}
            deleting={removing}
            onEdit={startEdit}
            onDuplicate={() => void handleDuplicate()}
            duplicating={duplicating}
            onDelete={() => setDeleting(selectedProfile)}
            onExport={handleExport}
            onExportPack={askExportPack}
            exportingPack={exportingPack}
            onOpenFolder={() => void openProfileFolder(selectedProfile.id, selectedProfile.name)}
            onSync={handleSync}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-rf-text-muted">
            {t('profiles.pickOrCreate')}
          </div>
        )}
      </div>

      {choosingSource && (
        <ProfileSourcePicker
          onCancel={() => setChoosingSource(false)}
          onScratch={startFromScratch}
          onCreated={(profile, said) => {
            setChoosingSource(false);
            // A profile file can carry a Java path, JVM arguments and a pack
            // address, and an import takes none of them. Said here, where the
            // new profile is on screen, so nobody finds out at the first launch.
            const dropped = said?.dropped ?? [];
            setNotice(
              dropped.length > 0
                ? t('profiles.importDropped', {
                    fields: dropped
                      .map((field) => {
                        const label = DROPPED_FIELD_LABELS[field];
                        return label ? t(label) : field;
                      })
                      .join(', '),
                  })
                : null,
            );
            // A pack whose files did not all arrive still left a profile, and
            // this is the screen with the button that finishes the job — so
            // this is where it is said, naming that button.
            setActionError(
              said?.unfinished
                ? t('packs.installUnfinished', {
                    name: profile.name,
                    action: t(profile.manifestUrl ? 'profiles.sync' : 'profiles.repair'),
                    error: said.unfinished,
                  })
                : null,
            );
            void reload().then(() => select(profile.id));
          }}
        />
      )}

      {versionChange && editedProfile && (
        <VersionChangeDialog
          from={editedProfile.minecraftVersion}
          to={draft.minecraftVersion}
          summary={versionChange}
          onCancel={() => setVersionChange(null)}
          onConfirm={(backupFirst) => {
            setVersionChange(null);
            void whileSaving(() => commit(backupFirst));
          }}
        />
      )}

      {deleting && (
        <ProfileDeleteDialog
          profileId={deleting.id}
          profileName={deleting.name}
          onCancel={() => setDeleting(null)}
          onConfirm={(deleteFiles) => {
            const id = deleting.id;
            setDeleting(null);
            setActionError(null);
            void removeProfile(id, deleteFiles).then((r) => {
              if (!r.success) setActionError(failureText(r, t('profiles.deleteFailed')));
              // Files that would not go are listed as kept; show them now.
              void refreshOrphans();
            });
          }}
        />
      )}
    </div>
  );
}

// ── Detail view ─────────────────────────────────────────────

interface DetailProps {
  profile: Profile;
  syncStatus: ProfileSyncStatus | null;
  verification: ManifestVerification | null;
  syncing: boolean;
  /** The game is running or being got ready, so the mods cannot be changed. */
  syncBlocked: boolean;
  onCancelSync: () => void;
  /** Cancel was pressed and the sync has not let go yet. */
  cancellingSync: boolean;
  /** The profile is on its way out. */
  deleting: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  duplicating: boolean;
  onDelete: () => void;
  onExport: () => void;
  onExportPack: () => void;
  exportingPack: boolean;
  onOpenFolder: () => void;
  onSync: () => void;
}

function ProfileDetail({
  profile,
  syncStatus,
  verification,
  syncing,
  syncBlocked,
  onCancelSync,
  cancellingSync,
  deleting,
  onEdit,
  onDuplicate,
  duplicating,
  onDelete,
  onExport,
  onExportPack,
  exportingPack,
  onOpenFolder,
  onSync,
}: DetailProps) {
  const t = useT();
  // Dates follow the UI language, not a hardcoded pl-PL.
  const locale = useLocale();
  const crashInfo = useGameStore((s) => s.getCrashInfo(profile.id));
  const clearCrash = useGameStore((s) => s.clearCrash);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-display font-semibold text-rf-text">{profile.name}</h2>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            icon={<Edit3 size={14} />}
            onClick={onEdit}
            title={t('common.edit')}
          />
          <Button
            variant="ghost"
            size="sm"
            icon={<Copy size={14} />}
            loading={duplicating}
            onClick={onDuplicate}
            title={t('profiles.duplicate')}
          />
          <Button
            variant="ghost"
            size="sm"
            icon={<Download size={14} />}
            onClick={onExport}
            title={t('profiles.exportSettings')}
          />
          <Button
            variant="ghost"
            size="sm"
            icon={<Package size={14} />}
            loading={exportingPack}
            onClick={onExportPack}
            title={t('profiles.exportPack')}
          />
          <Button
            variant="ghost"
            size="sm"
            icon={<FolderOpen size={14} />}
            onClick={onOpenFolder}
            title={t('profiles.openFolder')}
          />
          <Button
            variant="danger"
            size="sm"
            icon={<Trash2 size={14} />}
            loading={deleting}
            onClick={onDelete}
            title={t('common.delete')}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field label={t('profiles.fieldMinecraft')} value={profile.minecraftVersion} />
        <Field
          label={t('profiles.fieldLoader')}
          value={`${loaderLabel(profile.modLoader)}${profile.modLoaderVersion ? ` ${profile.modLoaderVersion}` : ''}`}
        />
        <Field label={t('profiles.fieldRam')} value={`${profile.allocatedRamMb} MB`} />
        <Field
          label={t('profiles.fieldServer')}
          value={profile.serverIp ? `${profile.serverIp}:${profile.serverPort ?? 25565}` : '—'}
        />
      </div>

      {/* A profile made from a pack file gets the same box. It follows no
          address, but the pack it was installed from is kept, and syncing
          against that is how an install that stopped half-way is finished. */}
      {(profile.manifestUrl || syncStatus?.importedPack) && (
        <div className="space-y-2 rounded-lg border border-rf-border bg-rf-surface p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-rf-text-muted">
              {t(profile.manifestUrl ? 'profiles.manifestUrl' : 'profiles.importedPack')}
            </p>
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={12} />}
              loading={syncing}
              disabled={syncing || syncBlocked}
              title={syncBlocked ? t('profiles.syncBlocked') : undefined}
              onClick={onSync}
            >
              {t(profile.manifestUrl ? 'profiles.sync' : 'profiles.repair')}
            </Button>
            {/* A modpack sync is a long download — let the user stop it. */}
            {syncing && (
              <Button
                variant="ghost"
                size="sm"
                icon={<X size={12} />}
                loading={cancellingSync}
                onClick={onCancelSync}
              >
                {t('common.cancel')}
              </Button>
            )}
          </div>
          {profile.manifestUrl ? (
            <p className="text-xs font-mono text-rf-text break-all">{profile.manifestUrl}</p>
          ) : (
            <p className="text-xs text-rf-text-muted">{t('profiles.importedPackHint')}</p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {syncStatus && <SyncBadge status={syncStatus} />}
            {verification && <VerificationBadge verification={verification} />}
          </div>
          {/* The reason, in the main process's words. The badge alone said
              "Sync error" for a dead address, a file that failed its hash and
              a manifest refused over its signature alike. */}
          {syncStatus?.status === 'error' && syncStatus.errorMessage && (
            <p role="alert" className="break-words text-xs text-rf-danger">
              {syncStatus.noConnection ? t('error.noConnection') : syncStatus.errorMessage}
            </p>
          )}
        </div>
      )}

      {/* The card the home page shows, out of the same record. A game can be
          started from here as well, and one that went down said nothing on this
          page: the card was waiting on the other one. */}
      {crashInfo?.crashed && (
        <CrashReporter
          crashInfo={crashInfo}
          profile={profile}
          onDismiss={() => clearCrash(profile.id)}
        />
      )}

      {profile.serverIp && <QuickConnect profile={profile} />}

      {profile.notes && (
        <div className="rounded-lg border border-rf-border bg-rf-surface p-3">
          <p className="text-xs text-rf-text-muted mb-1">{t('profiles.notes')}</p>
          <p className="text-sm text-rf-text-secondary whitespace-pre-wrap">{profile.notes}</p>
        </div>
      )}

      <WorldBackupCard profileId={profile.id} />

      {profile.lastPlayed && (
        <p className="text-xs text-rf-text-muted">
          {t('profiles.lastPlayed', {
            date: new Date(profile.lastPlayed).toLocaleDateString(locale),
          })}
          {profile.totalPlayTimeMinutes
            ? ` • ${
                profile.totalPlayTimeMinutes < 60
                  ? t('profiles.totalPlayMinutes', { minutes: profile.totalPlayTimeMinutes })
                  : t('profiles.totalPlayTime', {
                      hours: Math.round(profile.totalPlayTimeMinutes / 60),
                    })
              }`
            : ''}
        </p>
      )}
    </div>
  );
}

/**
 * Start the game and join the profile's server in one press.
 *
 * The same launch as Play, through the same routine in the game store, so it
 * gets the same answers. It used to make the call itself and look at nothing
 * that came back: with no account signed in, the button spun through the
 * pack, Java and the assets and then went quiet.
 */
function QuickConnect({ profile }: { profile: Profile }) {
  const t = useT();
  const signedIn = useAuthStore((s) => s.accounts.some((a) => a.id === s.activeAccountId));
  const preparing = useGameStore((s) => s.preparing.has(profile.id));
  const running = useGameStore((s) => s.running.has(profile.id));
  const cancelling = useGameStore((s) => s.cancelling.has(profile.id));
  const launch = useGameStore((s) => s.launch);
  const cancelLaunch = useGameStore((s) => s.cancelLaunch);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        {/* Spinner only while preparing — a running game has nothing pending. */}
        <Button
          size="lg"
          loading={preparing}
          disabled={!signedIn || running}
          onClick={() => void launch(profile.id, { quickConnect: true })}
        >
          {t('profiles.quickConnect', {
            address: `${profile.serverIp}:${profile.serverPort ?? 25565}`,
          })}
        </Button>
        {preparing && (
          <Button
            variant="ghost"
            size="sm"
            icon={<X size={14} />}
            loading={cancelling}
            onClick={() => void cancelLaunch(profile.id)}
          >
            {cancelling ? t('home.cancelling') : t('home.cancelLaunch')}
          </Button>
        )}
      </div>
      {/* The launch needs an account and only finds that out after the
          downloads, so the button says it first. */}
      {!signedIn && <p className="text-xs text-rf-warning">{t('home.notSignedIn')}</p>}
      <GameFailureNotice profileId={profile.id} />
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-rf-border bg-rf-surface p-3">
      <p className="text-xs text-rf-text-muted">{label}</p>
      <p className="text-sm font-medium text-rf-text">{value}</p>
    </div>
  );
}

function SyncBadge({ status }: { status: ProfileSyncStatus }) {
  const t = useT();
  const map: Record<ProfileSyncStatus['status'], { label: string; className: string }> = {
    synced: {
      label: t('profiles.syncStatus.synced'),
      className: 'bg-rf-success/15 text-rf-success border-rf-success/30',
    },
    'updates-available': {
      label: t('profiles.syncStatus.updates', { count: status.pendingUpdates }),
      className: 'bg-rf-warning/15 text-rf-warning border-rf-warning/30',
    },
    error: {
      label: t('profiles.syncStatus.error'),
      className: 'bg-rf-danger/15 text-rf-danger border-rf-danger/30',
    },
    'never-synced': {
      label: t('profiles.syncStatus.never'),
      className: 'bg-rf-bg-tertiary text-rf-text-muted border-rf-border',
    },
  };
  const cfg = map[status.status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs ${cfg.className}`}
    >
      {cfg.label}
    </span>
  );
}

function VerificationBadge({ verification }: { verification: ManifestVerification }) {
  const t = useT();

  if (verification.neverSynced || !verification.signed) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-rf-border bg-rf-bg-tertiary px-2 py-0.5 text-xs text-rf-text-muted">
        <ShieldAlert size={12} />{' '}
        {t(verification.neverSynced ? 'profiles.verify.notSynced' : 'profiles.verify.unsigned')}
      </span>
    );
  }
  if (verification.valid) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-rf-success/30 bg-rf-success/15 px-2 py-0.5 text-xs text-rf-success">
        <ShieldCheck size={12} />{' '}
        {t('profiles.verify.valid', { signer: verification.signerName ?? '' })}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded border border-rf-danger/30 bg-rf-danger/15 px-2 py-0.5 text-xs text-rf-danger"
      title={verification.error}
    >
      <ShieldAlert size={12} /> {t('profiles.verify.invalid')}
    </span>
  );
}
