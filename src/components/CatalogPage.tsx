import { useMemo, useState } from 'react';
import { Search, Smartphone } from 'lucide-react';
import type { Project } from '../types';
import type { AppRoute } from './Navbar';
import { ProjectCard } from './ProjectCard';

interface CatalogPageProps {
  mode: 'all' | 'free' | 'paid';
  projects: Project[];
  categories: string[];
  onOpenProject: (id: number) => void;
  onNavigate: (route: AppRoute) => void;
}

export function CatalogPage({
  mode,
  projects,
  categories,
  onOpenProject,
  onNavigate,
}: CatalogPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('الكل');
  const [priceFilter, setPriceFilter] = useState<'all' | 'free' | 'paid'>(mode);

  const effectiveFilter = mode === 'all' ? priceFilter : mode;

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (effectiveFilter === 'free' && p.is_paid) return false;
      if (effectiveFilter === 'paid' && !p.is_paid) return false;
      if (selectedCategory !== 'الكل' && p.category !== selectedCategory) return false;
      if (q) {
        const hay = `${p.title} ${p.bot_name} ${p.description} ${p.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projects, effectiveFilter, selectedCategory, searchQuery]);

  const titleText =
    mode === 'free'
      ? 'قسم المشاريع المجانية'
      : mode === 'paid'
        ? 'قسم المشاريع المدفوعة'
        : 'خدمات البوتات والمشاريع البرمجية';

  const subtitleText =
    mode === 'free'
      ? 'مشاريع جاهزة للتنزيل والربط مجاناً فور تأكيد بريدك الإلكتروني.'
      : mode === 'paid'
        ? 'مشاريع احترافية محمية، تتاح ملفاتها تلقائياً بعد مراجعة وتأكيد الدفع من المطور.'
        : 'تصفح جميع بوتات واتساب والأنظمة البرمجية المتاحة على منصة MOHAMMED EL ARABY.';

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 space-y-8">
      <div className="flex flex-col gap-6 border-b border-[#1E212B] pb-8 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2">
          <h1 className="font-display text-3xl font-bold text-[#F4F4F5]">{titleText}</h1>
          <p className="max-w-2xl text-sm text-[#9CA3AF]">{subtitleText}</p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('whatsapp')}
          className="inline-flex items-center gap-2 rounded-lg border border-[#2B2F3C] bg-[#111318] px-4 py-2.5 text-xs font-semibold text-[#F4F4F5] whitespace-nowrap shrink-0 transition-colors hover:border-[#D4AF37] hover:text-[#D4AF37]"
        >
          <Smartphone className="h-4 w-4 text-[#D4AF37]" />
          <span>خدمة ربط واتساب (Pairing & QR)</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'all' && (
            <div className="flex items-center gap-1 rounded-lg border border-[#22252E] bg-[#111318] p-1">
              {[
                { key: 'all', label: 'الكل' },
                { key: 'free', label: 'مجاني' },
                { key: 'paid', label: 'مدفوع' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setPriceFilter(t.key as 'all' | 'free' | 'paid')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    priceFilter === t.key
                      ? 'bg-[#D4AF37] text-[#090A0D] font-bold'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#22252E] bg-[#111318] p-1">
            {['الكل', ...categories].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  selectedCategory === cat
                    ? 'bg-[#1D212C] text-[#D4AF37]'
                    : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full md:w-72">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث عن بوت أو مشروع..."
            aria-label="بحث في المشاريع"
            className="w-full rounded-lg border border-[#242834] bg-[#111318] py-2 pr-9 pl-3 text-sm text-[#F4F4F5] placeholder-[#6B7280] focus:border-[#D4AF37] focus:outline-none"
          />
        </div>
      </div>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[#22252E] bg-[#111318] p-12 text-center space-y-3">
          <p className="text-base font-semibold text-[#F4F4F5]">لا توجد مشاريع مطابقة للبحث الحالي</p>
          <p className="text-sm text-[#9CA3AF]">جرّب تغيير التصنيف أو مسح عبارة البحث.</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedCategory('الكل');
              setPriceFilter('all');
            }}
            className="rounded-lg border border-[#2B2F3C] px-4 py-2 text-xs font-medium text-[#D4AF37] hover:border-[#D4AF37]"
          >
            إعادة ضبط الفلاتر
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((project) => (
            <ProjectCard key={project.id} project={project} onOpenProject={onOpenProject} />
          ))}
        </div>
      )}
    </div>
  );
}
