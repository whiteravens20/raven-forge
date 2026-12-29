// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Save, X } from 'lucide-react';
import { Banner } from '@components/ui/Banner';
import { Button } from '@components/ui/Button';
import { Input } from '@components/ui/Input';
import { Select } from '@components/ui/Select';
import { Switch } from '@components/ui/Switch';
import { ProfileIconPicker } from '@components/ProfileIconPicker';
import { RamField } from '@components/RamField';
import {
  FALLBACK_MINECRAFT_VERSION,
  draftProblems,
  hasProblem,
  javaAtFault,
  versionsOnOffer,
  type DraftProfile,
  type WindowSizeProblem,
} from '@components/profile-form';
import { useT, type TFunction } from '@renderer/i18n';
import { MAX_GAME_DIMENSION, MIN_GAME_HEIGHT, MIN_GAME_WIDTH } from '@shared/constants';
import { GAME_LANGUAGES } from '@shared/game-languages';
import { loaderLabel } from '@shared/labels';
import { defaultLoaderVersion, listedLoaderVersion } from '@shared/loader-version';
import type {
  JavaInstallation,
  JavaProbe,
  LoaderVersion,
  ModLoaderType,
  Profile,
} from '@shared/ipc-types';

const api = window.ravenforge;

/**
 * The "choose a file…" row of the Java picker.
 *
 * Not a path, and cannot be mistaken for one: the file dialog only ever hands
 * back an absolute path, and no absolute path starts with a question mark on
 * either platform.
 */
const BROWSE_FOR_JAVA = '?browse';

const LOADER_OPTIONS = [
  { value: 'vanilla', label: 'Vanilla' },
  { value: 'fabric', label: 'Fabric' },
  { value: 'quilt', label: 'Quilt' },
  { value: 'forge', label: 'Forge' },
  { value: 'neoforge', label: 'NeoForge' },
];

// ── What the form asks the main process ────────────────────

/** The draft for an answer that comes later, and the way such an answer changes it. */
interface LatestDraft {
  current: () => DraftProfile;
  amend: (changes: Partial<DraftProfile>) => void;
}

/**
 * A lookup resolves after the render that started it, so it needs the draft as it
 * is *then*, not as it was when the fetch began.
 */
function useLatestDraft(draft: DraftProfile, onChange: (next: DraftProfile) => void): LatestDraft {
  const latest = useRef({ draft, onChange });
  latest.current = { draft, onChange };
  const current = useCallback(() => latest.current.draft, []);
  // And as the other lookup has just left it. The two can answer before the page
  // is drawn again, and the second then wrote the draft it knew over the first
  // one's change: a new profile stayed on the version it had been filled in with.
  const amend = useCallback((changes: Partial<DraftProfile>) => {
    latest.current.draft = { ...latest.current.draft, ...changes };
    latest.current.onChange(latest.current.draft);
  }, []);
  return { current, amend };
}

/** A list that is on its way, here, or not to be had. */
interface MinecraftVersions {
  versions: string[];
  failed: boolean;
  showSnapshots: boolean;
  setShowSnapshots: (show: boolean) => void;
}

