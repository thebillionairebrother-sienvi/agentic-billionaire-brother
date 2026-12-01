'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Crown, Send, Sparkles, ArrowRight, CheckCircle, DollarSign, RotateCcw, Pencil } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { GifBubble } from '@/components/GifBubble';
import type { InterviewMessage, InterviewResponse, QuestionnairePayload } from '@/lib/types';
import styles from './onboard.module.css';

const INTERVIEW_STORAGE_KEY = 'derek_interview_history';
const INTERVIEW_COMPLETE_KEY = 'derek_interview_complete';
const INTERVIEW_EXTRACTED_KEY = 'derek_interview_extracted';

function readStoredMessages(): InterviewMessage[] | null {
    try {
        const raw = localStorage.getItem(INTERVIEW_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
            localStorage.removeItem(INTERVIEW_STORAGE_KEY);
            return null;
        }
        const valid = parsed.filter(
            (m): m is InterviewMessage =>
                Boolean(m) &&
                (m.role === 'user' || m.role === 'assistant') &&
                typeof m.content === 'string' &&
                m.content.trim().length > 0
        );
        if (valid.length === 0) {
            localStorage.removeItem(INTERVIEW_STORAGE_KEY);
            return null;
        }
        return valid;
    } catch {
        try {
            localStorage.removeItem(INTERVIEW_STORAGE_KEY);
        } catch { /* ignore */ }
        return null;
    }
}

function saveStoredMessages(messages: InterviewMessage[]) {
    try {
        if (messages.length > 0) {
            localStorage.setItem(INTERVIEW_STORAGE_KEY, JSON.stringify(messages));
        } else {
            localStorage.removeItem(INTERVIEW_STORAGE_KEY);
        }
    } catch { /* ignore storage quota/privacy errors */ }
}

function extractApiError(res: Response, data: Record<string, unknown> | null): string {
    const apiMsg =
        (typeof data?.user_message === 'string' && data.user_message.trim()) ||
        (typeof data?.error === 'string' && data.error.trim()) ||
        '';
    if (apiMsg) return apiMsg;
    if (res.status === 401) return 'Your session expired. Please sign in again to continue.';
    if (res.status === 429) return 'Too many requests right now. Wait a moment and tap Retry.';
    if (res.status >= 500) return 'Derek is temporarily unavailable. Please tap Retry in a moment.';
    return `Interview request failed (${res.status}). Please tap Retry.`;
}

function formatCatchError(err: unknown, fallback: string): string {
    if (err instanceof Error) {
        const lower = err.message.toLowerCase();
        if (
            lower.includes('load failed') ||
            lower.includes('failed to fetch') ||
            lower.includes('networkerror') ||
            lower.includes('network request failed')
        ) {
            return 'Connection issue — check your internet and tap Retry.';
        }
        if (err.message.trim()) return err.message;
    }
    return fallback;
}

