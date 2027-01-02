
import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, BriefcaseBusiness, CalendarClock, CheckCircle2, Search, UserRoundSearch } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { Card } from '@/components/common/Card'
import { talentProfileService, type TalentProfile } from '@/services/talentProfileService'
import { candidateName, candidateRole, HIRING_STAGES, profileStage } from '@/pages/TalentProfiles/recruitmentData'
import { toUserMessage } from '@/utils/apiError'
const titleFor = (path: string) => path.split('/').at(-1) ?? 'openings'
const sectionNames: Record<string, string> = {  openings: 'Job openings', pipeline: 'Hiring pipeline', interviews: 'Interviews', assessments: 'Assessments',  offers: 'Offer management', onboarding: 'Joining & onboarding', discovery: 'Talent discovery',  'talent-pool': 'Talent pool', analytics: 'Recruitment analytics', settings: 'Recruitment settings',}
const selectClass = 'rounded-lg border border-line bg-white px-2.5 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none'
export default function RecruitmentSectionPage() {
  const location = useLocation()
  const section = titleFor(location.pathname)
  const [profiles, setProfiles] = useState<TalentProfile[]>([])
  const [query, setQuery] = useState('')
  const [error,
      setError] = useState('')
  const [busyId,
      setBusyId] = useState<string | null>(null)
  const [reload,
      setReload] = useState(0)
  useEffect(() => {    let active = true
      talentProfileService.list().then((items) => { if (active) setProfiles(items) }).catch((e: unknown) => { if (active)
      setError(toUserMessage(e)) })
      return () => { active = false }  }, [reload])
  const visible = useMemo(() => {  
  const q = query.trim().toLowerCase()
      return profiles.filter((p) => {    
  const stage = profileStage(p)    
  const matchQuery = !q || `${candidateName(p)} ${candidateRole(p)} ${p.data.values?.email ?? ''}`.toLowerCase().includes(q)
      if (!matchQuery) return false
      if (section === 'interviews') return stage === 'Interview'
      if (section === 'assessments') return stage === 'Assessment'
      if (section === 'offers') return ['Approval','Offer released','Offer accepted'].includes(stage)
      if (section === 'onboarding') return ['Offer accepted','Pre-joining','Joined'].includes(stage)
      if (section === 'discovery') return p.completed_level >= 3
      if (section === 'talent-pool') return p.data.recruitment?.pool === true
      return true    })  }, [profiles, query, section])
  const changeStage = async (profile: TalentProfile, stage: string) => {
      setBusyId(profile.id);
      setError('')
      try {
      await talentProfileService.update(profile.id, {        data: { ...profile.data, recruitment: { ...profile.data.recruitment, stage } },        completed_level: profile.completed_level,        status: profile.status,      })
      setReload((n) => n + 1)    } catch (e) {
      setError(toUserMessage(e)) } finally {
      setBusyId(null) }  }
  const appTable = (rows: TalentProfile[], stageControls = false) => rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left text-sm"><thead className="border-b border-line bg-slate-50 text-[11px] uppercase tracking-wide text-ink-muted"><tr><th className="px-3 py-3">Candidate</th><th className="px-3 py-3">Role</th><th className="px-3 py-3">Applied profile</th><th className="px-3 py-3">Stage</th><th className="px-3 py-3">Recruiter</th><th className="px-3 py-3">Next action</th><th className="px-3 py-3"/></tr></thead><tbody>{rows.map((p) => <tr key={p.id} className="border-b border-line last:border-0"><td className="px-3 py-3 font-semibold text-ink">{candidateName(p)}<small className="mt-0.5 block font-normal text-ink-muted">{p.data.values?.email || 'No email yet'}</small></td><td className="px-3 py-3">{candidateRole(p)}</td><td className="px-3 py-3"><span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">Level {p.completed_level} / 3</span></td><td className="px-3 py-3">{stageControls ? <select aria-label={`Recruitment stage for ${candidateName(p)}`} className={selectClass} disabled={busyId===p.id} value={profileStage(p)} onChange={(e)=>void changeStage(p,e.target.value)}>{HIRING_STAGES.map((stage)=><option key={stage}>{stage}</option>)}</select> : profileStage(p)}</td><td className="px-3 py-3">{p.data.recruitment?.owner || 'Unassigned'}</td><td className="px-3 py-3">{p.data.recruitment?.next || '—'}</td><td className="px-3 py-3"><Link to="/job-applications/applications" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700">View profile <ArrowRight size={14}/></Link></td></tr>)}</tbody></table></div> : <div className="py-12 text-center"><UserRoundSearch className="mx-auto mb-2 text-ink-muted"/><p className="text-sm text-ink-muted">No candidates in this section yet.</p></div>
  const pageTitle = sectionNames[section] ?? 'Recruitment workspace'
  const groupedRoles = [...new Set(profiles.map(candidateRole))].map((role) => ({ role, candidates: profiles.filter((p) => candidateRole(p) === role) }))
  return <div className="space-y-5">    <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-semibold text-ink">{pageTitle}</h2><p className="mt-1 text-sm text-ink-muted">{section === 'openings' ? 'Roles and applicant counts from submitted applications.' : 'Live candidate data from your organization.'}</p></div>{!['settings','analytics'].includes(section) && <label className="relative block"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"/><input className="rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm" placeholder="Search candidates" value={query} onChange={(e)=>setQuery(e.target.value)}/></label>}</div>    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}    {section === 'openings' ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{groupedRoles.length ? groupedRoles.map(({role,candidates})=><Card key={role} className="p-5"><div className="flex items-start justify-between"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><BriefcaseBusiness size={20}/></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-ink-muted">{candidates.length} applications</span></div><h3 className="mt-4 font-semibold text-ink">{role}</h3><p className="mt-1 text-sm text-ink-muted">{candidates[0]?.data.values?.company || 'Billiontags'}</p><Link to="/job-applications/applications" className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">View applications <ArrowRight size={14}/></Link></Card>) : <Card className="p-8 text-center text-sm text-ink-muted sm:col-span-2 xl:col-span-3">No roles have applications yet. Share the public application link to receive candidates.</Card>}</div>      : section === 'pipeline' ? <div className="flex gap-3 overflow-x-auto pb-2">{HIRING_STAGES.map((stage)=>{const rows=visible.filter((p)=>profileStage(p)===stage);
  return <div key={stage} className="w-64 shrink-0 rounded-xl bg-slate-100 p-3"><h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-ink">{stage}<span className="rounded-full bg-white px-2 py-0.5 text-xs text-ink-muted">{rows.length}</span></h3>{rows.map((p)=><Card key={p.id} className="mb-2 p-3"><b className="text-sm text-ink">{candidateName(p)}</b><p className="mt-1 text-xs text-ink-muted">{candidateRole(p)} · Level {p.completed_level}</p><select aria-label={`Move ${candidateName(p)} to stage`} className={`${selectClass} mt-3 w-full`} disabled={busyId===p.id} value={profileStage(p)} onChange={(e)=>void changeStage(p,e.target.value)}>{HIRING_STAGES.map((option)=><option key={option}>{option}</option>)}</select></Card>)}</div>})}</div>      : section === 'analytics' ? <><div className="grid gap-4 sm:grid-cols-3"><Card className="p-5"><span className="text-sm text-ink-muted">Applications received</span><b className="mt-2 block text-3xl">{profiles.length}</b></Card><Card className="p-5"><span className="text-sm text-ink-muted">Full profiles</span><b className="mt-2 block text-3xl">{profiles.filter((p)=>p.completed_level>=3).length}</b></Card><Card className="p-5"><span className="text-sm text-ink-muted">Active pipeline</span><b className="mt-2 block text-3xl">{profiles.filter((p)=>!['Joined','Rejected','Withdrawn'].includes(profileStage(p))).length}</b></Card></div><Card className="p-5 sm:p-6"><h3 className="mb-4 font-semibold">Stage distribution</h3><div className="space-y-3">{HIRING_STAGES.map((stage)=>{const count=profiles.filter((p)=>profileStage(p)===stage).length;
  return <div key={stage}><div className="mb-1 flex justify-between text-sm"><span>{stage}</span><b>{count}</b></div><div className="h-2 rounded bg-slate-100"><div className="h-2 rounded bg-brand-500" style={{width:`${profiles.length?count/profiles.length*100:0}%`}}/></div></div>})}</div></Card></>      : section === 'settings' ? <Card className="p-5 sm:p-6"><h3 className="font-semibold">Hiring stages</h3><p className="mt-1 text-sm text-ink-muted">Candidates move through these stages in the hiring pipeline.</p><div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{HIRING_STAGES.map((stage,i)=><div key={stage} className="flex items-center gap-3 rounded-lg border border-line p-3"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{i+1}</span><span className="text-sm font-medium">{stage}</span></div>)}</div></Card>      : <Card className="overflow-hidden p-4 sm:p-5">{section==='interviews'&&<div className="mb-4 flex items-center gap-2 text-sm text-ink-muted"><CalendarClock size={16}/>Move a candidate to Interview in the hiring pipeline to track them here.</div>}{section==='assessments'&&<div className="mb-4 flex items-center gap-2 text-sm text-ink-muted"><CheckCircle2 size={16}/>Move a candidate to Assessment in the hiring pipeline to track them here.</div>}{appTable(visible, section==='pipeline')}</Card>}  </div>}