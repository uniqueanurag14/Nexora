import React, { useState, useEffect, useRef, useMemo } from 'react';
import { MenuItem } from '../types';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { NexoraLogo } from './NexoraLogo';
import { PRIORITY_SECTIONS_META, getMenuDescription } from '../../shared/rbacNavigation';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  Network,
  Monitor,
  CheckSquare,
  BarChart2,
  Package,
  FolderTree,
  Layers,
  TrendingUp,
  ArrowLeftRight,
  AlertTriangle,
  Truck,
  Building2,
  Contact,
  MessageSquare,
  ShoppingCart,
  FileText,
  Reply,
  CheckCircle,
  ClipboardCheck,
  Inbox,
  Hash,
  AlertCircle,
  Sliders,
  PieChart,
  FileSpreadsheet,
  Settings,
  SlidersHorizontal,
  Bell,
  ShieldCheck,
  ShieldAlert,
  Shield,
  Key,
  Briefcase,
  Database,
  Smartphone,
  User,
  KeyRound,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeft,
  X,
  Circle,
  Lock,
  Globe,
  Mail,
  Sparkles,
  Warehouse,
  Activity,
  Cog,
  PackageCheck,
  Trophy,
} from 'lucide-react';

const ICON_MAP: Record<string, React.ElementType> = {
  Warehouse,
  LayoutDashboard,
  Users,
  UserCheck,
  Shield,
  Key,
  Briefcase,
  Network,
  Monitor,
  CheckSquare,
  BarChart2,
  Package,
  FolderTree,
  Layers,
  TrendingUp,
  ArrowLeftRight,
  AlertTriangle,
  Truck,
  Building2,
  Contact,
  MessageSquare,
  ShoppingCart,
  FileText,
  Reply,
  CheckCircle,
  ClipboardCheck,
  Inbox,
  Hash,
  AlertCircle,
  Sliders,
  PieChart,
  FileSpreadsheet,
  Settings,
  SlidersHorizontal,
  Bell,
  ShieldCheck,
  ShieldAlert,
  Database,
  Smartphone,
  User,
  KeyRound,
  Globe,
  Mail,
  Sparkles,
  Activity,
  Cog,
  PackageCheck,
  Trophy,
};

interface SidebarProps {
  currentRoute: string;
  onNavigate: (route: string) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
}

function isRouteMatch(itemRoute: string, currentRoute: string): boolean {
  if (!itemRoute || !currentRoute) return false;
  if (itemRoute === currentRoute) return true;
  if (itemRoute === '/users' && (currentRoute === '/administration/users' || currentRoute === '/admin/users')) return true;
  if (itemRoute === '/roles' && (currentRoute === '/administration/roles' || currentRoute === '/admin/roles')) return true;
  if (itemRoute === '/permissions' && (currentRoute === '/administration/permissions' || currentRoute === '/admin/permissions')) return true;
  if (itemRoute === '/access-management' && currentRoute === '/administration/access') return true;
  if (
    itemRoute === '/administration/departments' &&
    (currentRoute === '/departments' ||
      currentRoute === '/admin/departments' ||
      currentRoute === '/workforce/performance/departments')
  ) {
    return true;
  }
  if (itemRoute === '/settings/general' && (currentRoute === '/settings' || currentRoute === '/settings/overview' || currentRoute === '/admin/settings')) {
    return true;
  }
  if (itemRoute === '/settings/sessions' && currentRoute === '/settings/active-sessions') return true;
  if (itemRoute === '/settings/active-sessions' && currentRoute === '/settings/sessions') return true;
  if (itemRoute === '/settings/backups' && currentRoute === '/settings/database-backups') return true;
  if (itemRoute === '/settings/database-backups' && currentRoute === '/settings/backups') return true;
  return false;
}

