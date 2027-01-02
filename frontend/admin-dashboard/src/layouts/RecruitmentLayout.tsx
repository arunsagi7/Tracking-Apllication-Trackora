import {
  Activity,
  BarChart3,
  BriefcaseBusiness,
  ClipboardCheck,
  Handshake,
  LayoutDashboard,
  ListChecks,
  Search,
  Settings2,
  UserRoundSearch,
  UsersRound,
  Video,
} from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { cn } from '@/utils/cn'

const recruitmentNav = [
  { label: 'Overview', path: '/job-applications', end: true, icon: LayoutDashboard },
  { label: 'Job openings', path: '/job-applications/openings', icon: BriefcaseBusiness },
  { label: 'All applications', path: '/job-applications/applications', icon: UsersRound },
  { label: 'Hiring pipeline', path: '/job-applications/pipeline', icon: Activity },
  { label: 'Interviews', path: '/job-applications/interviews', icon: Video },
  { label: 'Assessments', path: '/job-applications/assessments', icon: ClipboardCheck },
  { label: 'Offers', path: '/job-applications/offers', icon: Handshake },
  { label: 'Onboarding', path: '/job-applications/onboarding', icon: ListChecks },
  { label: 'Talent discovery', path: '/job-applications/discovery', icon: UserRoundSearch },
  { label: 'Talent pool', path: '/job-applications/talent-pool', icon: Search },
  { label: 'Analytics', path: '/job-applications/analytics', icon: BarChart3 },
  { label: 'Settings', path: '/job-applications/settings', icon: Settings2 },
]

const headings: Record<string, { title: string; subtitle: string }> = {
  '/job-applications': { title: 'Recruitment overview', subtitle: 'Applications, pipeline health & upcoming actions' },
  '/job-applications/openings': { title: 'Job openings', subtitle: 'Roles represented by candidate applications' },
  '/job-applications/applications': { title: 'All applications', subtitle: 'Review candidate applications and profiles' },
  '/job-applications/pipeline': { title: 'Hiring pipeline', subtitle: 'Move candidates through recruitment stages' },
  '/job-applications/interviews': { title: 'Interviews', subtitle: 'Candidates currently in interview' },
  '/job-applications/assessments': { title: 'Assessments', subtitle: 'Candidates currently being assessed' },
  '/job-applications/offers': { title: 'Offer management', subtitle: 'Approval, released and accepted offers' },
  '/job-applications/onboarding': { title: 'Joining & onboarding', subtitle: 'Accepted offers and joined candidates' },
  '/job-applications/discovery': { title: 'Talent discovery', subtitle: 'Candidates who completed the full talent profile' },
  '/job-applications/talent-pool': { title: 'Talent pool', subtitle: 'Candidates selected for future opportunities' },
  '/job-applications/analytics': { title: 'Recruitment analytics', subtitle: 'Application volume, stage mix and profile completion' },
  '/job-applications/settings': { title: 'Recruitment settings', subtitle: 'Review the hiring stages used by this workspace' },
}

export function RecruitmentLayout() {
  const { pathname } = useLocation()
  const meta = headings[pathname] ?? headings['/job-applications']
  return <div className="-mx-4 -my-6 min-h-[calc(100vh-4rem)] bg-[#F8F9FA] text-[#1F2937] sm:-mx-6">
    <header className="sticky top-16 z-20 flex min-h-[72px] flex-wrap items-center justify-between gap-3 border-b border-[#E8EAF0] bg-white px-4 py-3 shadow-[0_1px_4px_rgba(15,23,42,0.04)] lg:px-6">
      <div className="flex min-w-[200px] items-center gap-3">
        <span className="rounded-lg bg-brand-50 px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.13em] text-brand-700">Hiring</span>
        <span className="h-8 w-px bg-[#E8EAF0]" />
        <div className="min-w-0"><h1 className="truncate text-[15px] font-bold leading-tight">{meta.title}</h1><p className="truncate text-[11px] text-[#6B7280]">{meta.subtitle}</p></div>
      </div>
      <nav aria-label="Job application" className="flex max-w-full items-center gap-1 overflow-x-auto pb-0.5">
        {recruitmentNav.map(({ label, path, end, icon: Icon }) => <NavLink key={path} to={path} end={end} className={({ isActive }) => cn(
          'flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors',
          isActive ? 'bg-brand-600 text-white shadow-sm' : 'text-[#526078] hover:bg-brand-50 hover:text-brand-700',
        )}><Icon size={16} strokeWidth={1.9}/>{label}</NavLink>)}
      </nav>
    </header>
    <main className="space-y-5 p-4 sm:p-5 lg:p-6"><Outlet/></main>
  </div>
}
