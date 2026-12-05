import { ArrowLeft, Bot, Code2, Lock, Newspaper, QrCode, Smartphone, Ticket } from 'lucide-react';
import { motion } from 'motion/react';
import type { PostItem, Project, ServiceItem } from '../types';
import type { AppRoute } from './Navbar';
import { ProjectCard } from './ProjectCard';

interface HomePageProps {
  projects: Project[];
  posts: PostItem[];
  services: ServiceItem[];
  settings: Record<string, string>;
  onNavigate: (route: AppRoute, param?: string) => void;
  onOpenProject: (id: number) => void;
}

export function HomePage({ projects, posts, services, settings, onNavigate, onOpenProject }: HomePageProps) {
  const latestProjects = projects.slice(0, 3);
  const freeProjects = projects.filter((p) => !p.is_paid).slice(0, 3);
  const paidProjects = projects.filter((p) => p.is_paid).slice(0, 3);

  return (
    <div className="space-y-24 pb-24">
      {/* 1. Hero Section */}
      <section className="relative border-b border-[#181B24] bg-[#090A0D]">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
          <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="flex flex-col justify-between space-y-8 lg:col-span-6"
            >
              <div className="space-y-5">
                <p className="text-sm font-medium text-[#D4AF37]">
                  منصة MOHAMMED EL ARABY للهندسة البرمجية
                </p>
                <h1
                  className="font-display font-bold leading-[1.2] text-[#F4F4F5] [text-wrap:balance]"
                  style={{ fontSize: 'clamp(2.15rem, 3.8vw, 3.5rem)' }}
                >
                  بناء وإدارة بوتات واتساب والمشاريع البرمجية باحترافية كاملة
                </h1>
                <p className="max-w-xl text-base leading-relaxed text-[#A1A1AA]">
                  استعرض مشاريع البوتات الجاهزة للتشغيل، احصل على الأنظمة المجانية والمدفوعة،
                  واربط بوت واتساب الخاص بك مباشرة عبر كود الربط أو رمز QR ضمن جلسات معزولة ومحمية.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onNavigate('projects')}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-6 py-3 text-sm font-bold text-[#090A0D] whitespace-nowrap shrink-0 transition-colors hover:bg-[#E5C158]"
                >
                  <span>استعراض البوتات والمشاريع</span>
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('whatsapp')}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#2B2F3C] bg-[#111318] px-5 py-3 text-sm font-medium text-[#F4F4F5] whitespace-nowrap shrink-0 transition-colors hover:border-[#D4AF37] hover:text-[#D4AF37]"
                >
                  <Smartphone className="h-4 w-4 text-[#D4AF37]" />
                  <span>ربط بوت واتساب الآن</span>
                </button>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4 }}
              className="lg:col-span-6"
            >
              <div className="relative h-full min-h-[300px] overflow-hidden rounded-xl border border-[#22252E] bg-[#111318]">
                <img
                  src="/src/assets/images/hero_bot_architecture_1796327351259.jpg"
                  alt="البنية التقنية لمنصة MOHAMMED EL ARABY"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090A0D]/75 via-transparent to-transparent" />
              </div>
            </motion.div>
          </div>

          {/* 4-column summary bar cleanly below split */}
          <div className="mt-12 grid grid-cols-2 gap-4 border-t border-[#1A1D26] pt-8 sm:grid-cols-4">
            <div className="space-y-1">
              <div className="font-display text-2xl font-bold text-[#F4F4F5] tabular-nums">
                {projects.length}
              </div>
              <div className="text-xs text-[#9CA3AF]">مشروع وبوت متاح حالياً</div>
            </div>
            <div className="space-y-1">
              <div className="font-display text-2xl font-bold text-[#F4F4F5] tabular-nums">
                Pairing + QR
              </div>
              <div className="text-xs text-[#9CA3AF]">ربط مباشر لخادم واتساب</div>
            </div>
            <div className="space-y-1">
              <div className="font-display text-2xl font-bold text-[#F4F4F5] tabular-nums">
                Vodafone Cash
              </div>
              <div className="text-xs text-[#9CA3AF]">مراجعة فورية لإثباتات الدفع</div>
            </div>
            <div className="space-y-1">
              <div className="font-display text-2xl font-bold text-[#F4F4F5]">
                تذاكر دعم فني
              </div>
              <div className="text-xs text-[#9CA3AF]">متابعة موثقة مع إشعارات بريدية</div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Bot Services Section */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-10 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <h2 className="font-display text-2xl font-bold text-[#F4F4F5] sm:text-3xl">
              خدمات البوتات والربط السحابي
            </h2>
            <p className="max-w-2xl text-sm text-[#9CA3AF]">
              بنية متكاملة لتشغيل بوتات واتساب والأتمتة البرمجية مع عزل تام لجلسة كل مستخدم.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('whatsapp')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#D4AF37] whitespace-nowrap shrink-0 hover:text-[#E5C158]"
          >
            <span>الدخول إلى خدمة ربط واتساب</span>
            <ArrowLeft className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-xl border border-[#22252E] bg-[#111318] p-7 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-[#D4AF37]">
                <Smartphone className="h-4 w-4" />
                <span>الربط عبر كود الهاتف (Pairing Code) ورمز QR</span>
              </div>
              <h3 className="font-display text-xl font-bold text-[#F4F4F5]">
                اربط رقمك بخادم البوت مباشرة دون تعقيد أو مشاركة كلمات مرور
              </h3>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                اختر البوت المناسب من مشاريعك، أدخل رقم الهاتف بالصيغة الدولية، واستلم كود الربط الحقيقي
                مباشرة من خادم واتساب لتفعيله من الأجهزة المرتبطة، أو امسح رمز QR الفوري مع متابعة حالة الاتصال وفصل الجلسة في أي وقت.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('whatsapp')}
                className="rounded-lg bg-[#D4AF37] px-5 py-2.5 text-xs font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158]"
              >
                فتح خدمة ربط واتساب
              </button>
              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="rounded-lg border border-[#2A2E3B] px-5 py-2.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:border-[#D4AF37]"
              >
                استعراض البوتات المتاحة
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#22252E] bg-[#111318] p-7 space-y-4">
            <QrCode className="h-6 w-6 text-[#D4AF37]" />
            <h3 className="font-display text-lg font-bold text-[#F4F4F5]">
              أكواد جاهزة وشروحات مرئية
            </h3>
            <p className="text-sm leading-relaxed text-[#A1A1AA]">
              يحتوي كل مشروع على دليل التشغيل، فيديو الشرح عند توفره، وحزمة الملفات البرمجية المنظمة القابلة للتنزيل بعد التفعيل.
            </p>
          </div>
        </div>

        {services.length > 0 && (
          <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {services.map((srv) => (
              <div
                key={srv.id}
                className="flex flex-col justify-between rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4 transition-colors hover:border-[#343846]"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#D4AF37] font-semibold">{srv.category}</span>
                    <span className="font-mono text-[#9CA3AF]">{srv.price_label}</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#F4F4F5]">{srv.title}</h3>
                  <p className="text-sm leading-relaxed text-[#A1A1AA]">{srv.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('support')}
                  className="w-fit text-xs font-semibold text-[#D4AF37] hover:text-[#E5C158]"
                >
                  طلب هذه الخدمة ←
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Latest Projects */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-bold text-[#F4F4F5] sm:text-3xl">
              أحدث المشاريع المضافة
            </h2>
            <p className="text-sm text-[#9CA3AF]">أحدث البوتات والأنظمة البرمجية المنشورة على المنصة</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="text-sm font-medium text-[#D4AF37] whitespace-nowrap shrink-0 hover:text-[#E5C158]"
          >
            عرض الكل
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {latestProjects.map((project) => (
            <ProjectCard key={project.id} project={project} onOpenProject={onOpenProject} />
          ))}
        </div>
      </section>

      {/* 4. Free Projects */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-bold text-[#F4F4F5] sm:text-3xl">
              المشاريع المجانية
            </h2>
            <p className="text-sm text-[#9CA3AF]">مشاريع وحزم برمجية متاحة للتنزيل والتشغيل مجاناً بعد تأكيد الحساب</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('free')}
            className="text-sm font-medium text-[#D4AF37] whitespace-nowrap shrink-0 hover:text-[#E5C158]"
          >
            قسم المجانية
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {freeProjects.map((project) => (
            <ProjectCard key={project.id} project={project} onOpenProject={onOpenProject} />
          ))}
        </div>
      </section>

      {/* 5. Paid Projects */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-bold text-[#F4F4F5] sm:text-3xl">
              المشاريع المدفوعة والأنظمة الاحترافية
            </h2>
            <p className="text-sm text-[#9CA3AF]">أنظمة متقدمة مع حماية كاملة للملفات وتفعيل فوري بعد مراجعة التحويل</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('paid')}
            className="text-sm font-medium text-[#D4AF37] whitespace-nowrap shrink-0 hover:text-[#E5C158]"
          >
            قسم المدفوعة
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {paidProjects.map((project) => (
            <ProjectCard key={project.id} project={project} onOpenProject={onOpenProject} />
          ))}
        </div>
      </section>

      {/* 5.5 Latest Posts & Announcements */}
      {posts.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8 flex items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#D4AF37]">
                <Newspaper className="h-4 w-4" />
                <span>البوستات والتحديثات</span>
              </div>
              <h2 className="font-display text-2xl font-bold text-[#F4F4F5] sm:text-3xl">
                أحدث المنشورات والأخبار البرمجية
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {posts.map((post) => (
              <article
                key={post.id}
                className="flex flex-col overflow-hidden rounded-xl border border-[#22252E] bg-[#111318]"
              >
                {post.image_url && (
                  <div className="aspect-[16/9] w-full overflow-hidden bg-[#0D0F14] border-b border-[#1E212B]">
                    <img
                      src={post.image_url}
                      alt={post.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
                <div className="flex flex-1 flex-col justify-between p-5 space-y-3">
                  <div className="space-y-2">
                    <h3 className="font-display text-lg font-bold text-[#F4F4F5] leading-snug">
                      {post.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#A1A1AA] whitespace-pre-line">
                      {post.description}
                    </p>
                  </div>
                  <div className="pt-2 border-t border-[#1A1D26] text-[11px] font-mono text-[#6B7280] tabular-nums">
                    {post.created_at.slice(0, 10)}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 6. Platform Features */}
      <section className="border-y border-[#1A1D26] bg-[#0D0F14] py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-10 max-w-2xl space-y-2">
            <h2 className="font-display text-2xl font-bold text-[#F4F4F5] sm:text-3xl">
              مميزات المنصة والضوابط التقنية
            </h2>
            <p className="text-sm text-[#9CA3AF]">
              معايير هندسية وأمنية مصممة لحماية حسابك وجلساتك ومشترياتك البرمجية.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#D4AF37]">
                <Lock className="h-4 w-4" />
                <span>01. حماية الحسابات والملفات المدفوعة</span>
              </div>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                تأكيد البريد الإلكتروني بكود من 6 أرقام صالح لمرة واحدة، مع منع تنزيل أي ملفات مدفوعة قبل مراجعة إثبات التحويل واعتماده من المطور.
              </p>
            </div>

            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#D4AF37]">
                <Bot className="h-4 w-4" />
                <span>02. جلسات واتساب معزولة لكل مستخدم</span>
              </div>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                تحفظ كل جلسة في مسار مستقل خاص بصاحبها فقط، ولا يُسمح لأي مستخدم بالاطلاع على جلسات أو أرقام المستخدمين الآخرين.
              </p>
            </div>

            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#D4AF37]">
                <Code2 className="h-4 w-4" />
                <span>03. أكواد برمجية منظمة وقابلة للتطوير</span>
              </div>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                مشاريع مبنية بهيكلة واضحة ومزودة بملفات الإعداد والشروحات لتسهيل التخصيص والتشغيل على خوادمك أو عبر المنصة.
              </p>
            </div>

            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#D4AF37]">
                <Ticket className="h-4 w-4" />
                <span>04. نظام تذاكر دعم فني موثق</span>
              </div>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                تواصل منظم عبر تذاكر الدعم الفني مع إرفاق الصور، متابعة حالة التذكرة، ووصول إشعارات فورية وبريدية عند رد المطور.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 7. Developer Info & Support CTA */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
          <div className="lg:col-span-7 rounded-xl border border-[#22252E] bg-[#111318] p-8 flex flex-col justify-between gap-6">
            <div className="flex flex-col sm:flex-row items-start gap-6">
              <img
                src="/src/assets/images/developer_portrait_elaraby_1796327352630.jpg"
                alt={settings.developer_name || 'محمد العربي'}
                referrerPolicy="no-referrer"
                className="h-24 w-24 rounded-xl border border-[#2A2E3B] object-cover shrink-0"
              />
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#D4AF37]">معلومات المطور</p>
                <h2 className="font-display text-2xl font-bold text-[#F4F4F5]">
                  {settings.developer_name || 'محمد العربي'}
                </h2>
                <p className="text-sm text-[#D4D4D8]">
                  {settings.developer_title || 'مهندس برمجيات ومطور أنظمة الأتمتة وبوتات واتساب'}
                </p>
              </div>
            </div>
            <p className="text-sm leading-relaxed text-[#A1A1AA]">
              {settings.developer_bio ||
                'متخصص في تصميم وبناء أنظمة الأتمتة، بوتات واتساب عالية الاعتمادية، ولوحات التحكم المتكاملة للشركات ورواد الأعمال.'}
            </p>
            <div className="text-xs text-[#9CA3AF] border-t border-[#1D2029] pt-4">
              أوقات متابعة التذاكر: {settings.support_hours || 'يومياً من 10 صباحاً حتى 11 مساءً بتوقيت القاهرة'}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-[#22252E] bg-[#111318] p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <p className="text-xs font-medium text-[#D4AF37]">الدعم الفني</p>
              <h2 className="font-display text-2xl font-bold text-[#F4F4F5]">
                هل تحتاج مساعدة في التشغيل أو الدفع؟
              </h2>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                افتح تذكرة دعم فني جديدة من حسابك وأرفق لقطة شاشة للمشكلة، وسيتم الرد عليك ومتابعة حالتها خطوة بخطوة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('support')}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-6 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158]"
            >
              <Ticket className="h-4 w-4" />
              <span>فتح تذكرة دعم فني</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
