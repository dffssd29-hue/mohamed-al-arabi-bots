import type { AppRoute } from './Navbar';

interface FooterProps {
  onNavigate: (route: AppRoute) => void;
  siteTagline?: string;
}

export function Footer({ onNavigate, siteTagline }: FooterProps) {
  return (
    <footer className="border-t border-[#1E212B] bg-[#090A0D] py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
          <div className="md:col-span-2 space-y-3">
            <div className="font-display text-xl font-bold tracking-wider text-[#F4F4F5]" dir="ltr">
              MOHAMMED EL ARABY
            </div>
            <p className="max-w-md text-sm leading-relaxed text-[#9CA3AF]">
              {siteTagline || 'منصة متخصصة في هندسة وإدارة وبيع مشاريع بوتات واتساب والأنظمة البرمجية الاحترافية.'}
            </p>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#F4F4F5]">أقسام المنصة</h3>
            <ul className="space-y-2 text-sm text-[#9CA3AF]">
              <li>
                <button type="button" onClick={() => onNavigate('home')} className="hover:text-[#D4AF37] transition-colors">
                  الصفحة الرئيسية
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('projects')} className="hover:text-[#D4AF37] transition-colors">
                  خدمات البوتات والمشاريع
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('free')} className="hover:text-[#D4AF37] transition-colors">
                  المشاريع المجانية
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('paid')} className="hover:text-[#D4AF37] transition-colors">
                  المشاريع المدفوعة
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#F4F4F5]">الخدمات والحساب</h3>
            <ul className="space-y-2 text-sm text-[#9CA3AF]">
              <li>
                <button type="button" onClick={() => onNavigate('whatsapp')} className="hover:text-[#D4AF37] transition-colors">
                  ربط بوتات واتساب
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('support')} className="hover:text-[#D4AF37] transition-colors">
                  تذاكر الدعم الفني
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('login')} className="hover:text-[#D4AF37] transition-colors">
                  تسجيل الدخول
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('register')} className="hover:text-[#D4AF37] transition-colors">
                  إنشاء حساب جديد
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 border-t border-[#181B24] pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#6B7280]">
          <span>© {new Date().getFullYear()} MOHAMMED EL ARABY. جميع الحقوق محفوظة.</span>
          <span>الدفع المعتمد: فودافون كاش (01034558764)</span>
        </div>
      </div>
    </footer>
  );
}
