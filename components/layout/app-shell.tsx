"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import * as Icons from "lucide-react";
import { canAccessModule, getNavigationModules, type getVisibleModules, roleLabels } from "@/lib/modules";
import { AccountMenu } from "@/components/layout/account-menu";
import { createClient } from "@/lib/supabase/client";
import { toUiRole, type UiRole } from "@/lib/auth/roles";
import { readActiveSchoolAccess, SchoolAccessDeniedError } from "@/lib/auth/access";
import { loginPath, mfaPath, StaffMfaRequiredError } from "@/lib/auth/staff-mfa";
import { WorkspaceSkeleton } from "@/components/ui/skeleton";
import { BrandWordmark } from "@/components/ui/brand-logo";
import { guardianAttendancePath, guardianNotificationsPath } from "@/lib/attendance/family";
import { FamilyNotificationBell } from "@/components/notifications/family-notification-bell";

type ModuleItem = Pick<ReturnType<typeof getVisibleModules>[number], "key" | "label" | "icon"> & { group: string };

const groups = ["People", "Academics", "Assessment", "Finance", "Communication", "Operations", "System"];
const navigationStorageKey = "sms-navigation-collapsed-groups";
const quickLinks: Record<UiRole, readonly string[]> = {
  admin: ["students", "attendance", "fees"],
  principal: ["students", "attendance", "notices"],
  teacher: ["attendance", "homework", "profile"],
  finance: ["fees", "invoices", "finance-reports"],
  reception: ["notices"],
  student: ["attendance", "homework", "invoices"],
  parent: ["attendance", "invoices", "notices"],
};
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";
const press = "motion-safe:transition-[background-color,color,scale] motion-safe:duration-100 motion-safe:active:scale-[.98]";
const iconButton = `min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] lg:min-h-9 lg:min-w-9 ${press} ${focus}`;
const navLink = `flex min-h-9 items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[14px] motion-safe:transition-colors ${focus}`;
const activeLink = "bg-[var(--primary-soft)] font-semibold text-[var(--primary)]";
const idleLink = "text-[var(--text)] hover:bg-[var(--surface-2)] [&_svg]:text-[var(--muted)]";

function moduleHref(role: UiRole, key: string) {
  if (key === "exams" && (role === "student" || role === "parent")) return `/modules/exams?view=${role === "parent" ? "guardian" : "student"}`;
  if (role === "parent" && key === "attendance") return guardianAttendancePath;
  if (role === "parent" && key === "notifications") return guardianNotificationsPath;
  // Every guardian link keeps guardian scope, so a teacher who is also a guardian is not switched into the staff workspace.
  if (role === "parent") return `/modules/${key}?view=guardian`;
  return `/modules/${key}`;
}

