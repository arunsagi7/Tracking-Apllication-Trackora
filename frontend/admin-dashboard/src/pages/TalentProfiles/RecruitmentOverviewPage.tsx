import { useEffect, useState } from 'react'
import { Activity, ArrowRight, BriefcaseBusiness, CheckCircle2, Clock3, Copy, Link2, UsersRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '@/components/common/Card'
import { StatCard } from '@/components/common/StatCard'
import { talentProfileService, type TalentProfile } from '@/services/talentProfileService'
import { candidateName, candidateRole, HIRING_STAGES, profileStage } from '@/pages/TalentProfiles/recruitmentData'
import { toUserMessage } from '@/utils/apiError'
import { useAuthStore } from '@/stores/authStore'

export default function RecruitmentOverviewPage() {
  const user = useAuthStore((s) => s.user)
  const [profiles, setProfiles] = useState<TalentProfile[]>([])
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let current = true
    talentProfileService.list().then((items) => { if (current) setProfiles(items) }).catch((e: unknown) => { if (current) setError(toUserMessage(e)) })
    return () => { current = false }
  }, [])

  const count = (stage: string) => profiles.filter((profile) => profileStage(profile) === stage).length
  const activeCount = profiles.filter((p) => !['Joined', 'Rejected', 'Withdrawn'].includes(profileStage(p))).length
  const awaiting = profiles.filter((p) => profileStage(p) === 'New application' || profileStage(p) === 'Screening').length
  const offers = profiles.filter((p) => ['Approval', 'Offer released', 'Offer accepted'].includes(profileStage(p))).length
  const joined = count('Joined')
  const applicationLink = `${window.location.origin}/apply/${user?.organization.slug ?? ''}`
  const copyApplicationLink = async () => {
    try {
      await navigator.clipboard.writeText(applicationLink)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      window.prompt('Copy the public application link:', applicationLink)
    }
  }

  return <div className="space-y-5">
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <Card className="flex flex-wrap items-center justify-between gap-4 border-brand-100 bg-brand-50/60 p-4 sm:p-5">
      <div className="flex min-w-0 items-start gap-3"><span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-brand-600"><Link2 size={18}/></span><div className="min-w-0"><h2 className="text-sm font-semibold text-ink">Public application link</h2><p className="mt-1 text-xs text-ink-muted">Share this link with students. They can apply without a Trackora login.</p><a href={applicationLink} target="_blank" rel="noreferrer" className="mt-1.5 block truncate text-sm font-semibold text-brand-700 underline decoration-brand-300 underline-offset-2">{applicationLink}</a></div></div>
      <button type="button" onClick={()=>void copyApplicationLink()} className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold text-ink hover:bg-slate-50"><Copy size={15}/>{copied?'Copied':'Copy link'}</button>
    </Card>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard label="Applications" value={String(profiles.length)} icon={UsersRound} hint="All received profiles" demo={false}/>
      <StatCard label="Needs review" value={String(awaiting)} icon={Clock3} hint="New application or screening" demo={false}/>
      <StatCard label="Offers in progress" value={String(offers)} icon={BriefcaseBusiness} hint="Approval through acceptance" demo={false}/>
      <StatCard label="Joined" value={String(joined)} icon={CheckCircle2} hint="Completed hires" demo={false}/>
    </div>
    <div className="grid gap-5 xl:grid-cols-[1.1fr_0.9fr]">
      <Card className="p-5 sm:p-6">
        <div className="mb-5 flex items-center justify-between gap-3"><div><h2 className="font-semibold text-ink">Hiring funnel</h2><p className="mt-1 text-sm text-ink-muted">Candidate count by current recruitment stage</p></div><Activity size={18} className="text-brand-600"/></div>
        <div className="space-y-3">{HIRING_STAGES.slice(0,10).map((stage) => <div key={stage}><div className="mb-1 flex items-center justify-between text-sm"><span className="text-ink-muted">{stage}</span><b className="text-ink">{count(stage)}</b></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{width:`${profiles.length ? count(stage) / profiles.length * 100 : 0}%`}}/></div></div>)}</div>
      </Card>
      <Card className="p-5 sm:p-6">
        <div className="mb-5 flex items-center justify-between"><div><h2 className="font-semibold text-ink">Recent applications</h2><p className="mt-1 text-sm text-ink-muted">Latest candidate profiles received</p></div><Link to="/job-applications/applications" className="flex items-center gap-1 text-sm font-semibold text-brand-700">View all <ArrowRight size={15}/></Link></div>
        {profiles.length ? <div className="divide-y divide-line">{profiles.slice(0,6).map((p) => <Link key={p.id} to="/job-applications/applications" className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"><div className="min-w-0"><b className="block truncate text-sm text-ink">{candidateName(p)}</b><span className="text-xs text-ink-muted">{candidateRole(p)} · {p.data.values?.email || 'No email'}</span></div><span className="shrink-0 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">{profileStage(p)}</span></Link>)}</div> : <p className="py-8 text-center text-sm text-ink-muted">No applications yet. Share your public application link to get started.</p>}
      </Card>
    </div>
    <div className="grid gap-5 lg:grid-cols-3">
      <Card className="p-5"><h2 className="font-semibold text-ink">Application depth</h2><p className="mt-1 text-sm text-ink-muted">How far candidates have progressed</p><div className="mt-4 space-y-3">{[1,2,3].map((level) => {const total=profiles.filter((p)=>p.completed_level>=level).length;return <div key={level}><div className="mb-1 flex justify-between text-sm"><span>Level {level} · {['Quick apply','Professional profile','Talent showcase'][level-1]}</span><b>{total}</b></div><div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-brand-500" style={{width:`${profiles.length?total/profiles.length*100:0}%`}}/></div></div>})}</div></Card>
      <Card className="p-5 lg:col-span-2"><h2 className="font-semibold text-ink">Recruitment workspace</h2><p className="mt-1 text-sm text-ink-muted">Open a section from the header to review applicants and manage each hiring stage.</p><div className="mt-4 grid gap-3 sm:grid-cols-3">{[['All applications','/job-applications/applications'],['Hiring pipeline','/job-applications/pipeline'],['Talent discovery','/job-applications/discovery']].map(([label,path])=><Link key={path} to={path} className="rounded-xl border border-line p-4 text-sm font-semibold text-ink transition hover:border-brand-300 hover:bg-brand-50">{label}<span className="mt-1 block text-xs font-normal text-ink-muted">Open workspace →</span></Link>)}</div><p className="mt-4 text-xs text-ink-faint">Active candidates: {activeCount}</p></Card>
    </div>
  </div>
}
