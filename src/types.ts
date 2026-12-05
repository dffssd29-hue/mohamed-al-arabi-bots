export interface User {
  id: number;
  name: string;
  email: string;
  email_verified: number;
  role: string;
  is_active: number;
  created_at: string;
}

export interface ProjectFile {
  id: number;
  file_path: string;
  is_directory: number;
  size_bytes: number;
  updated_at: string;
}

export interface Project {
  id: number;
  slug: string;
  title: string;
  bot_name: string;
  category: string;
  description: string;
  features: string[];
  usage_guide: string;
  commands_guide?: string;
  bot_code?: string;
  video_url: string;
  cover_image: string;
  is_paid: boolean;
  price: number;
  currency: string;
  status: 'draft' | 'published' | 'hidden';
  is_active?: boolean;
  downloads_count: number;
  created_at: string;
  updated_at: string;
  has_access: boolean;
  files?: ProjectFile[];
  access_type?: string;
  granted_at?: string;
}

export interface PostItem {
  id: number;
  title: string;
  description: string;
  image_url: string;
  is_published: boolean;
  created_at: string;
  updated_at: string;
}

export interface ServiceItem {
  id: number;
  title: string;
  description: string;
  category: string;
  price_label: string;
  is_visible: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ActivityNotification {
  id: string;
  type: string;
  title: string;
  details: string;
  created_at: string;
}

export interface PaymentMethod {
  id: number;
  name: string;
  code: string;
  account_number: string;
  instructions: string;
  is_active: number;
  sort_order: number;
}

export interface PaymentRecord {
  id: number;
  user_id: number;
  project_id: number;
  payment_method_id: number;
  amount: number;
  currency: string;
  proof_image_path: string;
  transaction_note: string;
  status: 'pending' | 'approved' | 'rejected';
  admin_note: string;
  reviewed_by: string;
  reviewed_at: string | null;
  created_at: string;
  project_title?: string;
  payment_method_name?: string;
  user_name?: string;
  user_email?: string;
}

export interface SupportTicket {
  id: number;
  user_id: number;
  subject: string;
  category: string;
  message: string;
  attachment_path: string;
  status: 'new' | 'in_review' | 'replied' | 'closed';
  created_at: string;
  updated_at: string;
  user_name?: string;
  user_email?: string;
}

export interface TicketReply {
  id: number;
  ticket_id: number;
  sender_id: number | null;
  sender_role: 'user' | 'developer';
  sender_name: string;
  message: string;
  attachment_path: string;
  created_at: string;
}

export interface BotCommandRule {
  trigger: string;
  response: string;
  enabled: boolean;
}

export interface WhatsAppBotLogEntry {
  time: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface WhatsAppSession {
  id: number;
  user_id?: number;
  project_id: number;
  phone_number: string;
  link_method: 'pairing' | 'qr';
  pairing_code: string;
  qr_data_url: string;
  status:
    | 'idle'
    | 'disconnected'
    | 'generating_code'
    | 'connecting'
    | 'awaiting_pairing'
    | 'awaiting_qr'
    | 'connected'
    | 'reconnecting'
    | 'stopped'
    | 'expired'
    | 'error';
  status_message: string;
  commands: BotCommandRule[];
  error_logs: WhatsAppBotLogEntry[];
  has_credentials?: boolean;
  last_connected_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  project_title: string;
  bot_name: string;
  user_name?: string;
  user_email?: string;
}

export interface NotificationItem {
  id: number;
  user_id: number;
  title: string;
  body: string;
  type: string;
  link_url: string;
  is_read: number;
  created_at: string;
}

export interface UserSessionItem {
  id: number;
  user_agent: string;
  ip_address: string;
  created_at: string;
  last_active_at: string;
  expires_at: string;
}

export interface RuntimeLog {
  time: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

export interface RuntimeStatus {
  status: 'stopped' | 'running' | 'error';
  pid: number | null;
  startedAt: string | null;
  cwd?: string;
  logs: RuntimeLog[];
}

export interface DeveloperAccount {
  id: number;
  name: string;
  email: string;
  role: 'super_admin' | 'admin';
  is_active: number;
  created_by_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface AuditLog {
  id: number;
  actor_email: string;
  actor_role?: string;
  action: string;
  target_type: string;
  target_id: string;
  details: string;
  ip_address: string;
  created_at: string;
}

export interface DevOverview {
  developerProfile: {
    id: number | null;
    name: string;
    email: string;
    role: 'super_admin' | 'admin';
  };
  stats: {
    totalUsers: number;
    totalProjects: number;
    publishedProjects: number;
    totalBotsCount: number;
    approvedSalesCount: number;
    totalPaymentsCount: number;
    pendingPaymentsCount: number;
    totalRevenue: number;
    newTicketsCount: number;
    openTicketsCount: number;
    connectedBotsCount: number;
  };
  twoFactorEnabled: boolean;
  recentActivities: ActivityNotification[];
  developers?: DeveloperAccount[];
  users: User[];
  projects: Project[];
  posts: PostItem[];
  services: ServiceItem[];
  payments: PaymentRecord[];
  paymentMethods: PaymentMethod[];
  tickets: SupportTicket[];
  whatsappSessions: WhatsAppSession[];
  auditLogs: AuditLog[];
  settings: Record<string, string>;
  emailStatus: {
    configured: boolean;
    source: string;
    serviceId: string;
    templateId: string;
    senderName: string;
  };
}


