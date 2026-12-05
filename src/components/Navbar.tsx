import { useState } from 'react';
import { Bell, LogOut, Menu, User as UserIcon, X } from 'lucide-react';
import type { User } from '../types';

export type AppRoute =
  | 'home'
  | 'projects'
  | 'free'
  | 'paid'
  | 'project-detail'
  | 'whatsapp'
  | 'support'
  | 'dashboard'
  | 'login'
  | 'register'
  | 'verify-email'
  | 'resend-code'
  | 'forgot-password'
  | 'reset-password'
  | 'dev-portal';

interface NavbarProps {
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute, param?: string) => void;
  user: User | null;
  unreadNotifications: number;
  onLogout: () => void;
}

export function Navbar({
  currentRoute,
  onNavigate,
  user,
  unreadNotifications,
  onLogout,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks: Array<{ route: AppRoute; label: string; href: string }> = [
    { route: 'home', label: 'الرئيسية', href: '/' },
    { route: 'projects', label: 'خدمات البوتات', href: '/projects' },
    { route: 'free', label: 'المجانية', href: '/free' },
    { route: 'paid', label: 'المدفوعة', href: '/paid' },
    { route: 'support', label: 'الدعم الفني', href: '/support' },
  ];

  const handleNav = (route: AppRoute) => {
    setMobileOpen(false);
    onNavigate(route);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#1E212B] bg-[#090A0D]/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single clean Brand Wordmark */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            handleNav('home');
          }}
          className="font-display text-lg font-bold tracking-wider text-[#F4F4F5] whitespace-nowrap shrink-0 transition-colors hover:text-[#D4AF37]"
          dir="ltr"
        >
          MOHAMMED EL ARABY
        </a>

        {/* Zone 2: 5 concise single-line navigation links */}
        <nav className="hidden lg:flex items-center gap-6" aria-label="التنقل الرئيسي">
          {navLinks.map((item) => {
            const active = currentRoute === item.route;
            return (
              <a
                key={item.route}
                href={item.href}
                onClick={(e) => {
                  e.preventDefault();
                  handleNav(item.route);
                }}
                className={`text-sm font-medium whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                  active
                    ? 'text-[#D4AF37] border-b border-[#D4AF37]'
                    : item.route === 'dev-portal'
                      ? 'text-[#D4AF37]/85 hover:text-[#D4AF37]'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Primary Account Action */}
        <div className="hidden lg:flex items-center gap-3 shrink-0">
          {user ? (
            <>
              <button
                type="button"
                onClick={() => handleNav('dashboard')}
                className="flex items-center gap-2 rounded-lg border border-[#262934] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#F4F4F5] whitespace-nowrap shrink-0 transition-colors hover:border-[#D4AF37]"
              >
                <UserIcon className="h-3.5 w-3.5 text-[#D4AF37]" />
                <span className="max-w-[120px] truncate">{user.name}</span>
                {unreadNotifications > 0 && (
                  <span className="inline-flex items-center gap-1 text-[#D4AF37] tabular-nums">
                    <Bell className="h-3 w-3" />
                    {unreadNotifications}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={onLogout}
                aria-label="تسجيل الخروج"
                className="rounded-lg border border-[#262934] p-2 text-[#A1A1AA] transition-colors hover:border-[#3F4454] hover:text-[#F4F4F5]"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleNav('login')}
                className="px-3 py-2 text-xs font-medium text-[#D4D4D8] whitespace-nowrap shrink-0 transition-colors hover:text-[#F4F4F5]"
              >
                تسجيل الدخول
              </button>
              <button
                type="button"
                onClick={() => handleNav('register')}
                className="rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D] whitespace-nowrap shrink-0 transition-colors hover:bg-[#E5C158]"
              >
                إنشاء حساب
              </button>
            </>
          )}
        </div>

        {/* Mobile Menu Trigger */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label={mobileOpen ? 'إغلاق القائمة' : 'فتح القائمة'}
          aria-expanded={mobileOpen}
          className="lg:hidden rounded-lg border border-[#262934] p-2 text-[#F4F4F5]"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-[#1E212B] bg-[#0D0F14] px-4 py-4 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {navLinks.map((item) => (
              <button
                key={item.route}
                type="button"
                onClick={() => handleNav(item.route)}
                className={`rounded-lg border px-3 py-2.5 text-right text-sm font-medium ${
                  currentRoute === item.route
                    ? 'border-[#D4AF37] bg-[#161922] text-[#D4AF37]'
                    : 'border-[#22252E] bg-[#111318] text-[#D4D4D8]'
                }`}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleNav('whatsapp')}
              className={`rounded-lg border px-3 py-2.5 text-right text-sm font-medium ${
                currentRoute === 'whatsapp'
                  ? 'border-[#D4AF37] bg-[#161922] text-[#D4AF37]'
                  : 'border-[#22252E] bg-[#111318] text-[#D4D4D8]'
              }`}
            >
              ربط واتساب
            </button>
          </div>
          <div className="pt-2 border-t border-[#1E212B] flex items-center gap-2">
            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => handleNav('dashboard')}
                  className="flex-1 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-sm font-bold text-[#090A0D]"
                >
                  لوحة حسابي ({user.name})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    onLogout();
                  }}
                  className="rounded-lg border border-[#262934] px-4 py-2.5 text-sm text-[#D4D4D8]"
                >
                  خروج
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleNav('login')}
                  className="flex-1 rounded-lg border border-[#262934] px-4 py-2.5 text-sm font-medium text-[#F4F4F5]"
                >
                  تسجيل الدخول
                </button>
                <button
                  type="button"
                  onClick={() => handleNav('register')}
                  className="flex-1 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-sm font-bold text-[#090A0D]"
                >
                  إنشاء حساب
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