function useMinecraftVersions(
  isCreate: boolean,
  { current, amend }: LatestDraft,
): MinecraftVersions {
  const [versions, setVersions] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [showSnapshots, setShowSnapshots] = useState(false);
  /** Whether the "is this profile already on a snapshot?" question has been asked. */
  const snapshotsConsidered = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void api.game.getVersions(showSnapshots).then((r) => {
      if (cancelled) return;
      if (!r.success || !r.data?.length) {
        setFailed(true);
        return;
      }
      setVersions(r.data);
      // A profile already pinned to a snapshot opens with the toggle off, and
      // its own version is then not among the options — which a <select>
      // renders as whatever happens to be first. Turning the toggle on is the
      // honest reading of a profile that is already on one.
      //
      // Once only, and that is the important part: the same test on every
      // fetch would turn the toggle straight back on the moment its owner
      // switched it off, since the profile is still on the snapshot they
      // picked. After this first look the control belongs to the person
      // using it.
      if (snapshotsConsidered.current) return;
      snapshotsConsidered.current = true;
      if (showSnapshots) return;
      const { minecraftVersion } = current();
      if (isCreate && minecraftVersion === FALLBACK_MINECRAFT_VERSION) {
        // A new profile that nobody has chosen a version for yet starts on the
        // newest release, which heads the list. At the first look only, too: later
        // on the same version in the draft is one somebody chose, and switching
        // the snapshots on and off again used to change it for the newest.
        if (r.data[0] !== FALLBACK_MINECRAFT_VERSION) {
          amend({ minecraftVersion: r.data[0], modLoaderVersion: undefined });
        }
      } else if (!r.data.includes(minecraftVersion)) {
        setShowSnapshots(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [showSnapshots, isCreate, current, amend]);

  return { versions, failed, showSnapshots, setShowSnapshots };
}

function useSystemJavas(): JavaInstallation[] {
  const [systemJavas, setSystemJavas] = useState<JavaInstallation[]>([]);
  useEffect(() => {
    let cancelled = false;
    void api.java.detectSystem().then((r) => {
      if (!cancelled && r.success && r.data) setSystemJavas(r.data);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return systemJavas;
}

type JavaCheck = JavaProbe | 'checking' | null;

/**
 * What the runtime a profile names turns out to be.
 *
 * Re-run on the Minecraft version too: the same JVM is fine for one version
 * of the game and too old for the next, so the answer belongs to the pair.
 */
function useJavaCheck(chosen: string | undefined, minecraftVersion: string): JavaCheck {
  const [check, setCheck] = useState<JavaCheck>(null);
  useEffect(() => {
    if (!chosen) {
      setCheck(null);
      return;
    }
    let cancelled = false;
    setCheck('checking');
    void api.java.probe(chosen, minecraftVersion).then((r) => {
      if (!cancelled) setCheck(r.success && r.data ? r.data : null);
    });
    return () => {
      cancelled = true;
    };
  }, [chosen, minecraftVersion]);
  return check;
}

interface LoaderBuilds {
  versions: LoaderVersion[];
  failed: boolean;
  /** The loader has nothing for this version of the game. */
  none: boolean;
}

function useLoaderBuilds(
  modLoader: ModLoaderType,
  minecraftVersion: string,
  { current, amend }: LatestDraft,
): LoaderBuilds {
  const [versions, setVersions] = useState<LoaderVersion[]>([]);
  const [failed, setFailed] = useState(false);
  const [none, setNone] = useState(false);

  useEffect(() => {
    setVersions([]);
    setFailed(false);
    setNone(false);
    if (modLoader === 'vanilla') return;
    let cancelled = false;
    void api.loaders.getVersions(modLoader, minecraftVersion).then((r) => {
      if (cancelled) return;
      if (!r.success) {
        setFailed(true);
        return;
      }
      const listed = r.data ?? [];
      setVersions(listed);
      // An empty list is an answer, not an error: NeoForge genuinely has no
      // builds for 1.16.5. Saying "lookup failed" and offering a free-text box
      // invites the player to type a version that cannot exist.
      setNone(listed.length === 0);

      // The draft always holds a build that is on the list. Every loader
      // version belongs to exactly one Minecraft version, so one carried over
      // from the previous selection is now wrong — and one that was never
      // chosen is not a choice the launcher can act on: a profile saved with
      // "latest" in this field had no version, so its loader was never
      // installed and it started as plain Minecraft. The default is therefore
      // written into the draft, where it is visible and is what gets saved.
      //
      // On the list under another spelling counts as on it, and the draft takes
      // the list's: a pack names a Forge build by its number alone.
      const draft = current();
      const onList = listedLoaderVersion(listed, draft.modLoaderVersion, draft.modLoader);
      if (onList === undefined || onList !== draft.modLoaderVersion) {
        amend({ modLoaderVersion: onList ?? defaultLoaderVersion(listed) });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [modLoader, minecraftVersion, current, amend]);

  return { versions, failed, none };
}

// ── The fields ─────────────────────────────────────────────

/** Writes one field of the draft. */
type SetField = <K extends keyof DraftProfile>(key: K, value: DraftProfile[K]) => void;

interface FieldProps {
  draft: DraftProfile;
  set: SetField;
}

/**
 * What stands in a list's place while it is on its way.
 *
 * Called and not drawn as a component of its own: it is then the same field as
 * the list that follows it, and keeps the focus when that arrives.
 */
const loadingSelect = (t: TFunction, label: string) => (
  <Select
    label={label}
    options={[{ value: '', label: t('profileForm.versionsLoading') }]}
    value=""
    onChange={() => {}}
    disabled
  />
);

function MinecraftVersionField({
  draft,
  set,
  list: { versions, failed, showSnapshots, setShowSnapshots },
}: FieldProps & { list: MinecraftVersions }) {
  const t = useT();
  if (versions.length > 0) {
    return (
      <div className="flex flex-col gap-1.5">
        <Select
          label={t('profileForm.mcVersion')}
          options={versionsOnOffer(versions, draft.minecraftVersion).map((v) => ({
            value: v,
            label: v,
          }))}
          value={draft.minecraftVersion}
          onChange={(e) => set('minecraftVersion', e.target.value)}
        />
        <div className="flex items-center gap-2">
          <Switch
            checked={showSnapshots}
            onChange={setShowSnapshots}
            label={t('profileForm.showSnapshots')}
          />
          <span className="text-xs text-rf-text-muted">{t('profileForm.showSnapshots')}</span>
        </div>
        {showSnapshots && (
          <p className="text-xs text-rf-text-muted">{t('profileForm.snapshotHint')}</p>
        )}
      </div>
    );
  }
  if (failed) {
    // Only reachable when Mojang's manifest could not be fetched and no
    // cached copy exists — a free field beats blocking profile creation.
    return (
      <Input
        label={t('profileForm.mcVersion')}
        value={draft.minecraftVersion}
        onChange={(e) => set('minecraftVersion', e.target.value)}
        placeholder="1.21.4"
        error={t('profileForm.versionsFailed')}
      />
    );
  }
  // Still on its way. This used to be the free field above, which then
  // turned into a dropdown under the cursor — and for as long as the
  // list took, looked like the way a version is meant to be chosen.
  return loadingSelect(t, t('profileForm.mcVersion'));
}

function LoaderVersionField({
  draft,
  set,
  builds: { versions, failed, none },
}: FieldProps & { builds: LoaderBuilds }) {
  const t = useT();
  const label = t('profileForm.loaderVersion');
  if (draft.modLoader === 'vanilla') return null;
  if (none) {
    // No free-text fallback here: there is nothing valid to type.
    return (
      <Select
        label={label}
        options={[{ value: '', label: '—' }]}
        value=""
        onChange={() => {}}
        disabled
        error={t('profileForm.noLoaderBuilds', {
          loader: loaderLabel(draft.modLoader),
          mcVersion: draft.minecraftVersion,
        })}
      />
    );
  }
  if (versions.length > 0) {
    const recommended = defaultLoaderVersion(versions);
    return (
      <Select
        label={label}
        options={versions.map((v) => ({
          value: v.version,
          label:
            v.version === recommended
              ? `${v.version} — ${t('profileForm.loaderRecommended')}`
              : v.stable
                ? v.version
                : `${v.version} (${t('profileForm.loaderUnstable')})`,
        }))}
        value={draft.modLoaderVersion ?? ''}
        onChange={(e) => set('modLoaderVersion', e.target.value || undefined)}
      />
    );
  }
  if (failed) {
    // The list could not be fetched. Left empty, the build is chosen at
    // the first launch, which needs the network anyway.
    return (
      <Input
        label={label}
        value={draft.modLoaderVersion ?? ''}
        onChange={(e) => set('modLoaderVersion', e.target.value || undefined)}
        placeholder={t('profileForm.loaderVersionAuto')}
        error={t('profileForm.versionsFailed')}
      />
    );
  }
  return loadingSelect(t, label);
}

function WindowFields({ draft, set, problem }: FieldProps & { problem: WindowSizeProblem }) {
  const t = useT();
  // One message, on the field that is actually wrong: a pair of identical red
  // lines under two adjacent boxes reads as two faults rather than one.
  const message =
    problem === 'incomplete'
      ? t('profileForm.windowSizeBoth')
      : problem === 'range'
        ? t('profileForm.windowSizeRange', {
            minWidth: MIN_GAME_WIDTH,
            minHeight: MIN_GAME_HEIGHT,
            max: MAX_GAME_DIMENSION,
          })
        : undefined;
  const heightAtFault = problem === 'incomplete' && draft.windowHeight === undefined;

  return (
    <>
      <Input
        label={t('profileForm.windowWidth')}
        type="number"
        value={draft.windowWidth ?? ''}
        onChange={(e) => set('windowWidth', e.target.value ? Number(e.target.value) : undefined)}
        placeholder="854"
        min={MIN_GAME_WIDTH}
        max={MAX_GAME_DIMENSION}
        error={heightAtFault ? undefined : message}
      />
      <Input
        label={t('profileForm.windowHeight')}
        type="number"
        value={draft.windowHeight ?? ''}
        onChange={(e) => set('windowHeight', e.target.value ? Number(e.target.value) : undefined)}
        placeholder="480"
        min={MIN_GAME_HEIGHT}
        max={MAX_GAME_DIMENSION}
        error={heightAtFault ? message : undefined}
      />
      <p className="col-span-2 -mt-1 text-xs text-rf-text-muted">
        {t('profileForm.windowSizeHint')}
      </p>
      <Select
        label={t('profileForm.windowMode')}
        options={[
          { value: '', label: t('profileForm.windowModeGame') },
          { value: 'false', label: t('profileForm.windowModeWindowed') },
          { value: 'true', label: t('profileForm.windowModeFullscreen') },
        ]}
        value={draft.fullscreen === undefined ? '' : String(draft.fullscreen)}
        onChange={(e) =>
          set('fullscreen', e.target.value === '' ? undefined : e.target.value === 'true')
        }
      />
      <p className="col-span-2 text-xs text-rf-text-muted">{t('profileForm.windowModeHint')}</p>
    </>
  );
}

function GameLanguageField({ draft, set }: FieldProps) {
  const t = useT();
  return (
    <>
      <Select
        label={t('profileForm.gameLanguage')}
        options={[
          { value: '', label: t('profileForm.gameLanguageGame') },
          // Whatever the profile already names is always on offer, the same
          // rule the version and Java pickers follow: a code from outside
          // the short list must not be shown as something else.
          ...(draft.gameLanguage && !GAME_LANGUAGES.some((l) => l.code === draft.gameLanguage)
            ? [{ value: draft.gameLanguage, label: draft.gameLanguage }]
            : []),
          ...GAME_LANGUAGES.map((l) => ({ value: l.code, label: l.name })),
        ]}
        value={draft.gameLanguage ?? ''}
        onChange={(e) => set('gameLanguage', e.target.value || undefined)}
      />
      <p className="col-span-2 text-xs text-rf-text-muted">{t('profileForm.gameLanguageHint')}</p>
    </>
  );
}

/**
 * What is said about the runtime a profile names.
 *
 * A file that cannot be checked is reported, not refused: the drive it lives
 * on may simply not be plugged in today, and a profile that cannot be saved
 * is a worse answer than one that says what is wrong with it. The launch
 * checks again and refuses there, where it matters.
 */
function javaMessage(t: TFunction, check: JavaCheck): string | undefined {
  if (check === null) return undefined;
  if (check === 'checking') return t('profileForm.javaChecking');
  const { version, requiredVersion } = check;
  if (version === null) return t('profileForm.javaNotJava');
  return javaAtFault(check)
    ? t('profileForm.javaTooOld', { version, required: requiredVersion })
    : t('profileForm.javaFound', { version });
}

function JavaField({
  draft,
  set,
  systemJavas,
  check,
}: FieldProps & { systemJavas: JavaInstallation[]; check: JavaCheck }) {
  const t = useT();
  const message = javaMessage(t, check);
  const atFault = check !== null && check !== 'checking' && javaAtFault(check);

  const chooseJava = async (value: string) => {
    if (value !== BROWSE_FOR_JAVA) {
      set('customJavaPath', value || undefined);
      return;
    }
    const picked = await api.system.selectFile();
    // Cancelling leaves the profile as it was; the select is driven by the
    // draft, so it snaps back to what is really set without being told to.
    if (picked.success && picked.data) set('customJavaPath', picked.data);
  };

  return (
    <div className="col-span-2 flex flex-col gap-1">
      <Select
        label={t('profileForm.java')}
        options={[
          { value: '', label: t('profileForm.javaManaged') },
          // Same rule as the version list: whatever the profile is already set
          // to is always one of the options, so the control cannot show a
          // runtime other than the one that will actually be used.
          ...(draft.customJavaPath && !systemJavas.some((j) => j.path === draft.customJavaPath)
            ? [{ value: draft.customJavaPath, label: draft.customJavaPath }]
            : []),
          ...systemJavas.map((j) => ({ value: j.path, label: `Java ${j.version} — ${j.path}` })),
          { value: BROWSE_FOR_JAVA, label: t('profileForm.javaBrowse') },
        ]}
        value={draft.customJavaPath ?? ''}
        onChange={(e) => void chooseJava(e.target.value)}
        error={atFault ? message : undefined}
      />
      {!atFault && message && <span className="text-xs text-rf-text-muted">{message}</span>}
      <p className="text-xs text-rf-text-muted">{t('profileForm.javaHint')}</p>
    </div>
  );
}

// ── The form ───────────────────────────────────────────────

interface FormProps {
  draft: DraftProfile;
  onChange: (next: DraftProfile) => void;
  onCancel: () => void;
  onSave: () => void;
  /** True while the profile is being written, or prepared for that. */
  saving: boolean;
  /** Why the last Save was refused, in the main process's words. */
  saveError: string | null;
  isCreate: boolean;
  /** The saved profile being edited; absent while creating a new one. */
  profile?: Profile;
  /** The machine's physical memory, or undefined while unknown or unreadable. */
  machineMemoryMb?: number;
}

/**
 * Closed lists rather than free text for the version and the loader: a typo in
 * either field only surfaces minutes later as a failed download. Both fall back
 * to a text input if the list cannot be fetched, so a first run without network
 * is still usable.
 */
export function ProfileForm({
  draft,
  onChange,
  onCancel,
  onSave,
  saving,
  saveError,
  isCreate,
  profile,
  machineMemoryMb,
}: FormProps) {
  const t = useT();
  const latest = useLatestDraft(draft, onChange);
  const minecraft = useMinecraftVersions(isCreate, latest);
  const systemJavas = useSystemJavas();
  const javaCheck = useJavaCheck(draft.customJavaPath, draft.minecraftVersion);
  const builds = useLoaderBuilds(draft.modLoader, draft.minecraftVersion, latest);
  const problems = draftProblems(draft);
  const set: SetField = (key, value) => {
    onChange({ ...draft, [key]: value });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h2 className="text-lg font-display font-semibold text-rf-text">
        {isCreate ? t('profileForm.createTitle') : t('profileForm.editTitle', { name: draft.name })}
      </h2>

      {/* The icon is copied into the profile's own directory, so it needs a
          saved profile to belong to. */}
      {profile ? (
        <ProfileIconPicker profile={profile} />
      ) : (
        <p className="text-xs text-rf-text-muted">{t('profileForm.iconAfterSave')}</p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Input
          label={t('profileForm.name')}
          value={draft.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder={t('profileForm.namePlaceholder')}
          autoFocus
        />
        <MinecraftVersionField draft={draft} set={set} list={minecraft} />
        <Select
          label={t('profileForm.loader')}
          options={LOADER_OPTIONS}
          value={draft.modLoader}
          onChange={(e) => set('modLoader', e.target.value as ModLoaderType)}
        />
        <LoaderVersionField draft={draft} set={set} builds={builds} />
        <RamField
          valueMb={draft.allocatedRamMb}
          onChange={(mb) => set('allocatedRamMb', mb)}
          totalMb={machineMemoryMb}
        />
        <Input
          label={t('profileForm.manifestUrl')}
          value={draft.manifestUrl ?? ''}
          onChange={(e) => set('manifestUrl', e.target.value.trim() || undefined)}
          placeholder="https://server.com/manifest.json"
          error={problems.manifestUrl ? t('profileForm.manifestUrlInvalid') : undefined}
        />
        <Input
          label={t('profileForm.serverIp')}
          value={draft.serverIp ?? ''}
          onChange={(e) => set('serverIp', e.target.value || undefined)}
          placeholder="play.example.com"
        />
        <Input
          label={t('profileForm.serverPort')}
          type="number"
          value={draft.serverPort ?? ''}
          onChange={(e) => set('serverPort', e.target.value ? Number(e.target.value) : undefined)}
          placeholder="25565"
          min={1}
          max={65535}
          error={problems.serverPort ? t('profileForm.serverPortRange') : undefined}
        />
        {/* The span goes on a wrapper: given to `Input` it lands on the field
            inside, where there is no grid for it to span. */}
        <div className="col-span-2">
          <Input
            label={t('profileForm.javaArgs')}
            value={draft.javaArgs ?? ''}
            onChange={(e) => set('javaArgs', e.target.value || undefined)}
            placeholder="-XX:+UseG1GC"
          />
        </div>
      </div>

      {/* Folded away rather than absent: none of it is needed to make a profile
          that works, and all of it is needed by somebody. */}
      <details className="rounded-lg border border-rf-border bg-rf-surface/40 px-3 py-2">
        <summary className="cursor-pointer text-xs font-medium text-rf-text-secondary">
          {t('profileForm.advanced')}
        </summary>
        <div className="grid grid-cols-2 gap-3 pt-3">
          <WindowFields draft={draft} set={set} problem={problems.windowSize} />
          <GameLanguageField draft={draft} set={set} />
          <JavaField draft={draft} set={set} systemJavas={systemJavas} check={javaCheck} />
        </div>
      </details>

      <div className="space-y-2">
        <label htmlFor="profile-notes" className="text-xs font-medium text-rf-text-secondary">
          {t('profileForm.notes')}
        </label>
        <textarea
          id="profile-notes"
          value={draft.notes ?? ''}
          onChange={(e) => set('notes', e.target.value || undefined)}
          rows={3}
          className="w-full rounded-lg border border-rf-border bg-rf-surface px-3 py-2 text-sm text-rf-text placeholder:text-rf-text-muted outline-none focus:border-rf-accent-text transition-colors resize-none"
          placeholder={t('profileForm.notesPlaceholder')}
        />
      </div>

      {saveError && (
        <Banner type="urgent">
          {t('profileForm.saveRefused')} {saveError}
        </Banner>
      )}

      <div className="flex gap-2 pt-2">
        <Button
          onClick={onSave}
          icon={<Save size={14} />}
          loading={saving}
          disabled={
            !draft.name.trim() ||
            hasProblem(problems) ||
            // A new profile takes the newest release once the list has come.
            // Saved before that, it would be made on the version this form
            // falls back to, which is on screen nowhere.
            (isCreate && minecraft.versions.length === 0 && !minecraft.failed) ||
            // The form says in red that this loader has nothing for this
            // version, and used to save the pair all the same.
            (draft.modLoader !== 'vanilla' && builds.none)
          }
        >
          {t('common.save')}
        </Button>
        <Button variant="ghost" onClick={onCancel} icon={<X size={14} />}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}
