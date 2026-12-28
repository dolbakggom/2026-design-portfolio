import { useEffect, useRef } from "react";
import { AdminAction } from "../glass/AdminAction";
import { GlassLayer } from "../liquid-glass/glass-layer";
import { AdminIcon, navItems } from "./AdminSupport";
import { ProfilePanel, TimelinePanel, WorksListPanel } from "./AdminPanels";
import WorkEditorPanel from "./WorkEditorPanel";
import { useAdminController } from "./useAdminController";
import "../../styles/admin.css";
import AnalyticsPanel from "./AnalyticsPanel";
import "../../styles/admin/analytics.css";

export default function AdminApp() {
  const {
    activeTab,
    addTimelineItem,
    addWork,
    authenticated,
    clearWorkAsset,
    dismissNotice,
    deleteSelectedWork,
    deleteTimelineItem,
    dragOverWorkId,
    draggedWorkId,
    error,
    finishWorkDrag,
    handleAdminNavClick,
    isMobileAdmin,
    leaveWorkEditorForList,
    loading,
    login,
    loginPending,
    logout,
    message,
    mobileDrawerOpen,
    moveDraggedWork,
    openWorkFromCard,
    profile,
    profileImageUploading,
    resizeWorkPreview,
    saveProfile,
    saveTimeline,
    saveWork,
    selectedWork,
    setMobileDrawerOpen,
    setProfile,
    setSidebarCollapsed,
    setTimeline,
    sidebarCollapsed,
    startWorkDrag,
    startWorkPreviewResize,
    timeline,
    updateWorkLocal,
    uploadAsset,
    uploadProfileImage,
    uploadWorkAsset,
    warning,
    workEditorRef,
    workPreviewWidth,
    works,
    workScreen
  } = useAdminController();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const drawer = authenticated && isMobileAdmin && mobileDrawerOpen;
  useEffect(() => {
    if (!drawer || !sidebar.current) return;
    const panel = sidebar.current;
    const trigger = menuTrigger.current;
    const controls = Array.from(panel.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    const first = controls[0];
    const last = controls.at(-1);
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileDrawerOpen(false);
      if (event.key !== "Tab") return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    panel.addEventListener("keydown", onKey);
    return () => {
      panel.removeEventListener("keydown", onKey);
      requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
    };
  }, [drawer, setMobileDrawerOpen]);

  if (loading) {
    return (
      <main className="admin-shell">
        <p className="admin-loading">Loading admin...</p>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="login-shell">
        <form className="login-panel" onSubmit={login}>
          <img src="/assets/figma/hampenta-logo.svg" width="42" height="48" alt="" />
          <p>Portfolio CMS</p>
          <h1>Admin Login</h1>
          <label>
            Username
            <input name="username" autoComplete="username" disabled={loginPending} required />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" disabled={loginPending} required />
          </label>
          {error ? <div className="admin-alert error" role="alert">{error}</div> : null}
          <AdminAction className="primary-action" type="submit" disabled={loginPending}>{loginPending ? "Signing in..." : "Login"}</AdminAction>
        </form>
      </main>
    );
  }

  return (
    <>
      {message || warning || error ? (
        <div inert={drawer} className={`admin-toast ${error ? "error" : warning ? "warning" : ""}`} role={error ? "alert" : "status"}>
          <span>{error || warning || message}</span>
          {(error || warning) && <button type="button" onClick={dismissNotice} aria-label="알림 닫기">×</button>}
        </div>
      ) : null}
      <main
        className={[
          "admin-shell",
          !isMobileAdmin && sidebarCollapsed ? "is-sidebar-collapsed" : "",
          isMobileAdmin && mobileDrawerOpen ? "is-mobile-drawer-open" : ""
        ].filter(Boolean).join(" ")}
      >
        {isMobileAdmin && mobileDrawerOpen ? (
          <div
            className="admin-drawer-overlay"
            onClick={() => setMobileDrawerOpen(false)}
            aria-hidden="true"
          />
        ) : null}
      <aside className="admin-sidebar" id="admin-menu" ref={sidebar}
        inert={isMobileAdmin && !drawer} role={drawer ? "dialog" : undefined}
        aria-modal={drawer || undefined} aria-label="관리자 메뉴">
        {isMobileAdmin && <button type="button" className="drawer-close" aria-label="Close menu" onClick={() => setMobileDrawerOpen(false)}>×</button>}
        {!isMobileAdmin ? (
          <button
            type="button"
            className="sidebar-toggle"
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-pressed={sidebarCollapsed}
            onClick={() => setSidebarCollapsed((current) => !current)}
          >
            {sidebarCollapsed ? "›" : "‹"}
          </button>
        ) : null}
        <div className="sidebar-brand">
            <img src="/assets/figma/hampenta-logo.svg" width="26" height="30" alt="" />
          <p>Beyond CMS</p>
          <h1>Portfolio Admin</h1>
        </div>
        <nav>
          {navItems.map((item) => (
            <button key={item.tab} type="button" data-glass-host="" aria-current={activeTab === item.tab ? "page" : undefined} className={activeTab === item.tab ? "is-active" : ""} onClick={() => void handleAdminNavClick(item.tab)}>
              {activeTab === item.tab && <GlassLayer surface="hybrid" material="tinted" swell={false} />}
              <span className="nav-icon" aria-hidden="true"><AdminIcon name={item.icon} /></span>
              <span className="nav-label">{item.label}</span>
            </button>
          ))}
        </nav>
        <button type="button" className="ghost-button" onClick={logout}>
          <span className="nav-icon" aria-hidden="true"><AdminIcon name="logout" /></span>
          <span className="nav-label">Logout</span>
        </button>
      </aside>

      <section inert={drawer} className={`admin-content ${activeTab === "works" ? "is-works-tab" : ""}`}>
        <header className="admin-topbar">
          {isMobileAdmin && !(activeTab === "works" && workScreen === "editor") ? (
            <button
              type="button"
              className="admin-hamburger"
              ref={menuTrigger}
              aria-controls="admin-menu"
              aria-label="Open menu"
              aria-expanded={mobileDrawerOpen}
              onClick={() => setMobileDrawerOpen(true)}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M2 5h16M2 10h16M2 15h12" />
              </svg>
            </button>
          ) : null}
          <div className="admin-title-block">
            <p>{activeTab}</p>
            <div className="admin-title-row">
              {activeTab === "works" && workScreen === "editor" ? (
                <button type="button" className="admin-title-back" aria-label="Back to work list" onClick={() => void leaveWorkEditorForList()}>
                  ←
                </button>
              ) : null}
              <h2>{activeTab === "analytics" ? "방문 통계" : activeTab === "profile" ? "자기소개 관리" : activeTab === "timeline" ? "이력 관리" : activeTab === "works" && workScreen === "editor" ? selectedWork?.title || "작업물 편집" : "작업물 관리"}</h2>
            </div>
          </div>
          <div className="admin-topbar-actions">
            {activeTab === "works" && workScreen === "list" ? (
              <AdminAction type="button" className="primary-action" onClick={addWork}>
                Add work
              </AdminAction>
            ) : null}
            {activeTab === "works" && workScreen === "editor" && selectedWork ? (
              <AdminAction type="button" className="primary-action" onClick={() => saveWork(selectedWork)}>
                Save
              </AdminAction>
            ) : null}
            <a href="/" target="_blank" rel="noreferrer">
              View site
            </a>
          </div>
        </header>

        {activeTab === "analytics" ? <AnalyticsPanel /> : null}
        {activeTab === "profile" ? (
          <ProfilePanel
            profile={profile}
            imageUploading={profileImageUploading}
            onChange={setProfile}
            onImageUpload={(file) => void uploadProfileImage(file)}
            onSave={() => void saveProfile()}
          />
        ) : null}

        {activeTab === "timeline" ? (
          <TimelinePanel
            timeline={timeline}
            onChange={setTimeline}
            onAdd={() => void addTimelineItem()}
            onDelete={(id) => void deleteTimelineItem(id)}
            onSave={() => void saveTimeline()}
          />
        ) : null}

        {activeTab === "works" ? (
          workScreen === "list" ? (
            <WorksListPanel
              works={works}
              draggedWorkId={draggedWorkId}
              dragOverWorkId={dragOverWorkId}
              onOpen={openWorkFromCard}
              onDragStart={startWorkDrag}
              onDragOver={moveDraggedWork}
              onDragFinish={finishWorkDrag}
            />
          ) : (
            <WorkEditorPanel
              work={selectedWork}
              previewWidth={workPreviewWidth}
              editorRef={workEditorRef}
              onUpdate={(patch) => {
                if (selectedWork) updateWorkLocal(selectedWork.id, patch);
              }}
              onUploadAsset={uploadWorkAsset}
              onClearAsset={clearWorkAsset}
              onUploadBlockAsset={uploadAsset}
              onDelete={() => void deleteSelectedWork()}
              onResize={resizeWorkPreview}
              onResizeStart={startWorkPreviewResize}
            />
          )
        ) : null}
      </section>
      </main>
    </>
  );
}
