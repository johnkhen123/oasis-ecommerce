import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';

const AuthContext = createContext(null);

const PROFILE_COLUMNS = 'id, org_id, email, full_name, phone, address, avatar_url, role';

/**
 * Session + profile in one place. Every screen asks this context for the role
 * instead of keeping its own copy, so signing out clears the whole UI.
 *
 * Authorization is decided by public.profiles.role, which is written only from
 * the database (handle_new_user trigger) and promoted by the owner in SQL. The
 * browser never decides a role itself; this context only reflects what RLS
 * lets the signed-in user read.
 */
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);

  const mountedRef = useRef(true);
  // Every profile request gets a sequence number. A response that arrives after
  // a sign-out or a different sign-in is discarded instead of overwriting the
  // newer user's state.
  const requestRef = useRef(0);

  const clearProfile = useCallback(() => {
    requestRef.current += 1;
    setProfile(null);
    setProfileError('');
    setProfileLoading(false);
  }, []);

  const loadProfile = useCallback(async (userId) => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;

    if (!userId) {
      clearProfile();
      return null;
    }

    setProfileLoading(true);

    const { data, error } = await supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('id', userId)
      .maybeSingle();

    if (!mountedRef.current || requestRef.current !== requestId) return null;

    setProfileLoading(false);

    if (error) {
      console.error('Could not load profile:', error.message);
      setProfile(null);
      const schemaMissing =
        error.code === 'PGRST205' ||
        error.code === '42P01' ||
        /could not find the table 'public\.profiles'/i.test(error.message);
      setProfileError(
        schemaMissing
          ? 'The database schema is not set up yet: public.profiles does not exist. Apply the migrations in supabase/migrations, then sign in again.'
          : error.message
      );
      return null;
    }

    if (!data) {
      // Authenticated but no profile row: fail closed. This is what an account
      // created before the profiles trigger looks like, and it must never be
      // treated as authorized.
      setProfile(null);
      setProfileError('No profile row was found for this account.');
      return null;
    }

    setProfileError('');
    setProfile(data);
    return data;
  }, [clearProfile]);

  useEffect(() => {
    mountedRef.current = true;

    const applySession = async (nextSession) => {
      if (!mountedRef.current) return;
      setSession(nextSession ?? null);
      await loadProfile(nextSession?.user?.id);
    };

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (error) throw error;
        return applySession(data?.session);
      })
      .catch((error) => {
        console.error('Could not restore the session:', error?.message ?? error);
        if (!mountedRef.current) return;
        setSession(null);
        clearProfile();
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mountedRef.current) return;

      if (event === 'SIGNED_OUT' || !nextSession) {
        setSession(null);
        clearProfile();
        return;
      }

      // Supabase runs this callback while it holds its auth lock. Awaiting
      // another supabase call inside it can deadlock the client, so the profile
      // query is deferred to the next task.
      setTimeout(() => {
        applySession(nextSession);
      }, 0);
    });

    return () => {
      mountedRef.current = false;
      listener.subscription.unsubscribe();
    };
  }, [loadProfile, clearProfile]);

  const signIn = useCallback(
    async (email, password) => {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
      });

      if (error) return { data, error };

      // Resolve the role before the caller hides the login screen, so the
      // dashboard is never rendered while the role is still unknown.
      await loadProfile(data?.user?.id);
      return { data, error: null };
    },
    [loadProfile]
  );

  const signUp = useCallback(
    (email, password, metadata) =>
      supabase.auth.signUp({ email, password, options: { data: metadata } }),
    []
  );

  const signOut = useCallback(async () => {
    // Lock the UI immediately, then revoke the session server-side. If the
    // network call fails the local session is still dropped, so a shared admin
    // machine is never left unlocked.
    setSession(null);
    clearProfile();

    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error('Could not end the session on the server:', error.message);
      await supabase.auth.signOut({ scope: 'local' });
    }
    return { error };
  }, [clearProfile]);

  const refreshProfile = useCallback(
    () => loadProfile(session?.user?.id),
    [loadProfile, session?.user?.id]
  );

  const value = useMemo(() => {
    const role = profile?.role ?? null;
    return {
      session,
      user: session?.user ?? null,
      profile,
      profileError,
      profileLoading,
      role,
      // The Clothing Admin Dashboard is manager-only. `staff` is part of the
      // database role model but is not granted the admin panel.
      isManager: role === 'manager',
      isStaff: role === 'staff',
      isCustomer: role === 'customer',
      loading,
      signIn,
      signUp,
      signOut,
      refreshProfile
    };
  }, [
    session,
    profile,
    profileError,
    profileLoading,
    loading,
    signIn,
    signUp,
    signOut,
    refreshProfile
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
