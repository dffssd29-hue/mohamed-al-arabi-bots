import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
export const WORKSPACES_DIR = path.resolve(process.cwd(), 'workspaces');
export const PUBLISHED_RELEASES_DIR = path.resolve(process.cwd(), 'published_releases');
export const SANDBOXES_DIR = path.resolve(process.cwd(), 'sandboxes');
export const WA_AUTH_DIR = path.resolve(process.cwd(), 'wa_auth');

for (const dir of [
  DATA_DIR,
  BACKUPS_DIR,
  UPLOADS_DIR,
  path.join(UPLOADS_DIR, 'covers'),
  path.join(UPLOADS_DIR, 'posts'),
  path.join(UPLOADS_DIR, 'videos'),
  path.join(UPLOADS_DIR, 'proofs'),
  path.join(UPLOADS_DIR, 'tickets'),
  WORKSPACES_DIR,
  PUBLISHED_RELEASES_DIR,
  SANDBOXES_DIR,
  WA_AUTH_DIR,
]) {
  fs.mkdirSync(dir, { recursive: true });
}

export function ensureWorkspaceWritableBySandbox(wsRoot: string): void {
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  if (!isRoot || !fs.existsSync(wsRoot)) return;
  const walkChown = (target: string) => {
    try {
      fs.chownSync(target, 65534, 65534);
      const st = fs.lstatSync(target);
      if (st.isDirectory()) {
        fs.chmodSync(target, 0o755);
        for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) continue;
          walkChown(path.join(target, entry.name));
        }
      }
    } catch {
      // ignore chmod/chown errors on read-only mounts
    }
  };
  walkChown(wsRoot);
}

export function hardenPlatformStoragePermissions(): void {
  try {
    fs.chmodSync(DATA_DIR, 0o700);
    fs.chmodSync(BACKUPS_DIR, 0o700);
    fs.chmodSync(UPLOADS_DIR, 0o700);
    fs.chmodSync(PUBLISHED_RELEASES_DIR, 0o700);
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    if (isRoot) {
      fs.chmodSync(WA_AUTH_DIR, 0o711);
      fs.chmodSync(SANDBOXES_DIR, 0o711);
      // Lock workspaces traversal exclusively to root + Termux nogroup (65534), blocking user bot containers (UID >= 100001)
      fs.chownSync(WORKSPACES_DIR, 0, 65534);
      fs.chmodSync(WORKSPACES_DIR, 0o710);
    } else {
      fs.chmodSync(WA_AUTH_DIR, 0o700);
      fs.chmodSync(SANDBOXES_DIR, 0o700);
    }
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      fs.chmodSync(envPath, 0o600);
    }
  } catch {
    // ignore permission errors on constrained filesystems
  }
}

hardenPlatformStoragePermissions();

