import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ArrowLeft, BriefcaseBusiness, Check, ChevronLeft, ChevronRight, Copy, Download, FileText, Plus, Search, Trash2, Upload, UserRound } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { talentProfileService, type TalentProfile, type TalentProfileAttachment, type RecruitmentDetails } from '@/services/talentProfileService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'

type Field = { id: string; label: string; type?: 'textarea' | 'select' | 'number' | 'date' | 'email' | 'url' | 'tel' | 'file'; options?: string[]; required?: boolean }
const f = (id: string, label: string, type?: Field['type'], options?: string[], required = false): Field => ({ id, label, type, options, required })
const roles = ['Open to opportunities','HR','Sales','Business development','Account management','Marketing','Media buying','Design','Content','Engineering','Product','Data analytics','Finance','Operations','Administration','Leadership','Other']
const fieldSets: Record<number, Field[]> = {
  1: [f('name','Full name',undefined,undefined,true),f('email','Email','email',undefined,true),f('phone','Mobile number','tel',undefined,true),f('location','Current location',undefined,undefined,true),f('company','Company','select',['Billiontags'],true),f('role','Role / department','select',roles,true),f('type','Employment type','select',['Full-time','Part-time','Internship','Contract','Freelance'],true),f('experience','Total experience','select',['Fresher','Under 1 year','1–3 years','3–5 years','5–10 years','10+ years'],true),f('lastrole','Current / last designation'),f('lastcompany','Current / last company'),f('expected','Expected annual CTC (INR)','number'),f('notice','Notice period','select',['Immediate','15 days','30 days','60 days','90 days','Other']),f('resume','Résumé / CV attachment','file'),f('linkedin','LinkedIn / portfolio','url'),f('source','How did you discover us?','select',['LinkedIn','Job portal','Referral','Website','Social media','Other'])],
  2: [f('preferred','Preferred name'),f('locations','Preferred work locations'),f('languages','Languages and proficiency'),f('website','Personal website','url'),f('otherSkills','Other skills'),f('skillDetails','Skill proficiency, years of use and evidence','textarea'),f('otherTools','Other tools / proficiency'),f('certs','Certifications and courses','textarea'),f('capEvidence','Examples, team size, budgets or results','textarea'),f('ctc','Current annual CTC (optional)','number'),f('fixed','Fixed CTC','number'),f('variable','Variable CTC','number'),f('joining','Earliest joining date','date'),f('workmode','Work mode','select',['Office','Hybrid','Remote']),f('relocate','Willing to relocate?','select',['Yes','No','Negotiable']),f('travel','Willing to travel?','select',['Yes','No']),f('timezone','International time zones?','select',['Yes','No','Negotiable']),f('alternate','Other roles of interest'),f('goals','Three-year career goals','textarea'),f('learning','Skills you want to develop'),f('portfolio','Portfolio link','url'),f('samples','Work samples / certificates link','url'),f('case','Case studies or achievements','textarea')],
  3: [f('otherTalent','Something else I can do'),f('bigbrag','My biggest brag is…','textarea'),f('think','I am more of a…','select',['Thinker','Doer','Both']),f('create','I enjoy…','select',['Creating','Improving','Scaling']),f('drawn','I am drawn to…','select',['People','Numbers','Ideas','Technology','Design']),f('style','I prefer to…','select',['Lead','Collaborate','Work independently']),f('strength','My strength','select',['Speed','Accuracy','Creativity','Consistency','Adaptability','Resourcefulness']),f('topics','Topics I could talk about for hours'),f('learned','Last interesting thing I learned'),f('obsession','What I am learning now'),f('inspiration','Who inspires me and why'),f('selftaught','A skill I taught myself'),f('dream','My ultimate ambition','textarea'),f('pitch','Pitch yourself or an idea','textarea'),f('showcase','Video / portfolio / personal brand link','url'),f('upload','Pitch deck / achievement link','url'),f('pool','I agree to be considered for future opportunities.')],
}
const skillGroups: Record<string, string[]> = {
  'Business & sales':['Strategy','Research','Lead generation','Cold calling','Negotiation','Partnerships','Account management','P&L management'],
  'Marketing & media':['Digital marketing','Programmatic advertising','Media planning','Meta Ads','Google Ads','SEO','Brand strategy','Influencer marketing','Copywriting'],
  Creative:['Graphic design','UI/UX','Photography','Videography','Video editing','Animation','Content writing'],
  'Technology & data':['Frontend','Backend','App development','Testing','Product management','Data analysis','SQL','Excel','AI prompting','Automation'],
  'People & operations':['Recruitment','Payroll','Training','People management','Project management','Procurement','Logistics','Quality assurance','Accounting','Financial modelling','Compliance','Public speaking','Mentoring'],
}
const chipGroups: Record<number, { id: string; title: string; items: string[]; max?: number }[]> = {
  2: [
    ...Object.entries(skillGroups).map(([title, items]) => ({ id: `skill_${title}`, title, items })),
    { id:'tools',title:'Tools & software',items:'Excel,Google Sheets,Notion,Figma,Canva,Photoshop,Illustrator,Premiere Pro,DV360,Google Ads,Meta Ads,GA4,Power BI,ChatGPT,Gemini,Claude,HubSpot,Salesforce,Zoho,Jira,GitHub,Tally,Zapier,n8n'.split(',') },
    { id:'capabilities',title:'Professional capabilities',items:['Managed a team','Managed clients','International clients','Managed budgets','Revenue targets','P&L ownership','Built a team','Launched a product','Improved processes','Mentored employees','Cross-functional projects','Automated processes'] },
    { id:'priorities',title:'What matters to you? (choose up to five)',items:['Compensation','Growth','Learning','Security','Recognition','Work-life balance','Leadership','Autonomy','International exposure','Mentorship','Culture','Flexibility'],max:5 },
  ],
  3: [
    { id:'powers',title:'Unlock your superpowers (choose up to three)',items:['Idea Machine','Execution Expert','Problem Solver','Creative Mind','Numbers Brain','People Magnet','Entrepreneur','Storyteller','Fast Learner','System Builder','Deal Maker','Deep Thinker','Natural Leader','Tech Wizard','Achiever','Explorer'],max:3 },
    { id:'hidden',title:'Hidden talents',items:['Singing','Dancing','Acting','Music','Comedy','Anchoring','Painting','Photography','Fashion styling','Interior design','Poetry','Public speaking','Debating','Teaching','Community building','YouTube','Podcasting','Blogging','Personal branding','Side business','Sports','Martial arts','Cooking','Chess','Languages','Volunteering'] },
    { id:'brags',title:'Bragging rights',items:['Started a business','Earned from a side hustle','Built an app','Grew a social following','Won a competition','Received an award','Built a community','Organized an event','Published something','Mentored others','Self-taught a skill','Overcame a challenge','Solved an overlooked problem','Created something from scratch'] },
    { id:'dreams',title:'Dreams',items:['CEO','Entrepreneur','Business leader','Creative director','Technology leader','Investor','Innovator','Expert','Speaker','Author','Creator','Mentor','Global leader','Still exploring'] },
    { id:'opportunities',title:'Beyond a conventional job',items:['Full-time career','Future leadership','New ventures','Innovation projects','Creative collaboration','Strategic partnerships','Mentorship','International opportunities','Special projects','Community building','Freelance','Exploring potential'] },
  ],
}
const questions = ['If we gave you ₹10 lakh and a team of five, what would you build?','If you were CEO for a day, what would you change?','Invent your own designation.','What is your unfair advantage?','What is your craziest experiment?','Tell us about a problem you solved.','What would you build even if nobody paid you?','What could you become world-class at?','What problem in the world would you solve?','Surprise us with something not on your résumé.']
const inputClass = 'mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100'
const displayLabel = (key: string) => key.replace(/^(education|employment)(\d+)_/, (_, kind: string, index: string) => `${kind} ${Number(index) + 1} `).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase())