function Navigation({ role, modules, currentKey, collapsedGroups, closedActiveGroup, onToggle, onNavigate }: {
  role: UiRole;
  modules: ModuleItem[];
  currentKey?: string;
  collapsedGroups: string[];
  closedActiveGroup?: string;
  onToggle: (group: string, open: boolean, active: boolean) => void;
  onNavigate?: () => void;
}) {
  const teachingOnly = role === "teacher" && modules.every((item) => canAccessModule("teacher", item.key));
  const navigationGroups = teachingOnly ? ["Teaching"] : groups;
  const baseId = useId();
  return (
    <nav aria-label="Workspace pages" className="space-y-4 px-3 pb-4">
      <Link href="/dashboard" aria-current={currentKey === "dashboard" ? "page" : undefined} onClick={onNavigate}
        className={`${navLink} ${currentKey === "dashboard" ? activeLink : idleLink}`}>
        <Icons.LayoutDashboard aria-hidden="true" size={18} strokeWidth={1.75} />
        Dashboard
      </Link>
      {navigationGroups.map((group) => {
        const items = modules.filter((item) => teachingOnly || item.group === group);
        if (!items.length) return null;
        const active = items.some((item) => item.key === currentKey);
        const open = active ? closedActiveGroup !== group : !collapsedGroups.includes(group);
        const groupId = `${baseId}-${group}`;
        return (
          <div key={group} role="group" aria-labelledby={groupId} className="space-y-0.5">
            <button type="button" id={groupId} aria-expanded={open} aria-controls={`${groupId}-links`}
              className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2.5 text-left text-xs font-semibold text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] ${focus}`}
              onClick={() => onToggle(group, open, active)}>
              {group}
              {open ? <Icons.ChevronDown aria-hidden="true" size={14} /> : <Icons.ChevronRight aria-hidden="true" size={14} />}
            </button>
            <div id={`${groupId}-links`} hidden={!open} className="space-y-0.5">{items.map((item) => {
              const Icon = Icons[item.icon];
              const selected = currentKey === item.key;
              return (
                <Link key={item.key} href={moduleHref(role, item.key)} aria-current={selected ? "page" : undefined}
                  onClick={onNavigate}
                  className={`${navLink} ${selected ? activeLink : idleLink}`}>
                  <Icon aria-hidden="true" size={18} strokeWidth={1.75} className="shrink-0" />
                  <span className="min-w-0 flex-1 leading-5">{item.label}</span>
                </Link>
              );
            })}</div>
          </div>
        );
      })}
    </nav>
  );
}

function readCollapsedGroups(): string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(navigationStorageKey) ?? "[]");
    return Array.isArray(saved) ? saved.filter((group): group is string => typeof group === "string") : [];
  } catch {
    return [];
  }
}

function displayIdentity(user: { id?: string; email?: string; user_metadata?: unknown } | null | undefined) {
  const metadata = user?.user_metadata && typeof user.user_metadata === "object" && !Array.isArray(user.user_metadata)
    ? user.user_metadata as Record<string, unknown> : {};
  const rawName = typeof metadata.full_name === "string" && metadata.full_name.trim() ? metadata.full_name
    : typeof metadata.name === "string" ? metadata.name : "";
  return { id: user?.id ?? "", email: user?.email ?? "", name: rawName.replace(/\s+/g, " ").trim().slice(0, 80) };
}

export function AppShell({ children, role, userId, overviewSchoolId }: {
  children: ReactNode; role: UiRole; userId?: string; overviewSchoolId?: string;
}) {
  const path = usePathname();
  const router = useRouter();
  const [supabase] = useState(createClient);
  const [signingOut, setSigningOut] = useState(false);
  const [identity, setIdentity] = useState({ id: userId ?? "", email: "", name: "" });
  const [logoutError, setLogoutError] = useState("");
  const [accountChanged, setAccountChanged] = useState(false);
  const [security, setSecurity] = useState<"checking" | "ready" | "error">("checking");
  const [verifiedOnce, setVerifiedOnce] = useState(false);
  const [schoolRoles, setSchoolRoles] = useState<(UiRole | null)[]>([]);
  const accessFingerprint = useRef("");
  const accountOwner = useRef(userId ?? "");
  const [query, setQuery] = useState("");
  const logoutPending = useRef(false);
  const menuDialog = useRef<HTMLDialogElement>(null);
  const searchDialog = useRef<HTMLDialogElement>(null);
  const shortcut = useSyncExternalStore(() => () => {}, () => /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K", () => "Ctrl K");
  const [collapsedGroups, setCollapsedGroups] = useState(readCollapsedGroups);
  const [closedActive, setClosedActive] = useState<{ path: typeof path; group: string }>();

  if (closedActive && closedActive.path !== path) setClosedActive(undefined);

  function toggleNavigationGroup(group: string, open: boolean, active: boolean) {
    if (active) setClosedActive(open ? { path, group } : undefined);
    const next = collapsedGroups.filter((collapsed) => collapsed !== group);
    if (open) next.push(group);
    setCollapsedGroups(next);
    try {
      window.localStorage.setItem(navigationStorageKey, JSON.stringify(next));
    } catch { /* The menu remains usable when storage is unavailable. */ }
  }

  useEffect(() => {
    let active = true, generation = 0, verified = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // quiet: re-verify behind the page already shown (e.g. returning to the tab); only a real change replaces it.
    async function check(quiet = false) {
      const version = ++generation;
      if (!quiet || !verified) setSecurity("checking");
      try {
        const access = await readActiveSchoolAccess(supabase).catch((failure: unknown) => {
          if (overviewSchoolId && path === "/dashboard" && role === "admin" && failure instanceof StaffMfaRequiredError
            && failure.status.dashboard_allowed && failure.status.user_id === userId
            && failure.status.profile_school_id === overviewSchoolId) {
            return { userId: failure.status.user_id, profileSchoolId: overviewSchoolId, roles: failure.status.roles };
          }
          throw failure;
        });
        if (!active || generation !== version) return;
        if (!access) {
          setSecurity("error");
          router.replace(loginPath(`${window.location.pathname}${window.location.search}`));
          return;
        }
        if ((accountOwner.current && access.userId !== accountOwner.current)
          || (overviewSchoolId && access.profileSchoolId !== overviewSchoolId)
          || !access.roles.some((row) => toUiRole(row.role) === role)) {
          setAccountChanged(true); return;
        }
        const fingerprint = JSON.stringify([access.userId, access.profileSchoolId, [...access.roles].sort((a, b) => `${a.role}:${a.school_id}`.localeCompare(`${b.role}:${b.school_id}`))]);
        if (accessFingerprint.current && fingerprint !== accessFingerprint.current) { setAccountChanged(true); return; }
        accessFingerprint.current = fingerprint;
        setSchoolRoles(access.roles.filter((row) => row.school_id === access.profileSchoolId).map((row) => toUiRole(row.role)));
        verified = true;
        setVerifiedOnce(true);
        setSecurity("ready");
      } catch (failure) {
        if (!active || generation !== version) return;
        if (failure instanceof StaffMfaRequiredError) {
          setSecurity("error");
          router.replace(mfaPath(`${window.location.pathname}${window.location.search}`)); return;
        }
        // A read that failed behind the verified page keeps it; a definite "no" still replaces it.
        if (!quiet || !verified || failure instanceof SchoolAccessDeniedError) setSecurity("error");
      }
    }
    const focus = () => { void check(true); };
    const visible = () => { if (document.visibilityState === "visible") void check(true); };
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      // Supabase repeats SIGNED_IN / TOKEN_REFRESHED for the same user every time the tab becomes visible.
      const quiet = event !== "SIGNED_OUT" && !!accountOwner.current && session?.user.id === accountOwner.current;
      generation += 1; clearTimeout(timer);
      if (!quiet) setSecurity("checking");
      // Signing out is not a way back to this page: go to a clean sign-in (a silent session loss in check() keeps next).
      if (event === "SIGNED_OUT") { setSecurity("error"); router.replace("/login"); return; }
      // Never await Auth inside its own event callback.
      timer = setTimeout(() => { void check(quiet); }, 0);
    });
    window.addEventListener("focus", focus); document.addEventListener("visibilitychange", visible);
    void check();
    return () => { active = false; generation += 1; clearTimeout(timer); subscription.unsubscribe(); window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", visible); };
  }, [overviewSchoolId, path, role, router, supabase, userId]);

  useEffect(() => {
    let active = true;
    let identityVersion = 0;
    function acceptIdentity(user: { id?: string; email?: string; user_metadata?: unknown } | null | undefined) {
      if (!active) return;
      if (accountOwner.current && user?.id !== accountOwner.current) {
        setIdentity({ id: "", name: "", email: "" });
        setAccountChanged(true);
        return;
      }
      if (user?.id) accountOwner.current = user.id;
      setIdentity(displayIdentity(user));
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      identityVersion += 1;
      acceptIdentity(session?.user);
    });
    const requestVersion = identityVersion;
    void supabase.auth.getUser().then(({ data, error }) => {
      if (identityVersion === requestVersion) acceptIdentity(error ? null : data.user);
    }, () => {
      if (identityVersion === requestVersion) acceptIdentity(null);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, [supabase]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      const dialog = searchDialog.current;
      if (!dialog || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (menuDialog.current?.open) menuDialog.current.close();
      if (!dialog.open) dialog.showModal();
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  async function handleLogout() {
    if (logoutPending.current) return;
    logoutPending.current = true;
    setSigningOut(true);
    setLogoutError("");
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      if (menuDialog.current?.open) menuDialog.current.close();
      router.replace("/login");
      router.refresh();
    } catch {
      setLogoutError("Sign out failed. Please try again.");
    } finally {
      logoutPending.current = false;
      setSigningOut(false);
    }
  }

  const visibleModules = getNavigationModules(role, schoolRoles);
  const moduleKey = path?.split("/")[2];
  const currentKey = path === "/account/settings" ? "account-settings" : path === "/dashboard" ? "dashboard" : moduleKey === "result-report"
    || ((role === "parent" || role === "student") && moduleKey === "published-results") ? "results" : moduleKey;
  const currentModule = visibleModules.find((item) => item.key === currentKey);
  const navigation = { role, modules: visibleModules, currentKey, collapsedGroups, closedActiveGroup: closedActive?.group, onToggle: toggleNavigationGroup };
  const mobileModules = quickLinks[role].flatMap((key) => {
    const item = visibleModules.find((candidate) => candidate.key === key);
    return item ? [item] : [];
  });
  const searchTerm = query.trim().toLowerCase();
  const pages = [
    { label: "Dashboard", group: "Workspace", href: "/dashboard" },
    { label: "Account settings", group: "Account", href: "/account/settings" },
    ...visibleModules.map((item) => ({ label: item.label, group: item.group, href: moduleHref(role, item.key) })),
  ];
  const matches = pages.filter((page) => `${page.label} ${page.group}`.toLowerCase().includes(searchTerm));
  const displayName = identity.name || roleLabels[role];
  const initials = displayName.split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => Array.from(part)[0].toUpperCase()).join("") || "U";
  const notificationKey = (role === "parent" || role === "student") && visibleModules.some((item) => item.key === "notifications") ? "notifications"
    : visibleModules.some((item) => item.key === "notices") ? "notices" : null;
  const profileIdentity = <>
    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--primary-soft)] text-xs font-semibold text-[var(--primary)]">{initials}</span>
    <span className="hidden min-w-0 text-left leading-tight xl:block"><span className="block max-w-36 truncate text-[13px] font-semibold">{displayName}</span><span className="block text-xs muted">{identity.name ? roleLabels[role] : "School workspace"}</span></span>
  </>;

  if (accountChanged) return <main className="grid min-h-screen place-items-center bg-[var(--bg)] p-6">
    <section className="card max-w-lg space-y-4 p-6">
      <h1 className="page-title">Your sign-in changed</h1>
      <p role="status" className="text-sm muted">Reopen the workspace to verify the current account and school access.</p>
      <a href="/dashboard" className="btn btn-primary">Reopen workspace</a>
    </section>
  </main>;

  if (security === "checking" && !verifiedOnce) return <WorkspaceSkeleton />;
  if (security === "error") return <main className="grid min-h-screen place-items-center bg-[var(--bg)] p-6"><section className="card max-w-lg space-y-4 p-6"><h1 className="page-title">Account security unavailable</h1><p role="alert" className="text-sm muted">Your current access could not be verified. Reopen the workspace before continuing.</p><a href="/dashboard" className="btn btn-primary">Reopen workspace</a></section></main>;

  const checking = security === "checking";
  return (
    <div className="relative min-h-dvh bg-[var(--bg)]">
      {checking && <WorkspaceSkeleton label="Verifying current account access…" />}
      {!checking && <a href="#workspace-main" className={`sr-only z-50 rounded-[var(--radius-sm)] bg-[var(--surface)] p-3 font-semibold focus:not-sr-only focus:fixed focus:left-3 focus:top-3 ${focus}`}>Skip to workspace</a>}
      {!checking && <div className="absolute inset-y-0 left-0 z-30 hidden w-[248px] border-r border-[var(--border)] bg-[var(--surface)] lg:block">
        <aside aria-label="Desktop sidebar" className="sticky top-0 flex h-dvh flex-col">
          <div className="flex h-14 shrink-0 items-center border-b border-[var(--border)] px-5"><BrandWordmark /></div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-3">
            <Navigation {...navigation} />
          </div>
        </aside>
      </div>}

      <div className="min-w-0 lg:pl-[248px]" hidden={checking} inert={checking}>
        {!checking && <header className="sticky top-0 z-20 h-14 border-b border-[var(--border)] bg-[var(--surface)]">
          <div className="mx-auto flex h-full w-full max-w-[1280px] items-center gap-2 px-4 sm:px-6 lg:px-8">
            <button type="button" aria-label="Open workspace menu" aria-haspopup="dialog" aria-controls="workspace-menu"
              className={`inline-flex ${iconButton} lg:hidden`} onClick={(event) => { event.currentTarget.focus(); menuDialog.current?.showModal(); }}>
              <Icons.Menu aria-hidden="true" size={18} />
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
              <span className="hidden shrink-0 items-center gap-2 muted xl:flex">{roleLabels[role]}<Icons.ChevronRight aria-hidden="true" size={12} /></span>
              <span className="hidden shrink-0 items-center gap-2 muted md:flex">{currentModule?.group ?? "Workspace"}<Icons.ChevronRight aria-hidden="true" size={12} /></span>
              <p className="truncate text-[14px] font-semibold">{currentKey === "account-settings" ? "Account settings" : currentModule?.label ?? "Dashboard"}</p>
            </div>
            <button type="button" aria-label="Find a page" aria-haspopup="dialog" aria-controls="workspace-search" aria-keyshortcuts="Control+k Meta+k"
              className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-[13px] text-[var(--muted)] hover:text-[var(--text)] lg:min-h-9 lg:w-[208px] lg:justify-start ${press} ${focus}`}
              onClick={(event) => { event.currentTarget.focus(); searchDialog.current?.showModal(); }}>
              <Icons.Search aria-hidden="true" size={16} />
              <span className="hidden sm:inline">Find a page</span>
              <kbd aria-hidden="true" className="ml-auto hidden rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-1.5 font-sans text-xs lg:inline">{shortcut}</kbd>
            </button>
            {notificationKey === "notifications" && (role === "parent" || role === "student") && identity.id
              ? <FamilyNotificationBell userId={identity.id} role={role} className={iconButton} />
              : notificationKey && <Link href={moduleHref(role, notificationKey)} aria-label={notificationKey === "notifications" ? "Open notifications" : "Notices and circulars"} className={`inline-flex ${iconButton}`}><Icons.Bell aria-hidden="true" size={18} strokeWidth={1.75} /></Link>}
            <AccountMenu key={`${path}:${identity.email}`} identity={profileIdentity} name={displayName} email={identity.email} onLogout={handleLogout} signingOut={signingOut} />
          </div>
        </header>}
        <main id="workspace-main" tabIndex={-1} className="mx-auto min-w-0 max-w-[1280px] px-4 pb-28 pt-6 focus-visible:outline-offset-[-2px] sm:px-6 lg:px-8 lg:pb-8">
          {logoutError && <p role="alert" className="notice notice-error mb-6">{logoutError}</p>}
          {children}
        </main>
      </div>

      {!checking && <nav aria-label="Mobile shortcuts" className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 flex gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-1.5 lg:hidden">
        <Link href="/dashboard" aria-current={currentKey === "dashboard" ? "page" : undefined}
          className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1 text-xs ${currentKey === "dashboard" ? activeLink : idleLink} ${focus}`}>
          <Icons.Home aria-hidden="true" size={18} />Home
        </Link>
        {mobileModules.map((item) => {
          const Icon = Icons[item.icon];
          const selected = currentKey === item.key;
          const label = item.key === "finance-reports" ? "Reports" : item.key === "attendance" ? "Attend" : item.label;
          return (
            <Link key={item.key} href={moduleHref(role, item.key)} aria-label={item.label} aria-current={selected ? "page" : undefined}
              className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1 text-xs ${selected ? activeLink : idleLink} ${focus}`}>
              <Icon aria-hidden="true" size={18} /><span className="max-w-full truncate">{label}</span>
            </Link>
          );
        })}
        <button type="button" aria-haspopup="dialog" aria-controls="workspace-menu"
          className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1 text-xs hover:bg-[var(--surface-2)] muted ${focus}`}
          onClick={(event) => { event.currentTarget.focus(); menuDialog.current?.showModal(); }}>
          <Icons.Ellipsis aria-hidden="true" size={18} />More
        </button>
      </nav>}

      {!checking && <dialog ref={menuDialog} id="workspace-menu" role="dialog" aria-modal="true" aria-labelledby="workspace-menu-title"
        className="fixed inset-y-0 left-0 right-auto m-0 h-dvh max-h-none w-full max-w-[360px] border-r border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--text)] shadow-[var(--shadow-pop)] backdrop:bg-[var(--overlay)]"
        onClick={(event) => { if (event.target === event.currentTarget) menuDialog.current?.close(); }}>
        <div className="flex h-full flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] p-4">
            <h2 id="workspace-menu-title" className="text-base font-semibold">Workspace menu</h2>
            <button type="button" className={`inline-flex ${iconButton}`} aria-label="Close workspace menu" onClick={() => menuDialog.current?.close()}><Icons.X aria-hidden="true" size={18} /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-4">
            <Navigation {...navigation} onNavigate={() => menuDialog.current?.close()} />
          </div>
        </div>
      </dialog>}

      {!checking && <dialog ref={searchDialog} id="workspace-search" role="dialog" aria-modal="true" aria-labelledby="workspace-search-title" onClose={() => setQuery("")}
        className="fixed inset-x-0 top-[min(12vh,6rem)] bottom-auto mx-auto my-0 max-h-[75dvh] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--text)] shadow-[var(--shadow-pop)] backdrop:bg-[var(--overlay)]"
        onClick={(event) => { if (event.target === event.currentTarget) searchDialog.current?.close(); }}>
        <div className="flex max-h-[75dvh] flex-col">
          <form role="search" className="shrink-0 space-y-3 border-b border-[var(--border)] p-4" onSubmit={(event) => {
            event.preventDefault();
            if (!matches[0]) return;
            searchDialog.current?.close();
            router.push(matches[0].href);
          }}>
            <h2 id="workspace-search-title" className="text-base font-semibold">Find a page</h2>
            <div className="flex items-center gap-2">
              <input type="search" aria-label="Search workspace pages" placeholder="Search by page or section" value={query}
                onChange={(event) => setQuery(event.target.value)} className="field min-w-0 flex-1" />
              <button type="button" className={`inline-flex ${iconButton}`} aria-label="Close page search" onClick={() => searchDialog.current?.close()}><Icons.X aria-hidden="true" size={18} /></button>
            </div>
          </form>
          <div className="min-h-0 overflow-y-auto overscroll-contain p-2">
            {matches.length ? matches.map((page) => (
              <Link key={page.href} href={page.href} onClick={() => searchDialog.current?.close()}
                className={`flex min-h-11 items-center justify-between gap-3 rounded-[var(--radius-sm)] px-3 py-2 text-[15px] hover:bg-[var(--surface-2)] ${focus}`}>
                <span>{page.label}</span><span className="shrink-0 text-[13px] muted">{page.group}</span>
              </Link>
            )) : <p role="status" className="p-4 text-sm muted">No pages match your search.</p>}
          </div>
        </div>
      </dialog>}
    </div>
  );
}
