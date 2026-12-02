/**
 * Billing configuration and pure helpers (no I/O).
 *
 * Commercial terms (confirmed 2026-11-13):
 *  - Brother plan: $39 USD for the first month, then $49 USD/month.
 *  - Team plan: being re-costed, so checkout is disabled unless
 *    NEXT_PUBLIC_TEAM_CHECKOUT_ENABLED=true.
 *
 * All time math uses fixed PST (UTC-8), never local/DST time.
 */

/** Fixed Pacific Standard Time offset in milliseconds (UTC-8). */
export const PST_OFFSET_MS = -8 * 60 * 60 * 1000;

// ─── Brother plan pricing ─────────────────────────────────────────────

/** Stripe lookup key of the standard Brother monthly price ($49 USD). */
export const BROTHER_PRICE_LOOKUP_KEY = 'bb_brother_monthly_4900';

/** Stripe coupon id that takes $10 off the first invoice ($49 → $39). */
export const BROTHER_INTRO_COUPON_ID = 'bb-brother-first-month-39';

/** Display fallbacks used only when Stripe is not reachable/configured. */
export const BROTHER_STANDARD_CENTS = 4900;
export const BROTHER_INTRO_CENTS = 3900;
export const BILLING_CURRENCY = 'usd';

/** Team checkout stays off until the re-costed Team plan is approved. */
export function isTeamCheckoutEnabled(): boolean {
    return process.env.NEXT_PUBLIC_TEAM_CHECKOUT_ENABLED === 'true';
}

/** Format an instant on the fixed-PST clock, e.g. "Dec 30, 2026, 11:00 p.m. PST". */
export function formatPst(date: Date, opts: { withTime?: boolean } = { withTime: true }): string {
    const wall = new Date(date.getTime() + PST_OFFSET_MS);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const base = `${months[wall.getUTCMonth()]} ${wall.getUTCDate()}, ${wall.getUTCFullYear()}`;
    if (opts.withTime === false) return base;
    const h24 = wall.getUTCHours();
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const mm = String(wall.getUTCMinutes()).padStart(2, '0');
    return `${base}, ${h12}:${mm} ${h24 < 12 ? 'a.m.' : 'p.m.'} PST`;
}

export function formatMoney(cents: number, currency: string = BILLING_CURRENCY): string {
    const amount = (cents / 100).toFixed(2);
    return `$${amount} ${currency.toUpperCase()}`;
}

// ─── Reminders & failed payments ──────────────────────────────────────

export const REMINDER_DAYS_BEFORE_CHARGE = 7;
export const PAST_DUE_GRACE_DAYS = 7;

/** True when a reminder is due: within 7 days of the charge and the charge is still in the future. */
export function isReminderDue(firstChargeAt: Date, now: Date): boolean {
    const msUntil = firstChargeAt.getTime() - now.getTime();
    return msUntil > 0 && msUntil <= REMINDER_DAYS_BEFORE_CHARGE * 24 * 60 * 60 * 1000;
}

export function isPastDueGraceOver(pastDueSince: Date, now: Date): boolean {
    return now.getTime() - pastDueSince.getTime() >= PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000;
}

// ─── Beta program ─────────────────────────────────────────────────────

/** Beta comps and beta codes end at this instant (override with BETA_PROGRAM_ENDS_AT). */
export function betaProgramEndsAt(): Date {
    return new Date(process.env.BETA_PROGRAM_ENDS_AT || '2026-11-20T08:00:00.000Z');
}

export function isBetaProgramOver(now: Date = new Date()): boolean {
    return now.getTime() >= betaProgramEndsAt().getTime();
}