function isMenuBranchActive(item: MenuItem, currentRoute: string): boolean {
  if (isRouteMatch(item.route, currentRoute)) return true;
  if (item.id === 12 && currentRoute.startsWith('/settings')) return true;
  if (item.children && item.children.length > 0) {
    return item.children.some((c) => isMenuBranchActive(c, currentRoute));
  }
  return false;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentRoute,
  onNavigate,
  isCollapsed,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile,
}) => {
  const { branding, user, hasActiveRole, isSuperAdmin, hasAnyPermission, hasMenu } = useAuth();
  const canOpenDashboard =
    hasActiveRole && (isSuperAdmin || (hasMenu('dashboard') && hasAnyPermission(['dashboard.view', 'menu.dashboard'])));
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [rbacTick, setRbacTick] = useState(0);
  const [openAccordions, setOpenAccordions] = useState<Record<number, boolean>>({});
  const [openSubAccordions, setOpenSubAccordions] = useState<Record<number, boolean>>({});
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    Object.entries(PRIORITY_SECTIONS_META).forEach(([k, meta]) => {
      init[k] = meta.defaultExpanded;
    });
    return init;
  });
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const handleRbacUpdated = () => setRbacTick((t) => t + 1);
    window.addEventListener('nexora:rbac-updated', handleRbacUpdated);
    return () => window.removeEventListener('nexora:rbac-updated', handleRbacUpdated);
  }, []);

  const drawerRef = useRef<HTMLElement>(null);
  const lastActiveElementRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isMobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isMobileOpen) {
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobileOpen, onCloseMobile]);

  useEffect(() => {
    if (isMobileOpen) {
      lastActiveElementRef.current = document.activeElement as HTMLElement;
      const timer = setTimeout(() => {
        const focusable = drawerRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable && focusable.length > 0) {
          focusable[0].focus();
        }
      }, 50);
      return () => clearTimeout(timer);
    } else if (lastActiveElementRef.current) {
      try {
        lastActiveElementRef.current.focus();
      } catch {}
    }
  }, [isMobileOpen]);

  const handleKeyDownTrap = (e: React.KeyboardEvent) => {
    if (!isMobileOpen || e.key !== 'Tab') return;
    const focusable = drawerRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  useEffect(() => {
    let mounted = true;
    const fetchMenu = async () => {
      try {
        const res = await api.getNavigationMenu();
        if (mounted && res.success && res.data) {
          setMenus(res.data);

          const initialOpen: Record<number, boolean> = {};
          const initialSubOpen: Record<number, boolean> = {};
          const activeSections: Record<string, boolean> = {};

          res.data.forEach((parent) => {
            const branchActive = isMenuBranchActive(parent, currentRoute);
            if (branchActive && parent.section_key) {
              activeSections[parent.section_key] = true;
            }
            if (parent.children) {
              parent.children.forEach((c) => {
                if (isMenuBranchActive(c, currentRoute)) {
                  initialOpen[parent.id] = true;
                  if (parent.section_key) {
                    activeSections[parent.section_key] = true;
                  }
                }
                if (c.children && c.children.some((gc) => isMenuBranchActive(gc, currentRoute))) {
                  initialOpen[parent.id] = true;
                  initialSubOpen[c.id] = true;
                  if (parent.section_key) {
                    activeSections[parent.section_key] = true;
                  }
                }
              });
            }
          });

          if (currentRoute.startsWith('/settings')) {
            const settingsParent = res.data.find((m) => m.id === 12 || m.label.toLowerCase() === 'settings');
            if (settingsParent) {
              initialOpen[settingsParent.id] = true;
              if (settingsParent.section_key) activeSections[settingsParent.section_key] = true;
            }
          }

          setOpenAccordions((prev) => ({ ...prev, ...initialOpen }));
          setOpenSubAccordions((prev) => ({ ...prev, ...initialSubOpen }));
          if (Object.keys(activeSections).length > 0) {
            setOpenSections((prev) => ({ ...prev, ...activeSections }));
          }
        }
      } catch (err) {
        console.error('Failed to load navigation menu:', err);
      } finally {
        if (mounted) setIsLoading(false);
      }
    };

    fetchMenu();
    return () => {
      mounted = false;
    };
  }, [
    currentRoute,
    rbacTick,
    user?.id,
    user?.role,
    user?.roles?.join(','),
    user?.active_roles?.join(','),
    user?.has_active_role,
    user?.menus?.join(','),
    user?.permissions?.join(','),
  ]);

  const sections = useMemo(() => {
    const grouped = new Map<
      string,
      { key: string; title: string; order: number; items: MenuItem[] }
    >();

    for (const item of menus) {
      const key = item.section_key || 'other';
      const meta = PRIORITY_SECTIONS_META[key];
      const title = item.section_title || meta?.title || 'Navigation';
      const order = item.section_order ?? meta?.order ?? 99;
      if (!grouped.has(key)) {
        grouped.set(key, { key, title, order, items: [] });
      }
      grouped.get(key)!.items.push(item);
    }

    return Array.from(grouped.values()).sort((a, b) => a.order - b.order);
  }, [menus]);

  const toggleAccordion = (id: number) => {
    setOpenAccordions((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const handleItemClick = (item: MenuItem) => {
    if (item.children && item.children.length > 0) {
      if (isCollapsed) {
        onToggleCollapse();
      }
      toggleAccordion(item.id);

      if (item.id === 12 || item.label.toLowerCase() === 'settings') {
        const firstChild = item.children[0];
        const targetRoute = firstChild ? firstChild.route : '/settings/general';
        onNavigate(targetRoute);
      }
    } else {
      onNavigate(item.route);
      onCloseMobile();
    }
  };

  const renderIcon = (iconName: string, className = 'w-4 h-4') => {
    const Component = ICON_MAP[iconName] || Circle;
    return <Component className={className} />;
  };

  const renderMenuNode = (item: MenuItem) => {
    const hasChildren = Boolean(item.children && item.children.length > 0);
    const isActive = isMenuBranchActive(item, currentRoute);
    const isOpen = !!openAccordions[item.id];
    const submenuId = `submenu-${item.id}`;
    const showRailOnly = isCollapsed && !isMobileOpen;

    return (
      <div key={item.id} className="relative group">
        <button
          type="button"
          onClick={() => handleItemClick(item)}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
            isActive
              ? 'bg-sky-50 dark:bg-[#0084CC]/20 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-[#0084CC]/40 font-semibold shadow-2xs'
              : 'text-slate-700 dark:text-slate-300 border border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
          } ${showRailOnly ? 'justify-center px-0 py-2.5' : ''}`}
          title={showRailOnly ? (item.is_implemented ? item.label : `${item.label} (Planned)`) : undefined}
          aria-expanded={hasChildren ? isOpen : undefined}
          aria-controls={hasChildren ? submenuId : undefined}
          aria-current={!hasChildren && isActive ? 'page' : undefined}
        >
          <span
            className={`shrink-0 ${
              isActive
                ? 'text-[#0084CC] dark:text-[#00B8E8]'
                : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
            }`}
          >
            {renderIcon(item.icon, 'w-4 h-4')}
          </span>

          {!showRailOnly && (
            <>
              <span className="flex-1 min-w-0">
                <span className="block truncate">{item.label}</span>
                {!hasChildren && (item.description || getMenuDescription(item.menu_key)) && (
                  <span className="block truncate text-[10px] font-normal text-slate-400 dark:text-slate-500 leading-tight mt-0.5">
                    {item.description || getMenuDescription(item.menu_key)}
                  </span>
                )}
              </span>

              {!item.is_implemented && (
                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 uppercase tracking-wider border border-slate-200 dark:border-slate-700/60">
                  Planned
                </span>
              )}

              {hasChildren && (
                <span className="text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300 shrink-0">
                  {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </span>
              )}
            </>
          )}
        </button>

        {hasChildren && isOpen && !showRailOnly && (
          <div
            id={submenuId}
            className="mt-1 ml-3.5 pl-2.5 border-l border-slate-200 dark:border-slate-800 space-y-0.5"
          >
            {item.children!.map((child) => {
              const hasGrandChildren = Boolean(child.children && child.children.length > 0);
              const isSubActive = isRouteMatch(child.route, currentRoute);
              const isGrandChildActive =
                hasGrandChildren &&
                child.children!.some((gc) => isRouteMatch(gc.route, currentRoute));
              const isSubGroupOpen = openSubAccordions[child.id] !== false;
              const subGroupId = `subgroup-${child.id}`;

              if (hasGrandChildren) {
                return (
                  <div key={child.id} className="pt-1 pb-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenSubAccordions((prev) => ({
                          ...prev,
                          [child.id]: !isSubGroupOpen,
                        }));
                      }}
                      aria-expanded={isSubGroupOpen}
                      aria-controls={subGroupId}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                        isGrandChildActive
                          ? 'text-sky-700 dark:text-sky-300 bg-sky-50/80 dark:bg-slate-800/60 font-bold'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        {renderIcon(child.icon, 'w-3.5 h-3.5 text-sky-600 dark:text-sky-400')}
                        <span className="truncate">{child.label}</span>
                      </span>
                      <span className="text-slate-400 dark:text-slate-500">
                        {isSubGroupOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                      </span>
                    </button>

                    {isSubGroupOpen && (
                      <div id={subGroupId} className="mt-1 ml-3 pl-2.5 border-l border-slate-200 dark:border-slate-800/80 space-y-0.5">
                        {child.children!.map((gc) => {
                          const isGcActive = isRouteMatch(gc.route, currentRoute);
                          return (
                            <button
                              key={gc.id}
                              type="button"
                              onClick={() => {
                                onNavigate(gc.route);
                                onCloseMobile();
                              }}
                              aria-current={isGcActive ? 'page' : undefined}
                              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                                isGcActive
                                  ? 'bg-[#0084CC] text-white font-semibold'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <span className="flex items-start gap-2 min-w-0 flex-1">
                                <span className="mt-0.5 shrink-0">{renderIcon(gc.icon, 'w-3 h-3')}</span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate">{gc.label}</span>
                                  {(gc.description || getMenuDescription(gc.menu_key)) && (
                                    <span
                                      className={`block truncate text-[9.5px] font-normal leading-tight mt-0.5 ${
                                        isGcActive ? 'text-sky-100' : 'text-slate-400 dark:text-slate-500'
                                      }`}
                                    >
                                      {gc.description || getMenuDescription(gc.menu_key)}
                                    </span>
                                  )}
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <button
                  key={child.id}
                  type="button"
                  onClick={() => {
                    onNavigate(child.route);
                    onCloseMobile();
                  }}
                  aria-current={isSubActive ? 'page' : undefined}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] ${
                    isSubActive
                      ? 'bg-[#0084CC] text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <span className="flex items-start gap-2 min-w-0 flex-1">
                    <span className="mt-0.5 shrink-0">{renderIcon(child.icon, 'w-3.5 h-3.5')}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{child.label}</span>
                      {(child.description || getMenuDescription(child.menu_key)) && (
                        <span
                          className={`block truncate text-[9.5px] font-normal leading-tight mt-0.5 ${
                            isSubActive ? 'text-sky-100' : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {child.description || getMenuDescription(child.menu_key)}
                        </span>
                      )}
                    </span>
                  </span>

                  {!child.is_implemented && (
                    <Lock className="w-3 h-3 text-slate-400 dark:text-slate-600 shrink-0 ml-1" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const showRailOnly = isCollapsed && !isMobileOpen;

  return (
    <>
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 dark:bg-slate-950/70 backdrop-blur-xs md:hidden transition-opacity duration-300"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        ref={drawerRef}
        id="sidebar-drawer"
        onKeyDown={handleKeyDownTrap}
        className={`fixed top-0 bottom-0 left-0 z-50 flex flex-col bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800 transition-all duration-300 ease-in-out motion-reduce:transition-none motion-reduce:transform-none ${
          isMobileOpen
            ? 'translate-x-0 w-72 shadow-2xl'
            : '-translate-x-full md:translate-x-0'
        } ${isCollapsed ? 'md:w-20' : 'md:w-72'}`}
        aria-label="Main Navigation"
      >
        {/* Top NEXORA Brand Header */}
        <div
          className={`h-[70px] flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 shrink-0 transition-colors ${
            showRailOnly ? 'px-2.5' : 'px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onNavigate(canOpenDashboard ? '/dashboard' : '/profile');
              onCloseMobile();
            }}
            className="flex items-center min-w-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
            title={canOpenDashboard ? 'Nexora Dashboard' : 'My Profile'}
            aria-label={canOpenDashboard ? 'Go to Nexora Dashboard' : 'Go to My Profile'}
          >
            {showRailOnly ? (
              <NexoraLogo variant="icon" heightClass="h-8 w-8" />
            ) : (
              <NexoraLogo variant="full" heightClass="h-10" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleCollapse}
            className="hidden md:flex p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {isCollapsed ? <PanelLeft className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onCloseMobile}
            className="md:hidden min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC]"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Priority Navigation Tree */}
        <nav aria-label="Main Navigation Tree" className="flex-1 overflow-y-auto px-3 py-2.5 space-y-2 custom-scrollbar">
          {isLoading ? (
            <div className="p-2 space-y-2">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-8 rounded-lg bg-slate-100 dark:bg-slate-800/50 animate-pulse" />
              ))}
            </div>
          ) : menus.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {showRailOnly ? '—' : 'No menus assigned'}
            </div>
          ) : showRailOnly ? (
            <div className="space-y-1">
              {menus.map((item) => renderMenuNode(item))}
            </div>
          ) : (
            sections.map((section) => {
              if (section.key === 'main') {
                return (
                  <div key={section.key} className="space-y-0.5">
                    {section.items.map((item) => renderMenuNode(item))}
                  </div>
                );
              }

              const isSectionOpen = openSections[section.key] !== false;
              const sectionListId = `nav-section-${section.key}`;

              return (
                <div key={section.key} className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 first:border-t-0 first:pt-0">
                  <button
                    type="button"
                    onClick={() => toggleSection(section.key)}
                    aria-expanded={isSectionOpen}
                    aria-controls={sectionListId}
                    className="w-full flex items-center justify-between px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0084CC] rounded"
                  >
                    <span className="truncate">{section.title}</span>
                    {isSectionOpen ? (
                      <ChevronDown className="w-3 h-3 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3 h-3 shrink-0" />
                    )}
                  </button>

                  {isSectionOpen && (
                    <div id={sectionListId} className="mt-0.5 space-y-0.5">
                      {section.items.map((item) => renderMenuNode(item))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </nav>

        {!showRailOnly && (
          <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800/90 bg-slate-50 dark:bg-slate-950/70 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2 shrink-0 transition-colors">
            <span className="truncate font-medium" title={branding.companyName || 'NEXORA ERP'}>
              {branding.companyName || 'NEXORA ERP'}
            </span>
            <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">Secure Access</span>
          </div>
        )}
      </aside>
    </>
  );
};
export default Sidebar;