export default function OnboardPage() {
    const [messages, setMessages] = useState<InterviewMessage[]>([]);
    const [input, setInput] = useState('');

    const [loading, setLoading] = useState(false);
    const [initializing, setInitializing] = useState(true);
    const [complete, setComplete] = useState(false);
    const [extractedData, setExtractedData] = useState<QuestionnairePayload | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [baselineRevenue, setBaselineRevenue] = useState('');
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const mountedRef = useRef(true);
    const greetingReqIdRef = useRef(0);
    const router = useRouter();

    const hasPendingUserMessage =
        !initializing &&
        !complete &&
        !loading &&
        messages.length > 0 &&
        messages[messages.length - 1].role === 'user';

    // Persist messages to localStorage whenever they change
    useEffect(() => {
        if (messages.length > 0) {
            saveStoredMessages(messages);
        }
    }, [messages]);

    // Auto-scroll to bottom
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, loading]);

    const fetchGreeting = useCallback(async () => {
        const reqId = ++greetingReqIdRef.current;
        setInitializing(true);
        setError(null);

        try {
            const res = await fetch('/api/interview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: '' }),
            });

            const data = await res.json().catch(() => null);

            if (!mountedRef.current || reqId !== greetingReqIdRef.current) return;

            if (!res.ok) {
                throw new Error(extractApiError(res, data));
            }

            if (!data || typeof data.reply !== 'string' || !data.reply.trim()) {
                throw new Error('Derek could not load Question 1. Please tap Retry.');
            }

            setMessages([{
                role: 'assistant',
                content: data.reply,
                reaction: data.reaction,
            }]);
        } catch (err) {
            if (!mountedRef.current || reqId !== greetingReqIdRef.current) return;
            setError(formatCatchError(err, 'Failed to start the interview. Please tap Retry.'));
        } finally {
            if (mountedRef.current && reqId === greetingReqIdRef.current) {
                setInitializing(false);
            }
        }
    }, []);

    // Initialize — restore from localStorage or get AI's greeting
    useEffect(() => {
        mountedRef.current = true;

        try {
            const savedComplete = localStorage.getItem(INTERVIEW_COMPLETE_KEY);
            const savedExtracted = localStorage.getItem(INTERVIEW_EXTRACTED_KEY);
            const savedMessages = readStoredMessages();

            if (savedComplete === 'true' && savedExtracted && savedMessages) {
                setMessages(savedMessages);
                setExtractedData(JSON.parse(savedExtracted));
                setComplete(true);
                setInitializing(false);
                return () => {
                    mountedRef.current = false;
                };
            }

            if (savedMessages) {
                setMessages(savedMessages);
                setInitializing(false);
                return () => {
                    mountedRef.current = false;
                };
            }
        } catch {
            // Fall through to fresh greeting if storage is unreadable
        }

        fetchGreeting();

        return () => {
            mountedRef.current = false;
        };
    }, [fetchGreeting]);

    const requestInterviewReply = useCallback(
        async (userMessage: string, priorMessages: InterviewMessage[]) => {
            setLoading(true);
            setError(null);

            try {
                const userMessageCount = priorMessages.filter((m) => m.role === 'user').length + 1;
                const chatHistory = priorMessages.map((m) => ({
                    role: m.role,
                    content: m.content,
                }));

                const res = await fetch('/api/interview', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        message: userMessage,
                        chatHistory,
                        messageCount: userMessageCount,
                    }),
                });

                const data = (await res.json().catch(() => null)) as (InterviewResponse & Record<string, unknown>) | null;

                if (!res.ok) {
                    throw new Error(extractApiError(res, data));
                }

                if (!data || typeof data.reply !== 'string' || !data.reply.trim()) {
                    throw new Error('Derek sent an empty response. Please tap Retry.');
                }

                setMessages((prev) => [
                    ...prev,
                    {
                        role: 'assistant',
                        content: data.reply,
                        reaction: data.reaction,
                    },
                ]);

                if (data.complete) {
                    const extracted = data.extractedData || {
                        business_name: 'My Business',
                        business_state: 'idea',
                        industry: 'General',
                        current_revenue_range: 'Pre-revenue',
                        target_audience: '',
                        strengths: [],
                        weaknesses: [],
                        risk_tolerance: 'moderate',
                        hours_per_week: 10,
                        monthly_budget_range: '$0',
                        no_go_constraints: [],
                        existing_assets: [],
                        additional_context: '',
                        team_size: 'solo',
                        va_count: 0,
                        calendar_blocks_available: 4,
                        timezone: 'UTC',
                    };
                    setComplete(true);
                    setExtractedData(extracted);
                    try {
                        localStorage.setItem(INTERVIEW_COMPLETE_KEY, 'true');
                        localStorage.setItem(INTERVIEW_EXTRACTED_KEY, JSON.stringify(extracted));
                    } catch { /* ignore */ }
                }
            } catch (err) {
                setError(formatCatchError(err, 'Could not deliver your answer. Tap Retry to try again.'));
            } finally {
                setLoading(false);
                inputRef.current?.focus();
            }
        },
        []
    );

    const sendMessage = async () => {
        if (!input.trim() || loading || complete || initializing || messages.length === 0 || hasPendingUserMessage) {
            return;
        }

        const userMessage = input.trim();
        const priorMessages = messages;
        setInput('');
        setMessages((prev) => [...prev, { role: 'user', content: userMessage }]);
        await requestInterviewReply(userMessage, priorMessages);
    };

    const retryLastMessage = async () => {
        if (loading || complete || !hasPendingUserMessage) return;
        const lastMessage = messages[messages.length - 1];
        const priorMessages = messages.slice(0, -1);
        await requestInterviewReply(lastMessage.content, priorMessages);
    };

    const editLastMessage = () => {
        if (loading || complete || !hasPendingUserMessage) return;
        const lastMessage = messages[messages.length - 1];
        const priorMessages = messages.slice(0, -1);
        setMessages(priorMessages);
        saveStoredMessages(priorMessages);
        setError(null);
        setInput(lastMessage.content);
        setTimeout(() => inputRef.current?.focus(), 0);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    };

    const handleSubmit = useCallback(async () => {
        if (!extractedData) return;
        setSubmitting(true);
        setError(null);

        try {
            const res = await fetch('/api/questionnaire', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(extractedData),
            });

            if (!res.ok) {
                const body = await res.json();
                throw new Error(body.error || 'Failed to save');
            }

            const data = await res.json();
            const { profileId, jobId, decisionId } = data;

            // Trigger the strategy generation from the client browser actively (so connection is held open)
            fetch('/api/strategies/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    business_profile_id: profileId,
                    job_id: jobId,
                    decision_id: decisionId,
                }),
            }).catch((err) => {
                console.error('Client-side strategy generation trigger failed:', err);
            });

            // Clear persisted interview state after successful submission
            localStorage.removeItem(INTERVIEW_STORAGE_KEY);
            localStorage.removeItem(INTERVIEW_COMPLETE_KEY);
            localStorage.removeItem(INTERVIEW_EXTRACTED_KEY);

            router.push('/strategies');
            router.refresh();

            // Save baseline revenue if provided (non-blocking)
            if (baselineRevenue.trim()) {
                fetch('/api/revenue-tracking', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        baseline_monthly_revenue: parseInt(baselineRevenue, 10),
                        current_monthly_revenue: parseInt(baselineRevenue, 10),
                    }),
                }).catch(() => { /* non-blocking */ });
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'An error occurred');
            setSubmitting(false);
        }
    }, [extractedData, baselineRevenue, router]);

    return (
        <div className={styles.page}>
            {/* Header */}
            <div className={styles.header}>
                <div className={styles.headerIcon}>
                    <Crown size={24} />
                </div>
                <div>
                    <h1 className={styles.headerTitle}>Meet Your Billionaire Brother</h1>
                    <p className={styles.headerSubtitle}>
                        {complete
                            ? 'Interview complete — review your profile below'
                            : 'Answer a few questions so I can build your strategy'}
                    </p>
                </div>
            </div>

            {/* Chat Container */}
            <div className={styles.chatContainer}>
                <div className={styles.messageList}>
                    {initializing && (
                        <div className={styles.messageRow}>
                            <div className={`${styles.avatar} ${styles.avatarAi}`}>
                                <Sparkles size={16} />
                            </div>
                            <div className={`${styles.bubble} ${styles.bubbleAi}`}>
                                <div className={styles.loadingRow}>
                                    <div className={styles.typingIndicator}>
                                        <span /><span /><span />
                                    </div>
                                    <span className={styles.loadingText}>Derek is preparing Question 1...</span>
                                </div>
                            </div>
                        </div>
                    )}

                    {!initializing && messages.length === 0 && (
                        <div className={styles.initRetryCard} role="alert">
                            <p className={styles.initRetryTitle}>Couldn&apos;t load Derek&apos;s first question</p>
                            <p className={styles.initRetryText}>
                                {error || 'Something interrupted starting your interview. Tap retry to load Question 1.'}
                            </p>
                            <button
                                type="button"
                                className={styles.retryPrimaryBtn}
                                onClick={fetchGreeting}
                            >
                                <RotateCcw size={15} />
                                Retry
                            </button>
                        </div>
                    )}

                    {messages.map((msg, i) => (
                        <div
                            key={i}
                            className={`${styles.messageRow} ${msg.role === 'user' ? styles.messageRowUser : ''}`}
                        >
                            {msg.role === 'assistant' && (
                                <div className={`${styles.avatar} ${styles.avatarAi}`}>
                                    <Sparkles size={16} />
                                </div>
                            )}
                            <div className={styles.messageContent}>
                                {/* GIF Reaction — above the AI bubble */}
                                {msg.role === 'assistant' && msg.reaction && (
                                    <div className={styles.gifWrapper}>
                                        <GifBubble reaction={msg.reaction} />
                                    </div>
                                )}
                                <div
                                    className={`${styles.bubble} ${msg.role === 'user' ? styles.bubbleUser : styles.bubbleAi}`}
                                >
                                    {msg.role === 'assistant' ? (
                                        <ReactMarkdown>{msg.content}</ReactMarkdown>
                                    ) : (
                                        msg.content
                                    )}
                                </div>
                            </div>
                            {msg.role === 'user' && (
                                <div className={`${styles.avatar} ${styles.avatarUser}`}>
                                    You
                                </div>
                            )}
                        </div>
                    ))}

                    {loading && (
                        <div className={styles.messageRow}>
                            <div className={`${styles.avatar} ${styles.avatarAi}`}>
                                <Sparkles size={16} />
                            </div>
                            <div className={`${styles.bubble} ${styles.bubbleAi}`}>
                                <div className={styles.typingIndicator}>
                                    <span /><span /><span />
                                </div>
                            </div>
                        </div>
                    )}

                    <div ref={messagesEndRef} />
                </div>

                {/* Extracted Takeaways */}
                {complete && extractedData && (
                    <div className={styles.takeawaysCard}>
                        <div className={styles.takeawaysHeader}>
                            <CheckCircle size={20} />
                            <h3>Key Takeaways</h3>
                        </div>
                        <div className={styles.takeawaysGrid}>
                            <div className={styles.takeawayItem}>
                                <span className={styles.takeawayLabel}>Business</span>
                                <span>{extractedData.business_name} • {extractedData.industry}</span>
                            </div>
                            <div className={styles.takeawayItem}>
                                <span className={styles.takeawayLabel}>Stage</span>
                                <span>{extractedData.business_state}</span>
                            </div>
                            <div className={styles.takeawayItem}>
                                <span className={styles.takeawayLabel}>Revenue</span>
                                <span>{extractedData.current_revenue_range || 'N/A'}</span>
                            </div>
                            <div className={styles.takeawayItem}>
                                <span className={styles.takeawayLabel}>Strengths</span>
                                <span>{(extractedData.strengths || []).join(', ') || 'N/A'}</span>
                            </div>
                            <div className={styles.takeawayItem}>
                                <span className={styles.takeawayLabel}>Risk</span>
                                <span>{extractedData.risk_tolerance}</span>
                            </div>
                            <div className={styles.takeawayItem}>
                                <span className={styles.takeawayLabel}>Hours/week</span>
                                <span>{extractedData.hours_per_week}h</span>
                            </div>
                            <div className={styles.takeawayItem}>
                                <span className={styles.takeawayLabel}>Budget</span>
                                <span>{extractedData.monthly_budget_range}</span>
                            </div>
                            <div className={styles.takeawayItem}>
                                <span className={styles.takeawayLabel}>Team</span>
                                <span>{extractedData.team_size}</span>
                            </div>
                        </div>

                        {/* Optional baseline revenue input */}
                        <div style={{
                            padding: 'var(--space-4)',
                            background: 'rgba(234, 179, 8, 0.04)',
                            border: '1px solid rgba(234, 179, 8, 0.12)',
                            borderRadius: 'var(--radius-md)',
                            marginTop: 'var(--space-2)',
                        }}>
                            <label
                                htmlFor="baseline-revenue"
                                style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: 'var(--text-sm)', fontWeight: 600, marginBottom: 'var(--space-2)', color: 'var(--gold-400)' }}
                            >
                                <DollarSign size={14} />
                                Current Monthly Revenue (optional)
                            </label>
                            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 'var(--space-3)', lineHeight: 1.5 }}>
                                This helps us track your growth journey. You can update it anytime in Settings.
                            </p>
                            <div style={{ position: 'relative' }}>
                                <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-tertiary)', fontWeight: 600, fontSize: 'var(--text-sm)', pointerEvents: 'none' }}>$</span>
                                <input
                                    id="baseline-revenue"
                                    type="number"
                                    className="input"
                                    style={{ paddingLeft: '26px' }}
                                    placeholder="e.g. 2000"
                                    value={baselineRevenue}
                                    onChange={(e) => setBaselineRevenue(e.target.value)}
                                    min="0"
                                    step="100"
                                />
                            </div>
                        </div>

                        <button
                            className="btn btn-primary btn-lg"
                            style={{ width: '100%', marginTop: 'var(--space-4)' }}
                            disabled={submitting}
                            onClick={handleSubmit}
                        >
                            {submitting ? 'Generating Strategies...' : 'Generate My Strategies'}
                            {!submitting && <ArrowRight size={18} />}
                        </button>
                    </div>
                )}

                {/* Pending / Failed Answer Recovery */}
                {hasPendingUserMessage && (
                    <div className={styles.recoveryBar} role="alert">
                        <div className={styles.recoveryText}>
                            {error || "Your last answer wasn't sent to Derek yet. Retry to continue without losing it."}
                        </div>
                        <div className={styles.recoveryActions}>
                            <button
                                type="button"
                                className={styles.retryPrimaryBtn}
                                onClick={retryLastMessage}
                                disabled={loading}
                            >
                                <RotateCcw size={14} />
                                Retry sending
                            </button>
                            <button
                                type="button"
                                className={styles.retrySecondaryBtn}
                                onClick={editLastMessage}
                                disabled={loading}
                            >
                                <Pencil size={14} />
                                Edit answer
                            </button>
                        </div>
                    </div>
                )}

                {/* Other Errors (e.g. submit error) */}
                {error && !hasPendingUserMessage && messages.length > 0 && (
                    <div className={styles.error} role="alert">{error}</div>
                )}

                {/* Input Bar */}
                {!complete && !initializing && messages.length > 0 && (
                    <div className={styles.inputBar}>
                        <textarea
                            ref={inputRef}
                            className={styles.chatInput}
                            placeholder={
                                hasPendingUserMessage
                                    ? 'Retry or edit your last answer above to continue...'
                                    : 'Type your answer...'
                            }
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={handleKeyDown}
                            rows={1}
                            disabled={loading || hasPendingUserMessage}
                        />
                        <button
                            className={styles.sendButton}
                            onClick={sendMessage}
                            disabled={!input.trim() || loading || hasPendingUserMessage}
                        >
                            <Send size={18} />
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
