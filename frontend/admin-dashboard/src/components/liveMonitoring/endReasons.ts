/** Plain-language text for the server's end reasons (shared by the live view and the history). */
export const END_REASONS: Record<string, string> = {
  EMPLOYEE_REJECTED: 'The employee declined the request.',
  EMPLOYEE_STOPPED: 'The employee stopped sharing.',
  ADMIN_STOPPED: 'You stopped viewing.',
  ADMIN_CANCELLED: 'You cancelled the request.',
  NO_RESPONSE: 'The employee did not answer in time.',
  NOT_STARTED: "The employee's app did not start sharing in time.",
  CLOCK_OUT: 'The employee clocked out.',
  BREAK_STARTED: 'The employee started a break.',
  LOGOUT: 'The employee signed out.',
  HEARTBEAT_LOST: "The connection to the employee's app was lost.",
  MAX_DURATION: 'The maximum viewing time was reached.',
  ACCOUNT_DISABLED: "The employee's account was disabled.",
  AUTHORIZATION_REVOKED: 'Direct viewing was switched off for this organization.',
  POLICY_NOT_ACCEPTED: 'The employee has not accepted the current monitoring policy.',
  VIEWER_ACCESS_REVOKED: 'Your access to this employee has changed.',
}
