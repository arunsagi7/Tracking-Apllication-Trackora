import type { TalentProfile } from '@/services/talentProfileService'

export const HIRING_STAGES = [
  'New application', 'Screening', 'Shortlisted', 'Assessment', 'Interview', 'Approval',
  'Offer released', 'Offer accepted', 'Pre-joining', 'Joined', 'On hold', 'Rejected', 'Withdrawn',
]

export function profileStage(profile: TalentProfile): string {
  return profile.data.recruitment?.stage ?? 'New application'
}

export function candidateName(profile: TalentProfile): string {
  return profile.data.values?.name || 'New candidate'
}

export function candidateRole(profile: TalentProfile): string {
  return profile.data.values?.role || profile.data.values?.lastrole || 'Open to opportunities'
}
