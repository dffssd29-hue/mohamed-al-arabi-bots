import { useCallback, useEffect, useState } from 'react';
import { apiFetch, setMemoryUserToken } from './api/client';
import { AuthViews } from './components/AuthViews';
import { CatalogPage } from './components/CatalogPage';
import { DevPortalPage } from './components/DevPortalPage';
import { Footer } from './components/Footer';
import { HomePage } from './components/HomePage';
import { Navbar, type AppRoute } from './components/Navbar';
import { ProjectDetailPage } from './components/ProjectDetailPage';
import { SupportPage } from './components/SupportPage';
import { UserDashboardPage } from './components/UserDashboardPage';
import { WhatsAppPage } from './components/WhatsAppPage';
import type { PaymentMethod, PostItem, Project, ServiceItem, User } from './types';

function parseRouteFromPath(): { route: AppRoute; param?: string } {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { route: 'home' };
  if (path === '/projects') return { route: 'projects' };
  if (path === '/free') return { route: 'free' };
  if (path === '/paid') return { route: 'paid' };
  if (path.startsWith('/project/')) return { route: 'project-detail', param: path.split('/')[2] };
  if (path === '/whatsapp') return { route: 'whatsapp' };
  if (path === '/support') return { route: 'support' };
  if (path === '/dashboard') return { route: 'dashboard' };
  if (path === '/login') return { route: 'login' };
  if (path === '/register') return { route: 'register' };
  if (path === '/verify-email') return { route: 'verify-email' };
  if (path === '/resend-code') return { route: 'resend-code' };
  if (path === '/forgot-password') return { route: 'forgot-password' };
  if (path === '/reset-password') return { route: 'reset-password' };
  if (path === '/dev-portal') return { route: 'dev-portal' };
  return { route: 'home' };
}

function routeToPath(route: AppRoute, param?: string): string {
  switch (route) {
    case 'home':
      return '/';
    case 'project-detail':
      return `/project/${param || ''}`;
    case 'dev-portal':
      return '/dev-portal';
    default:
      return `/${route}`;
  }
}

export default function App() {
  const initial = parseRouteFromPath();
  const [route, setRoute] = useState<AppRoute>(initial.route);
  const [routeParam, setRouteParam] = useState<string | undefined>(initial.param);

  const [user, setUser] = useState<User | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [pendingEmail, setPendingEmail] = useState('');

  const [projects, setProjects] = useState<Project[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [emailConfigured, setEmailConfigured] = useState(false);

  const loadBootstrap = useCallback(async () => {
    try {
      const [boot, me] = await Promise.all([
        apiFetch<{
          settings: Record<string, string>;
          paymentMethods: PaymentMethod[];
          projects: Project[];
          categories: string[];
          posts: PostItem[];
          services: ServiceItem[];
          emailConfigured: boolean;
        }>('/api/public/bootstrap'),
        apiFetch<{ user: User | null; unreadNotifications: number }>('/api/auth/me'),
      ]);
      setProjects(boot.projects);
      setCategories(boot.categories);
      setPosts(boot.posts || []);
      setServices(boot.services || []);
      setPaymentMethods(boot.paymentMethods);
      setSettings(boot.settings);
      setEmailConfigured(Boolean(boot.emailConfigured));
      setUser(me.user);
      setUnreadNotifications(me.unreadNotifications);
    } catch {
      // ignore initial error
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseRouteFromPath();
      setRoute(parsed.route);
      setRouteParam(parsed.param);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = (nextRoute: AppRoute, param?: string) => {
    const targetPath = routeToPath(nextRoute, param);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setRoute(nextRoute);
    setRouteParam(param);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenProject = (id: number) => {
    navigate('project-detail', String(id));
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setMemoryUserToken('');
    setUser(null);
    setUnreadNotifications(0);
    await loadBootstrap();
    navigate('home');
  };

  const handleAuthSuccess = (authedUser: User) => {
    setUser(authedUser);
    loadBootstrap();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#090A0D] text-[#F4F4F5]">
      <Navbar
        currentRoute={route}
        onNavigate={navigate}
        user={user}
        unreadNotifications={unreadNotifications}
        onLogout={handleLogout}
      />

      <main className="flex-1">
        {route === 'home' && (
          <HomePage
            projects={projects}
            posts={posts}
            services={services}
            settings={settings}
            onNavigate={navigate}
            onOpenProject={handleOpenProject}
          />
        )}

        {(route === 'projects' || route === 'free' || route === 'paid') && (
          <CatalogPage
            mode={route === 'projects' ? 'all' : route}
            projects={projects}
            categories={categories}
            onOpenProject={handleOpenProject}
            onNavigate={navigate}
          />
        )}

        {route === 'project-detail' && routeParam && (
          <ProjectDetailPage
            projectId={Number(routeParam)}
            user={user}
            paymentMethods={paymentMethods}
            onNavigate={navigate}
            onRefreshBootstrap={loadBootstrap}
          />
        )}

        {route === 'whatsapp' && (
          <WhatsAppPage
            user={user}
            projects={projects}
            initialProjectId={routeParam ? Number(routeParam) : undefined}
            onNavigate={navigate}
          />
        )}

        {route === 'support' && (
          <SupportPage
            user={user}
            initialTicketId={routeParam ? Number(routeParam) : undefined}
            onNavigate={navigate}
          />
        )}

        {route === 'dashboard' && (
          <UserDashboardPage
            user={user}
            onUserUpdated={setUser}
            onLogout={handleLogout}
            onNavigate={navigate}
            onRefreshBootstrap={loadBootstrap}
          />
        )}

        {(route === 'login' ||
          route === 'register' ||
          route === 'verify-email' ||
          route === 'resend-code' ||
          route === 'forgot-password' ||
          route === 'reset-password') && (
          <AuthViews
            mode={route}
            pendingEmail={pendingEmail}
            emailConfigured={emailConfigured}
            onSetPendingEmail={setPendingEmail}
            onAuthSuccess={handleAuthSuccess}
            onNavigate={navigate}
          />
        )}

        {route === 'dev-portal' && <DevPortalPage onPublicCatalogChanged={loadBootstrap} />}
      </main>

      <Footer onNavigate={navigate} siteTagline={settings.site_tagline} />
    </div>
  );
}
