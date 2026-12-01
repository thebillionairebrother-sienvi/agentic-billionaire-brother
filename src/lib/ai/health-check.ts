import ai, { GEMINI_MODEL } from '@/lib/gemini';
import { billedOutputTokens } from '@/lib/ai-config';

export type AiHealthErrorCode =
    | 'MISSING_API_KEY'
    | 'INVALID_API_KEY'
    | 'QUOTA_EXCEEDED'
    | 'MODEL_UNAVAILABLE'
    | 'TIMEOUT'
    | 'EMPTY_RESPONSE'
    | 'PROVIDER_ERROR';

export interface AiHealthCheckResult {
    ok: boolean;
    service: string;
    provider: string;
    model: string;
    latencyMs: number;
    checkedAt: string;
    killSwitchActive?: boolean;
    tokens?: {
        input: number;
        output: number;
    };
    code?: AiHealthErrorCode;
    error?: string;
}

export interface AiHealthProbeDeps {
    apiKey?: string;
    model?: string;
    timeoutMs?: number;
    generateContent?: (args: {
        model: string;
        contents: string;
        config: { maxOutputTokens: number; temperature: number };
    }) => Promise<{
        text?: string | null;
        usageMetadata?: {
            promptTokenCount?: number | null;
            candidatesTokenCount?: number | null;
            thoughtsTokenCount?: number | null;
        } | null;
    }>;
    checkKillSwitchEnabled?: () => Promise<boolean | undefined>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const HEALTH_PROMPT = 'Reply with only the single word: OK';

/**
 * Strip any accidental API keys or query tokens before returning error text.
 */
export function sanitizeHealthError(message: string): string {
    return message
        .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
        .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
        .replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1[REDACTED]')
        .slice(0, 300);
}

/**
 * Classify a Gemini SDK/HTTP error into a stable machine-readable code.
 */
export function classifyGeminiError(err: unknown): { code: AiHealthErrorCode; message: string } {
    const raw =
        err instanceof Error
            ? err.message
            : typeof err === 'string'
              ? err
              : 'Unknown Gemini provider error';
    const status =
        typeof err === 'object' && err !== null && 'status' in err
            ? Number((err as { status?: unknown }).status)
            : NaN;
    const lower = raw.toLowerCase();

    if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('aborted')) {
        return { code: 'TIMEOUT', message: sanitizeHealthError(raw) };
    }
    if (
        status === 401 ||
        status === 403 ||
        lower.includes('api_key_invalid') ||
        lower.includes('api key not valid') ||
        lower.includes('invalid api key') ||
        lower.includes('permission_denied') ||
        lower.includes('unauthenticated')
    ) {
        return { code: 'INVALID_API_KEY', message: sanitizeHealthError(raw) };
    }
    if (
        status === 402 ||
        status === 429 ||
        lower.includes('resource_exhausted') ||
        lower.includes('prepayment') ||
        lower.includes('quota') ||
        lower.includes('rate limit')
    ) {
        return { code: 'QUOTA_EXCEEDED', message: sanitizeHealthError(raw) };
    }
    if (status === 404 || lower.includes('not found') || lower.includes('model_not_found')) {
        return { code: 'MODEL_UNAVAILABLE', message: sanitizeHealthError(raw) };
    }
    return { code: 'PROVIDER_ERROR', message: sanitizeHealthError(raw) };
}

/**
 * Runs a minimal live probe against Derek chat's configured Gemini API key & model.
 */
export async function runDerekChatHealthCheck(
    deps: AiHealthProbeDeps = {}
): Promise<AiHealthCheckResult> {
    const startedAt = Date.now();
    const checkedAt = new Date(startedAt).toISOString();
    const model = deps.model ?? GEMINI_MODEL;
    const apiKey = deps.apiKey ?? process.env.GEMINI_API_KEY ?? '';
    const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    let killSwitchActive: boolean | undefined;
    if (deps.checkKillSwitchEnabled) {
        try {
            killSwitchActive = await deps.checkKillSwitchEnabled();
        } catch {
            killSwitchActive = undefined;
        }
    }

    if (!apiKey || apiKey === 'missing-key') {
        return {
            ok: false,
            service: 'derek-chat',
            provider: 'gemini',
            model,
            latencyMs: Date.now() - startedAt,
            checkedAt,
            ...(killSwitchActive !== undefined ? { killSwitchActive } : {}),
            code: 'MISSING_API_KEY',
            error: 'GEMINI_API_KEY is not configured in the runtime environment.',
        };
    }

    const generateContent =
        deps.generateContent ??
        ((args) =>
            ai.models.generateContent({
                model: args.model,
                contents: args.contents,
                config: args.config,
            }));

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const response = await Promise.race([
            generateContent({
                model,
                contents: HEALTH_PROMPT,
                config: {
                    maxOutputTokens: 16,
                    temperature: 0,
                },
            }),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => {
                    reject(new Error(`Gemini health probe timed out after ${timeoutMs}ms`));
                }, timeoutMs);
            }),
        ]);

        const text = (response?.text ?? '').trim();
        if (!text) {
            return {
                ok: false,
                service: 'derek-chat',
                provider: 'gemini',
                model,
                latencyMs: Date.now() - startedAt,
                checkedAt,
                ...(killSwitchActive !== undefined ? { killSwitchActive } : {}),
                code: 'EMPTY_RESPONSE',
                error: 'Gemini returned an empty response to the health probe.',
            };
        }

        const usage = response?.usageMetadata;
        return {
            ok: true,
            service: 'derek-chat',
            provider: 'gemini',
            model,
            latencyMs: Date.now() - startedAt,
            checkedAt,
            ...(killSwitchActive !== undefined ? { killSwitchActive } : {}),
            tokens: {
                input: usage?.promptTokenCount ?? 0,
                output: billedOutputTokens(usage),
            },
        };
    } catch (err: unknown) {
        const classified = classifyGeminiError(err);
        return {
            ok: false,
            service: 'derek-chat',
            provider: 'gemini',
            model,
            latencyMs: Date.now() - startedAt,
            checkedAt,
            ...(killSwitchActive !== undefined ? { killSwitchActive } : {}),
            code: classified.code,
            error: classified.message,
        };
    } finally {
        if (timer !== undefined) {
            clearTimeout(timer);
        }
    }
}
