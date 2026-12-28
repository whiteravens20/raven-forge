// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { create } from 'zustand';
import type { AuthState } from '@shared/ipc-types';
import { failureText, t } from '../i18n';
import { useNoticeStore } from './notice-store';

const api = window.ravenforge;

/**
 * `null` on success, otherwise the main-process error message to show the user
 * — empty when the failure carried none, which the caller localizes. Returning
 * it rather than swallowing it is the point: main logs the reason and throws,
 * and without this the user clicked a button and saw nothing happen at all.
 */
type AuthResult = Promise<string | null>;

interface AuthStore extends AuthState {
  /**
   * False until the accounts have been asked for and answered once. Before
   * that there is no telling whether anyone is signed in, and "not signed in"
   * is the wrong thing to say about an answer that has not arrived.
   */
  loaded: boolean;
  /** A sign-in started from this window has not come back yet. */
  isAuthenticating: boolean;
  load: () => Promise<void>;
  loginMicrosoft: () => AuthResult;
  loginOffline: (username: string) => AuthResult;
  logout: (accountId: string) => AuthResult;
  setActive: (accountId: string) => AuthResult;
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  accounts: [],
  activeAccountId: null,
  loaded: false,
  isAuthenticating: false,

  load: async () => {
    const result = await api.auth.getState();
    if (!result.success || !result.data) {
      // Said, and the list left as it was: accounts that could not be read are
      // not accounts that were signed out.
      set({ loaded: true });
      useNoticeStore.getState().show(failureText(result, t('accounts.loadFailed')));
      return;
    }
    set({
      accounts: result.data.accounts,
      activeAccountId: result.data.activeAccountId,
      credentialsInPlaintext: result.data.credentialsInPlaintext,
      credentialsFile: result.data.credentialsFile,
      loaded: true,
    });
  },

  loginMicrosoft: async () => {
    set({ isAuthenticating: true });
    try {
      const result = await api.auth.loginMicrosoft();
      // Closing the sign-in window is not a failure to report.
      if (result.code === 'CANCELLED') return null;
      if (!result.success) return failureText(result, '');
      await get().load();
      return null;
    } finally {
      set({ isAuthenticating: false });
    }
  },

  loginOffline: async (username: string) => {
    set({ isAuthenticating: true });
    try {
      const result = await api.auth.loginOffline(username);
      if (!result.success) return failureText(result, '');
      await get().load();
      return null;
    } finally {
      set({ isAuthenticating: false });
    }
  },

  logout: async (accountId: string) => {
    const result = await api.auth.logout(accountId);
    // Read back either way: a sign-out that failed half-way has still changed
    // something, and the list has to show what is actually there.
    await get().load();
    return result.success ? null : failureText(result, '');
  },

  setActive: async (accountId: string) => {
    const result = await api.auth.setActive(accountId);
    // Only once main has agreed. It used to be marked active here whatever the
    // answer, so a refusal left the page showing an account the launcher was
    // not going to play as.
    if (!result.success) return failureText(result, '');
    set({ activeAccountId: accountId });
    return null;
  },
}));

// Main broadcasts this whenever it changes auth state on its own — most
// importantly the silent token refresh at launch time, which no UI action
// triggers. Without this the account list only ever updates by accident.
api.on('auth:state-changed', (state) => {
  useAuthStore.setState({
    accounts: state.accounts,
    activeAccountId: state.activeAccountId,
    // As much a part of what changed as the names are: it is a renewal that puts
    // a token into the plain file when the keychain refuses it, or takes it out.
    credentialsInPlaintext: state.credentialsInPlaintext,
    credentialsFile: state.credentialsFile,
    loaded: true,
  });
});
