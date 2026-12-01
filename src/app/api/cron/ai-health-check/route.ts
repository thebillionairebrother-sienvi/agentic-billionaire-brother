import { NextResponse } from 'next/server';
import { isInternalRequest } from '@/lib/security/internal-auth';
import { createServiceClient } from '@/lib/supabase/server';
import { KILL_SWITCH_IDS } from '@/lib/ai-config';
import { runDerekChatHealthCheck } from '@/lib/ai/health-check';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * GET /api/cron/ai-health-check — automated AI health-check timer for Derek chat.
 *
 * Authenticated via `Authorization: Bearer $CRON_SECRET`.
 * Runs a minimal live Gemini probe using Derek chat's configured API key & model,
 * returning HTTP 200 when healthy or HTTP 503 when the key/model fails.
 */
export async function GET(request: Request) {
    if (!isInternalRequest(request)) {
        return NextResponse.json(
            { ok: false, error: 'Unauthorized' },
            { status: 401, headers: { 'Cache-Control': 'no-store' } }
        );
    }

    const result = await runDerekChatHealthCheck({
        checkKillSwitchEnabled: async () => {
            try {
                const admin = await createServiceClient();
                const { data } = await admin
                    .from('kill_switches')
                    .select('enabled')
                    .eq('id', KILL_SWITCH_IDS.AI_LAYER)
                    .single();
                return Boolean(data?.enabled);
            } catch {
                return undefined;
            }
        },
    });

    if (!result.ok) {
        console.error('[cron/ai-health-check] Derek chat Gemini health check failed:', {
            code: result.code,
            model: result.model,
            latencyMs: result.latencyMs,
            error: result.error,
        });
    }

    return NextResponse.json(result, {
        status: result.ok ? 200 : 503,
        headers: { 'Cache-Control': 'no-store' },
    });
}
