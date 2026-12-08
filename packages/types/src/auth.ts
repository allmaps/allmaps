/** Sign-in method advertised by the Allmaps REST API. */
export type LoginMethod =
  { type: 'oauth'; provider: string; url: string } | { type: 'email-otp' }