interface TalentProfilesPageProps { publicMode?: boolean; organizationSlug?: string }

export default function TalentProfilesPage({ publicMode = false, organizationSlug = '' }: TalentProfilesPageProps) {
  const user = useAuthStore((s) => s.user)
  const [items, setItems] = useState<TalentProfile[]>([])
  const [viewing, setViewing] = useState<TalentProfile | null>(null)
  const [profileId, setProfileId] = useState<string | null>(() => publicMode ? sessionStorage.getItem(`trackora-public-application:${organizationSlug}:id`) : null)
  const [applicationToken, setApplicationToken] = useState<string | null>(() => publicMode ? sessionStorage.getItem(`trackora-public-application:${organizationSlug}:token`) : null)
  const [editorOpen, setEditorOpen] = useState(publicMode)
  const [organizationName, setOrganizationName] = useState('BillionTalent')
  const [publicCompleted, setPublicCompleted] = useState(false)
  const [level, setLevel] = useState(1)
  const [done, setDone] = useState(0)
  const [values, setValues] = useState<Record<string,string>>({})
  const [chips, setChips] = useState<Record<string,string[]>>({})
  const [records, setRecords] = useState({ education: 1, employment: 1 })
  const [recruitment, setRecruitment] = useState<RecruitmentDetails>({ stage: 'New application', owner: '', next: '', due: '', score: '', interview: '', offer: '', joining: '', pool: false, notes: [] })
  const [attachments, setAttachments] = useState<TalentProfileAttachment[]>([])
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const refresh = async () => { try { setItems(await talentProfileService.list(search)) } catch (e) { setError(toUserMessage(e)) } }
  useEffect(() => { if (!publicMode) void refresh() }, [search, publicMode])
  useEffect(() => {
    if (!publicMode || !organizationSlug) return
    void talentProfileService.publicOrganization(organizationSlug).then((org) => setOrganizationName(org.name)).catch((e: unknown) => setError(toUserMessage(e)))
    if (!profileId || !applicationToken) return
    void Promise.all([talentProfileService.getPublic(profileId, applicationToken), talentProfileService.publicAttachments(profileId, applicationToken)])
      .then(([profile, files]) => {
        setValues(profile.data.values ?? {})
        setChips(profile.data.chips ?? {})
        setRecords(profile.data.records ?? { education: 1, employment: 1 })
        setDone(profile.completed_level)
        setLevel(Math.min(3, profile.completed_level + 1))
        setAttachments(files)
        if (profile.completed_level >= 3) {
          setPublicCompleted(true)
          setEditorOpen(false)
        }
      })
      .catch((e: unknown) => setError(toUserMessage(e)))
    // This restores a student's in-progress application once when the public link opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicMode, organizationSlug])
  const clearForm = () => { setProfileId(null); setEditorOpen(true); setLevel(1); setDone(0); setValues({}); setChips({}); setRecords({ education:1, employment:1 }); setRecruitment({ stage: 'New application', owner: '', next: '', due: '', score: '', interview: '', offer: '', joining: '', pool: false, notes: [] }); setAttachments([]); setError(''); setNotice('') }
  const viewCandidate = (profile: TalentProfile) => {
    setViewing(profile)
    setProfileId(profile.id)
    setAttachments([])
    setError('')
    void talentProfileService.attachments(profile.id).then(setAttachments).catch((e: unknown) => setError(toUserMessage(e)))
  }
  const payload = (status: 'DRAFT'|'SUBMITTED', completed = done) => ({ data: { values, chips, records, recruitment }, completed_level: completed, status })
  const save = async (status: 'DRAFT'|'SUBMITTED', completed = done) => {
    setBusy(true); setError('')
    try {
      let profile: TalentProfile
      if (publicMode) {
        const input = { data: { values, chips, records }, completed_level: completed }
        if (profileId && applicationToken) {
          profile = await talentProfileService.updatePublic(profileId, applicationToken, input)
        } else if (profileId) {
          throw new Error('This application session has expired. Reopen the application link to start again.')
        } else {
          const created = await talentProfileService.createPublic(organizationSlug, input)
          profile = created.profile
          setApplicationToken(created.application_token)
          sessionStorage.setItem(`trackora-public-application:${organizationSlug}:id`, profile.id)
          sessionStorage.setItem(`trackora-public-application:${organizationSlug}:token`, created.application_token)
        }
      } else {
        profile = profileId ? await talentProfileService.update(profileId,payload(status,completed)) : await talentProfileService.create(payload(status,completed))
      }
      setProfileId(profile.id)
      setDone(profile.completed_level)
      if (!publicMode) await refresh()
      setNotice(publicMode ? (status === 'SUBMITTED' ? 'Your application is complete. Thank you for applying.' : 'Application saved. Continue to add more to your profile.') : status === 'SUBMITTED' ? 'Candidate profile submitted.' : 'Draft saved.')
      return true
    } catch (e) { setError(toUserMessage(e)); return false } finally { setBusy(false) }
  }
  const groups = useMemo(() => chipGroups[level] ?? [], [level])
  const setValue = (id: string, value: string) => setValues((prev) => ({ ...prev, [id]: value }))
  const uploadResume = async (file: File) => {
    const extension = file.name.split('.').pop()?.toLowerCase()
    if (!['pdf','doc','docx'].includes(extension ?? '')) { setError('Choose a PDF, DOC, or DOCX résumé.'); return }
    if (file.size > 10 * 1024 * 1024) { setError('Résumé files must be 10 MB or smaller.'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      let id = profileId
      let token = applicationToken
      if (!id) {
        const input = { data: { values, chips, records }, completed_level: Math.max(1, done) }
        if (publicMode) {
          const created = await talentProfileService.createPublic(organizationSlug, input)
          id = created.profile.id
          token = created.application_token
          setApplicationToken(token)
          sessionStorage.setItem(`trackora-public-application:${organizationSlug}:id`, id)
          sessionStorage.setItem(`trackora-public-application:${organizationSlug}:token`, token)
        } else {
          const profile = await talentProfileService.create(payload('DRAFT', done))
          id = profile.id
        }
        setProfileId(id)
      }
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('Could not read the selected résumé.'))
        reader.onload = () => {
          const result = String(reader.result ?? '')
          resolve(result.slice(result.indexOf(',') + 1))
        }
        reader.readAsDataURL(file)
      })
      const saved = publicMode && token
        ? await talentProfileService.uploadPublicResume(id, token, file.name, contentBase64)
        : !publicMode
          ? await talentProfileService.uploadResume(id, file.name, contentBase64)
          : await Promise.reject(new Error('Save the application details before uploading a résumé.'))
      setAttachments([saved])
      setNotice('Résumé uploaded and encrypted for private storage.')
      if (!publicMode) await refresh()
      else if (token) setAttachments(await talentProfileService.publicAttachments(id, token))
    } catch (e) { setError(toUserMessage(e)) } finally { setBusy(false) }
  }
  const downloadResume = async (attachment: TalentProfileAttachment) => {
    if (!profileId || publicMode) return
    try {
      const blob = await talentProfileService.downloadAttachment(profileId, attachment.id)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = attachment.filename
      link.click()
      URL.revokeObjectURL(url)
    } catch (e) { setError(toUserMessage(e)) }
  }
  const removeResume = async (attachment: TalentProfileAttachment) => {
    if (!profileId || publicMode) return
    try {
      await talentProfileService.deleteAttachment(profileId, attachment.id)
      setAttachments((current) => current.filter((item) => item.id !== attachment.id))
      setNotice('Résumé removed.')
    } catch (e) { setError(toUserMessage(e)) }
  }
  const renderField = (field: Field) => <label key={field.id} className={`block text-sm font-medium text-ink ${field.type === 'textarea' ? 'md:col-span-2' : ''}`}>{field.label}{field.required && ' *'}
    {field.id === 'pool' ? <span className="mt-2 flex items-center gap-2"><input type="checkbox" checked={values[field.id] === 'true'} onChange={(e) => setValue(field.id,String(e.target.checked))} required className="h-4 w-4 accent-brand-600"/>Yes, keep me in mind for future opportunities.</span> : field.type === 'file' ? <div className="mt-2 space-y-2"><label className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink-muted hover:border-brand-500 hover:bg-brand-50"><Upload size={17}/><span>Choose résumé (PDF, DOC, DOCX; up to 10 MB)</span><input className="sr-only" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={busy} onChange={(e)=>{const file=e.target.files?.[0];if(file)void uploadResume(file);e.currentTarget.value=''}}/></label>{attachments.map((attachment)=><div key={attachment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-slate-50 px-3 py-2"><span className="truncate text-sm">{attachment.filename}<span className="ml-2 text-xs text-ink-muted">{(attachment.size_bytes/1024/1024).toFixed(2)} MB</span></span>{publicMode ? <span className="text-xs font-medium text-emerald-700">Attached securely</span> : <span className="flex gap-2"><Button type="button" onClick={()=>void downloadResume(attachment)}><Download size={15}/> Download</Button><Button type="button" onClick={()=>void removeResume(attachment)}><Trash2 size={15}/> Remove</Button></span>}</div>)}</div> : field.type === 'textarea' ? <textarea className={inputClass} rows={3} value={values[field.id] ?? ''} onChange={(e) => setValue(field.id,e.target.value)} required={field.required}/> : field.type === 'select' ? <select className={inputClass} value={values[field.id] ?? ''} onChange={(e) => setValue(field.id,e.target.value)} required={field.required}><option value="">Select</option>{field.options?.map(o => <option key={o}>{o}</option>)}</select> : <input className={inputClass} type={field.type ?? 'text'} min={field.type === 'number' ? 0 : undefined} value={values[field.id] ?? ''} onChange={(e) => setValue(field.id,e.target.value)} required={field.required}/>}</label>
  const saveAndNext = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const next = Math.max(done,level); if (await save('DRAFT',next)) { if(level < 3) setLevel(level+1); else setNotice('Profile complete and saved as a draft.') } }
  const finish = async () => {
    const complete = Math.max(done,level)
    if (await save('SUBMITTED',complete)) {
      if (publicMode) {
        sessionStorage.removeItem(`trackora-public-application:${organizationSlug}:id`)
        sessionStorage.removeItem(`trackora-public-application:${organizationSlug}:token`)
        setApplicationToken(null)
        setPublicCompleted(true)
        setEditorOpen(false)
      } else setNotice('Candidate profile submitted and saved.')
    }
  }
  const copyApplicationLink = async () => {
    const link = `${window.location.origin}/apply/${user?.organization.slug ?? ''}`
    try { await navigator.clipboard.writeText(link); setNotice('Public application link copied.') }
    catch { window.prompt('Copy this public application link:', link) }
  }

  return <div className="space-y-6">
    <PageHeader title={publicMode ? `Apply to ${organizationName}` : viewing ? 'Application details' : 'All applications'} description={publicMode ? 'Share your experience, skills, and résumé with our hiring team.' : viewing ? 'Submitted candidate information, provided as a read-only application record.' : 'Review candidate applications and open full profiles.'} actions={publicMode ? undefined : viewing ? <Button onClick={()=>{setViewing(null);setProfileId(null);setAttachments([])}}><ArrowLeft size={16}/> All applications</Button> : editorOpen ? <Button onClick={()=>{setEditorOpen(false);setNotice('')}}><ArrowLeft size={16}/> Candidate list</Button> : <div className="flex flex-wrap gap-2"><Button onClick={()=>void copyApplicationLink()}><Copy size={16}/> Copy public application link</Button><Button variant="primary" onClick={clearForm}><Plus size={16}/> Add candidate</Button></div>} />
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {!publicMode && !editorOpen && !viewing && <Card className="p-5 sm:p-6"><div className="mb-4 flex items-center gap-2"><Search size={17} className="text-ink-muted"/><input className={inputClass+' mt-0 max-w-sm'} placeholder="Search candidates by name or email" value={search} onChange={(e)=>setSearch(e.target.value)}/></div>
      {items.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b border-line text-xs uppercase text-ink-muted"><tr><th className="px-3 py-3">Candidate</th><th className="px-3 py-3">Role</th><th className="px-3 py-3">Progress</th><th className="px-3 py-3">Hiring stage</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Updated</th><th/></tr></thead><tbody>{items.map(p=><tr key={p.id} className="border-b border-line last:border-0"><td className="px-3 py-3 font-medium">{p.data.values?.name || 'New candidate'}<div className="text-xs font-normal text-ink-muted">{p.data.values?.email || 'No email yet'}</div></td><td className="px-3 py-3">{p.data.values?.role || '—'}</td><td className="px-3 py-3">{p.completed_level}/3</td><td className="px-3 py-3">{p.data.recruitment?.stage || 'New application'}</td><td className="px-3 py-3"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">{p.status}</span></td><td className="px-3 py-3">{new Date(p.updated_at).toLocaleDateString()}</td><td className="px-3 py-3 text-right"><Button onClick={()=>viewCandidate(p)}>View</Button></td></tr>)}</tbody></table></div> : <div className="py-12 text-center text-sm text-ink-muted"><UserRound className="mx-auto mb-2"/>No applications yet. Share your public application link to receive candidates.</div>}
    </Card>}
    {viewing && <div className="space-y-5">
      <Card className="p-5 sm:p-6"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold text-ink">{viewing.data.values?.name || 'Candidate application'}</h2><p className="mt-1 text-sm text-ink-muted">{viewing.data.values?.role || 'Open to opportunities'} · Level {viewing.completed_level} of 3 · {viewing.status}</p></div><span className="rounded-full bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-700">{viewing.data.recruitment?.stage || 'New application'}</span></div></Card>
      <Card className="p-5 sm:p-6"><h3 className="mb-4 font-semibold text-ink">Candidate details</h3><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(viewing.data.values ?? {}).filter(([,value])=>value !== '' && value !== null && value !== undefined && value !== 'false').map(([key,value])=><div key={key} className="min-w-0 rounded-lg bg-slate-50 p-3"><span className="block text-xs font-medium text-ink-muted">{key.startsWith('q') && /^q\d+$/.test(key) ? `Challenge response ${Number(key.slice(1))+1}` : displayLabel(key)}</span><span className="mt-1 block whitespace-pre-wrap break-words text-sm text-ink">{value}</span></div>)}</div></Card>
      {Object.entries(viewing.data.chips ?? {}).filter(([,selected])=>selected.length>0).map(([group,selected])=><Card key={group} className="p-5 sm:p-6"><h3 className="mb-3 font-semibold text-ink">{displayLabel(group.replace(/^skill_/,''))}</h3><div className="flex flex-wrap gap-2">{selected.map((item)=><span key={item} className="rounded-full bg-brand-50 px-3 py-1.5 text-sm text-brand-700">{item}</span>)}</div></Card>)}
      <Card className="p-5 sm:p-6"><h3 className="mb-3 font-semibold text-ink">Recruitment tracking</h3><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(viewing.data.recruitment ?? {}).filter(([key,value])=>key!=='notes' && value!=='' && value!==undefined && value!==false).map(([key,value])=><div key={key} className="rounded-lg bg-slate-50 p-3"><span className="block text-xs text-ink-muted">{displayLabel(key)}</span><span className="mt-1 block text-sm text-ink">{String(value)}</span></div>)}</div></Card>
      <Card className="p-5 sm:p-6"><h3 className="mb-3 font-semibold text-ink">Résumé attachment</h3>{attachments.length ? attachments.map((attachment)=><div key={attachment.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3"><div><b className="text-sm text-ink">{attachment.filename}</b><p className="mt-1 text-xs text-ink-muted">{(attachment.size_bytes/1024/1024).toFixed(2)} MB</p></div><Button onClick={()=>void downloadResume(attachment)}><Download size={15}/> Download résumé</Button></div>) : <p className="text-sm text-ink-muted">No résumé attachment provided.</p>}</Card>
    </div>}
    {editorOpen && <form onSubmit={saveAndNext} className="space-y-5">
      <div className="grid gap-2 md:grid-cols-3">{['Get Hired','Get Known','Get Discovered'].map((title,i)=><button key={title} type="button" disabled={i+1>done+1} onClick={()=>setLevel(i+1)} className={`rounded-xl border p-4 text-left ${level===i+1?'border-brand-600 bg-brand-50':'border-line bg-white'} disabled:opacity-40`}><span className="text-xs text-ink-muted">LEVEL 0{i+1} {done>=i+1?'✓':''}</span><b className="mt-1 block">{title}</b><small className="text-ink-muted">{['Quick Apply','Professional Profile','Beyond the Résumé'][i]}</small></button>)}</div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-brand-600 transition-all" style={{width:`${done/3*100}%`}}/></div>
      {level===1 && <Card className="p-5 sm:p-6"><h2 className="mb-1 flex items-center gap-2 text-lg font-semibold"><FileText size={19}/>01 / The essentials</h2><p className="mb-5 text-sm text-ink-muted">Get Hired · 3–5 minutes</p><div className="grid gap-4 md:grid-cols-2">{fieldSets[1].map(renderField)}<label className="md:col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={values.consent==='true'} onChange={(e)=>setValue('consent',String(e.target.checked))} required className="accent-brand-600"/>I agree to the use of this information for recruitment purposes. *</label></div></Card>}
      {level===2 && <><Card className="p-5 sm:p-6"><h2 className="mb-4 text-lg font-semibold">About you</h2><div className="grid gap-4 md:grid-cols-2">{fieldSets[2].slice(0,4).map(renderField)}</div></Card>
        {(['education','employment'] as const).map(kind=><Card key={kind} className="p-5 sm:p-6"><h2 className="mb-4 text-lg font-semibold">{kind==='education'?'Education':'Employment history'}</h2>{Array.from({length:records[kind]},(_,i)=>{const prefix=kind+i+'_'; const defs=kind==='education'?[f('degree','Degree / qualification'),f('special','Specialization'),f('college','Institution'),f('university','University'),f('start','Start year','number'),f('end','Completion year','number'),f('grade','Grade / CGPA'),f('status','Status','select',['Completed','Pursuing','Discontinued'])]:[f('company','Company'),f('role','Designation'),f('department','Department'),f('industry','Industry'),f('start','Start date','date'),f('end','End date','date'),f('team','Team size managed','number'),f('markets','Markets / clients handled'),f('responsibilities','Responsibilities','textarea'),f('achievements','Achievements','textarea'),f('reason','Reason for leaving')]; return <div key={prefix} className="mb-4 rounded-xl border border-line p-4"><b className="mb-3 block">{kind==='education'?'Qualification':'Employment'} {i+1}</b><div className="grid gap-4 md:grid-cols-2">{defs.map(x=>renderField({...x,id:prefix+x.id}))}{kind==='employment'&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={values[prefix+'current']==='true'} onChange={e=>setValue(prefix+'current',String(e.target.checked))}/>Currently working here</label>}</div></div>})}<Button onClick={()=>setRecords({...records,[kind]:records[kind]+1})}><Plus size={15}/> Add {kind}</Button></Card>)}
        {groups.map(group=><Card key={group.id} className="p-5 sm:p-6"><h2 className="mb-3 text-lg font-semibold">{group.title}</h2><div className="flex flex-wrap gap-2">{group.items.map(item=>{const selected=chips[group.id]??[];const active=selected.includes(item);return <button key={item} type="button" aria-pressed={active} onClick={()=>setChips({...chips,[group.id]:active?selected.filter(x=>x!==item):selected.length<(group.max??99)?[...selected,item]:selected})} className={`rounded-full border px-3 py-1.5 text-sm ${active?'border-brand-600 bg-brand-50 text-brand-700':'border-line text-ink-muted'}`}>{active&&<Check size={13} className="mr-1 inline"/>}{item}</button>})}</div></Card>)}
        <Card className="p-5 sm:p-6"><h2 className="mb-4 text-lg font-semibold">Professional skills, tools, and preferences</h2><div className="grid gap-4 md:grid-cols-2">{fieldSets[2].slice(4).map(renderField)}</div></Card>
      </>}
      {level===3 && <>{groups.map(group=><Card key={group.id} className="p-5 sm:p-6"><h2 className="mb-3 text-lg font-semibold">{group.title}</h2><div className="flex flex-wrap gap-2">{group.items.map(item=>{const selected=chips[group.id]??[];const active=selected.includes(item);return <button key={item} type="button" aria-pressed={active} onClick={()=>setChips({...chips,[group.id]:active?selected.filter(x=>x!==item):selected.length<(group.max??99)?[...selected,item]:selected})} className={`rounded-full border px-3 py-1.5 text-sm ${active?'border-brand-600 bg-brand-50 text-brand-700':'border-line text-ink-muted'}`}>{active&&<Check size={13} className="mr-1 inline"/>}{item}</button>})}</div></Card>)}<Card className="p-5 sm:p-6"><h2 className="mb-4 text-lg font-semibold">How you work and what you care about</h2><div className="grid gap-4 md:grid-cols-2">{fieldSets[3].slice(2,14).map(renderField)}</div></Card><Card className="p-5 sm:p-6"><h2 className="mb-4 text-lg font-semibold">Pick your challenge</h2><div className="space-y-3">{questions.map((q,i)=><label key={q} className="block rounded-xl border border-line p-4 text-sm font-medium">{q}<textarea className={inputClass} rows={2} value={values[`q${i}`]??''} onChange={e=>setValue(`q${i}`,e.target.value)}/></label>)}</div></Card><Card className="p-5 sm:p-6"><h2 className="mb-4 text-lg font-semibold">The stage is yours</h2><p className="mb-3 text-sm text-ink-muted">Do not share confidential or proprietary information.</p><div className="grid gap-4 md:grid-cols-2">{fieldSets[3].slice(14).map(renderField)}</div></Card></>}
      <div className="flex flex-wrap items-center justify-between gap-3">{level>1&&<Button onClick={()=>setLevel(level-1)}><ChevronLeft size={16}/> Previous level</Button>}<div className="ml-auto flex flex-wrap gap-2">{!publicMode&&level===1&&<Button disabled={busy} onClick={()=>void finish()}>Submit basic application</Button>}{level<3?<Button variant="primary" type="submit" disabled={busy}>{publicMode&&level===1?'Apply & continue':'Save & continue'} <ChevronRight size={16}/></Button>:<Button variant="primary" disabled={busy} onClick={()=>void finish()}>{publicMode?'Submit application':'Complete profile'} <Check size={16}/></Button>}</div></div>
    </form>}
    {publicMode && publicCompleted && <Card className="p-8 text-center"><div className="mx-auto flex max-w-xl flex-col items-center"><span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700"><Check size={24}/></span><h2 className="text-xl font-semibold text-ink">Application received</h2><p className="mt-2 text-sm text-ink-muted">Thank you for applying to {organizationName}. Your profile and résumé have been shared with the hiring team.</p></div></Card>}
    {!publicMode && !editorOpen && !viewing && <Card className="p-5 sm:p-6"><div className="flex items-start gap-3 text-sm text-ink-muted"><BriefcaseBusiness size={18} className="mt-0.5 shrink-0"/>Candidate information is saved to this organization’s Trackora database and visible to administrators. Share the public application link with students so they can apply without signing in.</div></Card>}
  </div>
}