export const db = new Database(path.join(DATA_DIR, 'platform.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    email_verified INTEGER NOT NULL DEFAULT 0,
    role TEXT NOT NULL DEFAULT 'user',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    user_agent TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    is_developer INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS verification_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    purpose TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS developers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('super_admin', 'admin')),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_by_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS developer_credentials (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    passcode_hash TEXT NOT NULL,
    claimed_by_email TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS developer_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    developer_id INTEGER,
    token_hash TEXT NOT NULL UNIQUE,
    actor_email TEXT NOT NULL,
    actor_name TEXT NOT NULL DEFAULT 'MOHAMMED EL ARABY',
    actor_role TEXT NOT NULL DEFAULT 'super_admin',
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    bot_name TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    features_json TEXT NOT NULL DEFAULT '[]',
    usage_guide TEXT NOT NULL DEFAULT '',
    commands_guide TEXT NOT NULL DEFAULT '',
    bot_code TEXT NOT NULL DEFAULT '',
    video_url TEXT NOT NULL DEFAULT '',
    cover_image TEXT NOT NULL DEFAULT '',
    is_paid INTEGER NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'EGP',
    status TEXT NOT NULL DEFAULT 'draft',
    is_active INTEGER NOT NULL DEFAULT 1,
    workspace_dir TEXT NOT NULL,
    downloads_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS project_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    file_path TEXT NOT NULL,
    is_directory INTEGER NOT NULL DEFAULT 0,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(project_id, file_path),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS payment_methods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    account_number TEXT NOT NULL,
    instructions TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    project_id INTEGER NOT NULL,
    payment_method_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    currency TEXT NOT NULL DEFAULT 'EGP',
    proof_image_path TEXT NOT NULL,
    transaction_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    admin_note TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT NOT NULL DEFAULT '',
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (payment_method_id) REFERENCES payment_methods(id)
  );

  CREATE TABLE IF NOT EXISTS user_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    project_id INTEGER NOT NULL,
    access_type TEXT NOT NULL DEFAULT 'free',
    payment_id INTEGER,
    granted_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, project_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS support_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    category TEXT NOT NULL,
    message TEXT NOT NULL,
    attachment_path TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS ticket_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL,
    sender_id INTEGER,
    sender_role TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    message TEXT NOT NULL,
    attachment_path TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS whatsapp_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    project_id INTEGER NOT NULL,
    phone_number TEXT NOT NULL DEFAULT '',
    link_method TEXT NOT NULL DEFAULT 'pairing',
    pairing_code TEXT NOT NULL DEFAULT '',
    qr_data_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'disconnected',
    status_message TEXT NOT NULL DEFAULT '',
    auth_dir TEXT NOT NULL,
    commands_json TEXT NOT NULL DEFAULT '[]',
    error_logs_json TEXT NOT NULL DEFAULT '[]',
    last_connected_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'info',
    link_url TEXT NOT NULL DEFAULT '',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS site_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    is_secret INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    image_url TEXT NOT NULL DEFAULT '',
    is_published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'بوتات واتساب',
    price_label TEXT NOT NULL DEFAULT 'حسب الطلب',
    is_visible INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_email TEXT NOT NULL DEFAULT 'system',
    actor_role TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

try {
  const cols = db.prepare('PRAGMA table_info(whatsapp_sessions)').all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('commands_json')) {
    db.exec("ALTER TABLE whatsapp_sessions ADD COLUMN commands_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!colNames.has('error_logs_json')) {
    db.exec("ALTER TABLE whatsapp_sessions ADD COLUMN error_logs_json TEXT NOT NULL DEFAULT '[]'");
  }

  const projCols = db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
  const projColNames = new Set(projCols.map((c) => c.name));
  if (!projColNames.has('commands_guide')) {
    db.exec("ALTER TABLE projects ADD COLUMN commands_guide TEXT NOT NULL DEFAULT ''");
  }
  if (!projColNames.has('bot_code')) {
    db.exec("ALTER TABLE projects ADD COLUMN bot_code TEXT NOT NULL DEFAULT ''");
  }
  if (!projColNames.has('is_active')) {
    db.exec('ALTER TABLE projects ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
  }

  const devSessCols = db.prepare('PRAGMA table_info(developer_sessions)').all() as Array<{ name: string }>;
  const devSessNames = new Set(devSessCols.map((c) => c.name));
  if (!devSessNames.has('developer_id')) {
    db.exec('ALTER TABLE developer_sessions ADD COLUMN developer_id INTEGER');
  }
  if (!devSessNames.has('actor_name')) {
    db.exec("ALTER TABLE developer_sessions ADD COLUMN actor_name TEXT NOT NULL DEFAULT 'MOHAMMED EL ARABY'");
  }
  if (!devSessNames.has('actor_role')) {
    db.exec("ALTER TABLE developer_sessions ADD COLUMN actor_role TEXT NOT NULL DEFAULT 'super_admin'");
  }

  const auditCols = db.prepare('PRAGMA table_info(audit_logs)').all() as Array<{ name: string }>;
  const auditColNames = new Set(auditCols.map((c) => c.name));
  if (!auditColNames.has('actor_role')) {
    db.exec("ALTER TABLE audit_logs ADD COLUMN actor_role TEXT NOT NULL DEFAULT ''");
  }

  // Migrate legacy single-developer row into developers table as super_admin if needed
  const superAdminCount = db
    .prepare("SELECT COUNT(*) as c FROM developers WHERE role = 'super_admin'")
    .get() as { c: number };
  if (superAdminCount.c === 0) {
    const legacy = db
      .prepare('SELECT passcode_hash, claimed_by_email FROM developer_credentials WHERE id = 1')
      .get() as { passcode_hash: string; claimed_by_email: string } | undefined;
    if (legacy && legacy.claimed_by_email && legacy.passcode_hash) {
      db.prepare(
        `INSERT OR IGNORE INTO developers (name, email, password_hash, role, is_active)
         VALUES (?, ?, ?, 'super_admin', 1)`
      ).run('MOHAMMED EL ARABY', legacy.claimed_by_email.toLowerCase(), legacy.passcode_hash);
    }
  }
} catch {
  // ignore migration error if fresh
}

export function syncWorkspaceFilesToDb(projectId: number, workspaceDir: string): void {
  const fullRoot = path.resolve(WORKSPACES_DIR, workspaceDir);
  if (!fs.existsSync(fullRoot)) return;

  const discovered: Array<{ file_path: string; is_directory: number; size_bytes: number }> = [];

  function walk(currentDir: string, prefix: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (
        entry.name === 'node_modules' ||
        entry.name === '.git' ||
        entry.name === '.termux_history' ||
        entry.name === '.bash_history' ||
        entry.name === '.cache' ||
        entry.name === '.npm'
      ) {
        continue;
      }
      if (entry.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const abs = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        discovered.push({ file_path: rel, is_directory: 1, size_bytes: 0 });
        walk(abs, rel);
      } else {
        const stat = fs.statSync(abs);
        discovered.push({ file_path: rel, is_directory: 0, size_bytes: stat.size });
      }
    }
  }

  walk(fullRoot, '');

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM project_files WHERE project_id = ?').run(projectId);
    const insert = db.prepare(
      'INSERT INTO project_files (project_id, file_path, is_directory, size_bytes) VALUES (?, ?, ?, ?)'
    );
    for (const item of discovered) {
      insert.run(projectId, item.file_path, item.is_directory, item.size_bytes);
    }
  });
  tx();
}

