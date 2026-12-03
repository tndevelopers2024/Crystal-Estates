import {
  LayoutDashboard,
  GitBranch,
  Clock,
  Compass,
  TrendingUp,
  BarChart2,
  Building2,
  CreditCard,
  FileText,
  History,
  MessageSquare,
  Briefcase,
  Map,
  UserCheck,
  Contact,
  Settings,
  Newspaper,
  Images,
} from 'lucide-react'

export const NAVIGATION_SECTIONS = [
  {
    title: 'WORKSPACE',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, path: '/dashboard' },
      { id: 'leads', label: 'Leads pipeline', icon: GitBranch, path: '/leads' },
      { id: 'customers', label: 'Customers', icon: Contact, path: '/customers' },
      { id: 'followups', label: 'Follow-ups', icon: Clock, path: '/followups' },
      { id: 'visits', label: 'Site visits', icon: Compass, path: '/visits' },
    ],
  },
  {
    title: 'INSIGHTS',
    items: [
      { id: 'management', label: 'Management', icon: TrendingUp, path: '/management' },
      { id: 'reports', label: 'Reports', icon: BarChart2, path: '/reports' },
    ],
  },
  {
    title: 'SALES',
    items: [
      { id: 'properties', label: 'Properties', icon: Building2, path: '/properties' },
      { id: 'plot-activity', permissionId: 'properties', label: 'Plot activity', icon: History, path: '/plot-activity' },
      { id: 'payments', label: 'Payments', icon: CreditCard, path: '/payments' },
      { id: 'documents', label: 'Documents', icon: FileText, path: '/documents' },
      { id: 'whatsapp', label: 'WhatsApp', icon: MessageSquare, badge: '3', path: '/whatsapp' },
    ],
  },
  {
    title: 'LAND',
    items: [
      { id: 'vendors', label: 'Vendors & landowners', icon: Briefcase, path: '/vendors' },
      { id: 'landrecords', label: 'Land records', icon: Map, path: '/landrecords' },
    ],
  },
  {
    title: 'WEBSITE',
    items: [
      { id: 'news', label: 'News', icon: Newspaper, path: '/news' },
      { id: 'gallery', label: 'Project gallery', icon: Images, path: '/gallery' },
    ],
  },
  {
    title: 'ADMIN',
    items: [
      { id: 'team', label: 'Team & roles', icon: UserCheck, path: '/team' },
      { id: 'settings', label: 'Settings', icon: Settings, path: '/settings' },
    ],
  },
]
