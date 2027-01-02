import { lazy, Suspense } from 'react'
import { useParams } from 'react-router-dom'

const TalentProfilesPage = lazy(() => import('@/pages/TalentProfiles/TalentProfilesPage'))

export default function PublicTalentApplicationPage() {
  const { organizationSlug = '' } = useParams()

  return <div className="min-h-screen bg-canvas">
    <header className="border-b border-line bg-white">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
        <a href={`/apply/${encodeURIComponent(organizationSlug)}`} className="text-xl font-extrabold tracking-tight text-ink">Billion<span className="text-brand-600">Talent.</span></a>
        <span className="text-xs font-semibold uppercase tracking-widest text-ink-muted">Careers</span>
      </div>
    </header>
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-6">
      <Suspense fallback={<p className="text-sm text-ink-muted">Loading application…</p>}>
        <TalentProfilesPage publicMode organizationSlug={organizationSlug}/>
      </Suspense>
    </main>
    <footer className="px-5 pb-8 text-center text-xs text-ink-muted">Your application is shared securely with the hiring team.</footer>
  </div>
}