export function seedInitialData(): void {
  const paymentCount = db.prepare('SELECT COUNT(*) as count FROM payment_methods').get() as { count: number };
  if (paymentCount.count === 0) {
    db.prepare(
      `INSERT INTO payment_methods (name, code, account_number, instructions, is_active, sort_order)
       VALUES (?, ?, ?, ?, 1, 1)`
    ).run(
      'Vodafone Cash',
      'vodafone_cash',
      '01034558764',
      'قم بتحويل المبلغ المطلوب عبر خدمة فودافون كاش إلى الرقم 01034558764 ثم التقط لقطة شاشة لإيصال التحويل وارفعها هنا للمراجعة والتفعيل.'
    );
  }

  const defaultSettings: Array<[string, string, number]> = [
    ['site_name', 'MOHAMMED EL ARABY', 0],
    ['site_tagline', 'هندسة وبناء أنظمة البوتات والبرمجيات الاحترافية', 0],
    ['developer_name', 'محمد العربي', 0],
    ['developer_title', 'مهندس برمجيات ومطور أنظمة الأتمتة وبوتات واتساب', 0],
    [
      'developer_bio',
      'متخصص في تصميم وبناء أنظمة الأتمتة، بوتات واتساب عالية الاعتمادية، ولوحات التحكم المتكاملة للشركات ورواد الأعمال مع معايير أمان وأداء متقدمة.',
      0,
    ],
    ['support_hours', 'يومياً من 10 صباحاً حتى 11 مساءً بتوقيت القاهرة', 0],
    ['email_sender_name', 'MOHAMMED EL ARABY', 0],
    ['show_dev_nav', '0', 0],
    ['dev_2fa_enabled', '0', 0],
  ];

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO site_settings (key, value, is_secret) VALUES (?, ?, ?)'
  );
  for (const [k, v, isSecret] of defaultSettings) {
    insertSetting.run(k, v, isSecret);
  }
  // Keep /dev-portal strictly secret and never advertised in public navigation
  db.prepare("UPDATE site_settings SET value = '0', updated_at = datetime('now') WHERE key = 'show_dev_nav'").run();

  const servicesCount = db.prepare('SELECT COUNT(*) as count FROM services').get() as { count: number };
  if (servicesCount.count === 0) {
    const insertService = db.prepare(
      'INSERT INTO services (title, description, category, price_label, is_visible, sort_order) VALUES (?, ?, ?, ?, 1, ?)'
    );
    insertService.run(
      'برمجة وتخصيص بوتات واتساب للأعمال',
      'تصميم وبناء بوتات واتساب مخصصة للرد التلقائي، استقبال الطلبات، والربط مع المتاجر وقواعد البيانات باستقرار عالٍ.',
      'بوتات واتساب',
      'تبدأ من 450 ج.م',
      1
    );
    insertService.run(
      'تطوير أدوات الأتمتة وبايثون',
      'بناء سكربتات Python و Node.js لأتمتة المهام المتكررة، سحب البيانات المنظم، وإدارة القنوات والتقارير الدورية.',
      'أتمتة',
      'حسب المواصفات',
      2
    );
    insertService.run(
      'استضافة وربط جلسات البوت السحابية',
      'تهيئة وتشغيل جلسات واتساب معزولة لكل مستخدم عبر QR Code أو Pairing Code مع مراقبة الأخطاء وإدارة الأوامر.',
      'الربط السحابي',
      'متاح عبر المنصة',
      3
    );
  }

  const postsCount = db.prepare('SELECT COUNT(*) as count FROM posts').get() as { count: number };
  if (postsCount.count === 0) {
    const insertPost = db.prepare(
      'INSERT INTO posts (title, description, image_url, is_published) VALUES (?, ?, ?, 1)'
    );
    insertPost.run(
      'إطلاق نظام الربط المتقدم لبوتات واتساب عبر المنصة',
      'أصبح بإمكانك الآن ربط وتشغيل بوتات واتساب الخاصة بك مباشرة عبر رمز QR أو كود الهاتف (Pairing Code) مع إدارة الأوامر وسجلات التشغيل من لوحة حسابك.',
      '/src/assets/images/project_whatsapp_commerce_1796327351849.jpg'
    );
    insertPost.run(
      'دعم تشغيل بيئة Python و Node.js داخل مشاريع المنصة',
      'تتيح المنصة الآن تجهيز واختبار مشاريع الأتمتة المكتوبة بلغة JavaScript و Python في بيئة تشغيل معزولة ومحمية بالكامل قبل النشر.',
      '/src/assets/images/hero_bot_architecture_1796327351259.jpg'
    );
  }

  const initialProjects = [
    {
      slug: 'elaraby-commerce-bot',
      title: 'بوت متجر واتساب المتكامل',
      bot_name: 'ElAraby Commerce Bot',
      category: 'بوتات واتساب',
      description:
        'نظام متكامل لإدارة المتاجر عبر واتساب مع عرض القوائم التفاعلية، استقبال الطلبات تلقائياً، تتبع حالة الشحن، وتقارير المبيعات الفورية.',
      features: [
        'استقبال وإدارة طلبات العملاء عبر واتساب تلقائياً',
        'قوائم منتجات ذكية قابلة للتخصيص من ملف الإعدادات',
        'إشعارات فورية للإدارة عند تأكيد الطلبات الجديدة',
        'دعم كامل للربط عبر Pairing Code و QR Code',
      ],
      usage_guide:
        '1. ثبّت الحزم باستخدام npm install.\n2. عدّل بيانات المتجر في ملف config.json.\n3. شغّل البوت عبر node src/index.js أو اربطه مباشرة من قسم خدمة ربط واتساب.',
      video_url: '',
      cover_image: '/src/assets/images/project_whatsapp_commerce_1796327351849.jpg',
      is_paid: 1,
      price: 450,
      currency: 'EGP',
      status: 'published',
      workspace_dir: 'elaraby-commerce-bot',
      files: {
        'package.json': JSON.stringify(
          {
            name: 'elaraby-commerce-bot',
            version: '1.0.0',
            type: 'module',
            main: 'src/index.js',
            scripts: { start: 'node src/index.js' },
          },
          null,
          2
        ),
        'config.json': JSON.stringify(
          {
            storeName: 'متجر العربي',
            currency: 'EGP',
            welcomeMessage: 'مرحباً بك في متجرنا! أرسل رقم القسم لعرض المنتجات.',
            autoReplyEnabled: true,
          },
          null,
          2
        ),
        'src/index.js': `import fs from 'node:fs';\n\nconst config = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));\nconsole.log('[' + config.storeName + '] تم تهيئة بوت المتجر بنجاح.');\nconsole.log('رسالة الترحيب:', config.welcomeMessage);\n`,
        'README.md': '# ElAraby Commerce Bot\n\nبوت متجر واتساب المتكامل من تطوير منصة MOHAMMED EL ARABY.\n',
      },
    },
    {
      slug: 'support-flow-bot',
      title: 'مساعد الدعم التلقائي للعملاء',
      bot_name: 'Support Flow Bot',
      category: 'بوتات واتساب',
      description:
        'بوت مجاني للرد التلقائي على الاستفسارات الشائعة وتوجيه العملاء للأقسام المناسبة مع ساعات العمل التلقائية.',
      features: [
        'ردود فورية مبرمجة حسب الكلمات المفتاحية',
        'قائمة تفاعلية بالأسئلة الشائعة وخدمة العملاء',
        'رسالة تلقائية خارج ساعات العمل الرسمية',
        'بنية برمجية خفيفة وسهلة التعديل',
      ],
      usage_guide:
        '1. حمّل ملفات المشروع أو اربط البوت مباشرة من قسم خدمات واتساب.\n2. حدّث الردود في ملف replies.json.\n3. ابدأ التشغيل واختبر الردود.',
      video_url: '',
      cover_image: '/src/assets/images/project_support_ai_bot_1796327353084.jpg',
      is_paid: 0,
      price: 0,
      currency: 'EGP',
      status: 'published',
      workspace_dir: 'support-flow-bot',
      files: {
        'package.json': JSON.stringify(
          {
            name: 'support-flow-bot',
            version: '1.0.0',
            type: 'module',
            main: 'index.js',
          },
          null,
          2
        ),
        'replies.json': JSON.stringify(
          {
            greeting: 'أهلاً بك في خدمة العملاء! اختر: 1) الأسعار 2) الدعم الفني',
            pricing: 'يمكنك تصفح الباقات المتاحة عبر المنصة.',
            support: 'يرجى كتابة تفاصيل استفسارك وسيتم الرد عليك.',
          },
          null,
          2
        ),
        'index.js': `import fs from 'node:fs';\nconst replies = JSON.parse(fs.readFileSync(new URL('./replies.json', import.meta.url), 'utf8'));\nconsole.log('Support Flow Bot جاهز. عدد القوالب:', Object.keys(replies).length);\n`,
      },
    },
    {
      slug: 'broadcast-engine-pro',
      title: 'محرك الإرسال المجدول وإدارة القنوات',
      bot_name: 'Broadcast Engine Pro',
      category: 'أتمتة',
      description:
        'أداة احترافية لجدولة الحملات والتنبيهات الآمنة عبر واتساب مع فواصل زمنية ذكية وإدارة القوائم البريدية.',
      features: [
        'جدولة الإرسال بفواصل زمنية آمنة لتجنب الحظر',
        'تقارير دقيقة لنجاح الوصول والتفاعل',
        'إدارة مجموعات القنوات والعملاء بمرونة',
        'دعم المتغيرات المخصصة داخل كل رسالة',
      ],
      usage_guide:
        '1. أضف قائمة المستلمين في ملف campaigns.json.\n2. اضبط الفاصل الزمني المناسب.\n3. نفّذ الاختبار الأولي ثم فعّل الحملة.',
      video_url: '',
      cover_image: '/src/assets/images/project_broadcast_engine_1796327351995.jpg',
      is_paid: 1,
      price: 650,
      currency: 'EGP',
      status: 'published',
      workspace_dir: 'broadcast-engine-pro',
      files: {
        'package.json': JSON.stringify(
          {
            name: 'broadcast-engine-pro',
            version: '1.2.0',
            type: 'module',
            main: 'engine.js',
          },
          null,
          2
        ),
        'campaigns.json': JSON.stringify(
          {
            delayMs: 4500,
            campaigns: [{ title: 'تحديث المنصة', active: true }],
          },
          null,
          2
        ),
        'engine.js': `console.log('Broadcast Engine Pro initialized with safe rate intervals.');\n`,
      },
    },
    {
      slug: 'baileys-starter-kit',
      title: 'حزمة البداية السريعة لبوتات Baileys',
      bot_name: 'ElAraby Starter Kit',
      category: 'أدوات برمجية',
      description:
        'قالب برمجي مجاني ومهيأ لبناء بوتات واتساب من الصفر بنظام الوحدات المنفصلة ومعالجة الأخطاء التلقائية.',
      features: [
        'هيكلة نظيفة جاهزة للتطوير والإضافات',
        'معالجة تلقائية لانقطاع الاتصال وإعادة المحاولة',
        'دعم Pairing Code كخيار أساسي للربط',
        'مناسب للمطورين المبتدئين والمحترفين',
      ],
      usage_guide:
        '1. قم بتنزيل الحزمة وفك الضغط.\n2. نفّذ npm install.\n3. ابدأ كتابة أوامرك داخل مجلد commands.',
      video_url: '',
      cover_image: '/src/assets/images/hero_bot_architecture_1796327351259.jpg',
      is_paid: 0,
      price: 0,
      currency: 'EGP',
      status: 'published',
      workspace_dir: 'baileys-starter-kit',
      files: {
        'package.json': JSON.stringify(
          {
            name: 'baileys-starter-kit',
            version: '1.0.0',
            type: 'module',
            main: 'index.js',
          },
          null,
          2
        ),
        'commands/ping.js': `export function handlePing() {\n  return 'النظام يعمل بكفاءة عالية.';\n}\n`,
        'index.js': `import { handlePing } from './commands/ping.js';\nconsole.log(handlePing());\n`,
      },
    },
  ];

  const projectCount = db.prepare('SELECT COUNT(*) as count FROM projects').get() as { count: number };
  if (projectCount.count === 0) {
    const insertProject = db.prepare(`
      INSERT INTO projects (
        slug, title, bot_name, category, description, features_json,
        usage_guide, video_url, cover_image, is_paid, price, currency, status, workspace_dir
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of initialProjects) {
      const result = insertProject.run(
        p.slug,
        p.title,
        p.bot_name,
        p.category,
        p.description,
        JSON.stringify(p.features),
        p.usage_guide,
        p.video_url,
        p.cover_image,
        p.is_paid,
        p.price,
        p.currency,
        p.status,
        p.workspace_dir
      );
      const projectId = Number(result.lastInsertRowid);
      const wsDir = path.join(WORKSPACES_DIR, p.workspace_dir);
      fs.mkdirSync(wsDir, { recursive: true });
      for (const [relPath, content] of Object.entries(p.files)) {
        const target = path.join(wsDir, relPath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
      }
      syncWorkspaceFilesToDb(projectId, p.workspace_dir);
    }
  } else {
    for (const p of initialProjects) {
      const row = db
        .prepare('SELECT id, workspace_dir FROM projects WHERE slug = ?')
        .get(p.slug) as { id: number; workspace_dir: string } | undefined;
      if (row) {
        const wsDir = path.join(WORKSPACES_DIR, row.workspace_dir);
        if (!fs.existsSync(wsDir)) {
          fs.mkdirSync(wsDir, { recursive: true });
          for (const [relPath, content] of Object.entries(p.files)) {
            const target = path.join(wsDir, relPath);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, content, 'utf8');
          }
          syncWorkspaceFilesToDb(row.id, row.workspace_dir);
        }
      }
    }
  }

  // Restore any custom developer workspace present on disk (e.g. after DB reset / deployment)
  try {
    const seededSlugs = new Set(initialProjects.map((p) => p.workspace_dir));
    for (const entry of fs.readdirSync(WORKSPACES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory() || seededSlugs.has(entry.name)) continue;
      const wsDir = path.join(WORKSPACES_DIR, entry.name);
      const hasWhatsappJs = fs.existsSync(path.join(wsDir, 'whatsapp.js'));
      if (!hasWhatsappJs) continue;

      const existing = db
        .prepare('SELECT id FROM projects WHERE workspace_dir = ? OR slug = ?')
        .get(entry.name, entry.name) as { id: number } | undefined;
      if (!existing) {
        const res = db
          .prepare(
            `INSERT INTO projects (
              slug, title, bot_name, category, description, features_json,
              usage_guide, video_url, cover_image, is_paid, price, currency, status, is_active, workspace_dir
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'EGP', 'published', 1, ?)`
          )
          .run(
            entry.name,
            'بوت محمد العربي التفاعلي (WhatsApp Bot)',
            'محمد العربي',
            'بوتات واتساب',
            'بوت واتساب تفاعلي متصل مباشرة عبر Baileys داخل حاوية معزولة لكل مستخدم مع دعم Pairing Code و QR Code والأوامر الذكية.',
            JSON.stringify([
              'تشغيل مباشر داخل حاوية معزولة لكل مستخدم',
              'دعم كامل للربط عبر Pairing Code و QR Code',
              'قراءة رقم الهاتف تلقائياً عبر متغيرات البيئة PHONE_NUMBER',
              'اتصال دائم وإعادة ربط تلقائية عند الانقطاع',
            ]),
            '1. اضغط على «إضافة بوت» واختر هذا المشروع.\n2. أدخل رقم هاتفك مع مفتاح الدولة واختر Pairing Code أو QR Code.\n3. سيتم تشغيل البوت وعرض كود الربط فوراً.',
            '',
            '/src/assets/images/project_whatsapp_commerce_1796327351849.jpg',
            entry.name
          );
        syncWorkspaceFilesToDb(Number(res.lastInsertRowid), entry.name);
      }
    }
  } catch {
    // ignore workspace recovery errors
  }

  // Sync per-project bot_code column from existing workspace whatsapp.js / bot entry if empty
  try {
    const projectRows = db
      .prepare('SELECT id, workspace_dir, bot_code FROM projects')
      .all() as Array<{ id: number; workspace_dir: string; bot_code: string }>;
    for (const row of projectRows) {
      if (!row.workspace_dir) continue;
      const wsDir = path.resolve(WORKSPACES_DIR, row.workspace_dir);
      if (!wsDir.startsWith(WORKSPACES_DIR + path.sep) || !fs.existsSync(wsDir)) continue;
      if (!String(row.bot_code || '').trim()) {
        for (const candidate of ['whatsapp.js', 'bot.js', 'whatsapp.py']) {
          const filePath = path.join(wsDir, candidate);
          if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            const code = fs.readFileSync(filePath, 'utf8');
            if (code.trim()) {
              db.prepare('UPDATE projects SET bot_code = ? WHERE id = ?').run(code, row.id);
              break;
            }
          }
        }
      }
    }
  } catch {
    // ignore initial bot_code sync errors
  }
}

export function backupDatabase(): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(BACKUPS_DIR, `platform-${timestamp}.db`);
  db.backup(backupFile);
  const existing = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.db'))
    .sort()
    .reverse();
  for (const stale of existing.slice(5)) {
    fs.unlinkSync(path.join(BACKUPS_DIR, stale));
  }
  return backupFile;
}

seedInitialData();
try {
  for (const entry of fs.readdirSync(WORKSPACES_DIR, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      ensureWorkspaceWritableBySandbox(path.join(WORKSPACES_DIR, entry.name));
    }
  }
} catch {
  // ignore
}
