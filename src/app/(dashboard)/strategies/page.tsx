'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { GenerationProgress } from '@/components/GenerationProgress';
import {
    Crown,
    ArrowRight,
    AlertTriangle,
    TrendingUp,
    Clock,
    Target,
    RefreshCcw,
    Lock,
    CheckCircle2,
    FileText,
    Briefcase,
    Calendar,
} from 'lucide-react';
import { ScoreBreakdownPopup } from '@/components/ScoreBreakdownPopup';
import type { StrategyOption, Decision, ExecutionContract } from '@/lib/types';
import styles from './strategies.module.css';

interface ActiveContractWithStrategy extends ExecutionContract {
    strategy: StrategyOption | null;
}

function ScoreBadge({ score }: { score: number }) {
    const level = score >= 70 ? 'high' : score >= 45 ? 'medium' : 'low';
    return (
        <div className={`score-badge score-${level}`}>
            {score}
        </div>
    );
}

function StrategyCard({
    strategy,
    onSelect,
    isLocked,
    isActive = false,
}: {
    strategy: StrategyOption;
    onSelect: () => void;
    isLocked: boolean;
    isActive?: boolean;
}) {
    return (
        <div className={`card ${styles.strategyCard} ${isLocked ? styles.lockedCard : ''} ${isActive ? styles.activeOptionCard : ''}`}>
            {isLocked && (
                <div className={styles.lockOverlay}>
                    <div className={styles.lockContent}>
                        <Lock size={28} />
                        <span className={styles.lockLabel}>Premium Strategy</span>
                        <p className={styles.lockText}>Upgrade to unlock this higher-ranked strategy path</p>
                        <Link href="/upgrade" className="btn btn-primary" style={{ marginTop: 'var(--space-3)' }}>
                            Upgrade Now <ArrowRight size={14} />
                        </Link>
                    </div>
                </div>
            )}

            <div className={styles.cardTop}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <div className={styles.rankBadge}>#{strategy.rank}</div>
                    {isActive && (
                        <span className={styles.activePill}>
                            <CheckCircle2 size={12} /> Active
                        </span>
                    )}
                </div>
                <ScoreBreakdownPopup breakdown={strategy.score_breakdown} totalScore={strategy.decision_score}>
                    <ScoreBadge score={strategy.decision_score} />
                </ScoreBreakdownPopup>
            </div>

            <h3 className={styles.archetype}>{strategy.archetype}</h3>
            <p className="text-secondary">{strategy.thesis}</p>

            <div className={styles.meta}>
                <div className={styles.metaItem}>
                    <Target size={14} />
                    <span>{strategy.channel_focus?.join(', ')}</span>
                </div>
                <div className={styles.metaItem}>
                    <TrendingUp size={14} />
                    <span>{strategy.offer_shape}</span>
                </div>
                <div className={styles.metaItem}>
                    <Clock size={14} />
                    <span>{strategy.first_7_day_plan?.reduce((sum: number, d: { time_mins: number }) => sum + d.time_mins, 0)} mins in Week 1</span>
                </div>
            </div>

            <div className={styles.confidence}>
                <span className={`badge badge-${strategy.confidence === 'high' ? 'green' : strategy.confidence === 'medium' ? 'gold' : 'red'}`}>
                    {strategy.confidence} confidence
                </span>
            </div>

            {strategy.risks && strategy.risks.length > 0 && (
                <div className={styles.risks}>
                    <AlertTriangle size={14} className={styles.riskIcon} />
                    <span className="text-tertiary">{(strategy.risks as string[])[0]}</span>
                </div>
            )}

            {!isLocked && (
                isActive ? (
                    <Link
                        href="/brief"
                        className="btn btn-primary"
                        style={{ width: '100%', marginTop: 'var(--space-4)' }}
                    >
                        <FileText size={16} /> View Strategy Brief
                    </Link>
                ) : (
                    <button
                        className="btn btn-primary"
                        style={{ width: '100%', marginTop: 'var(--space-4)' }}
                        onClick={onSelect}
                    >
                        Choose This Strategy <ArrowRight size={16} />
                    </button>
                )
            )}
        </div>
    );
}

export default function StrategiesPage() {
    const [decision, setDecision] = useState<Decision | null>(null);
    const [strategies, setStrategies] = useState<StrategyOption[]>([]);
    const [activeContract, setActiveContract] = useState<ActiveContractWithStrategy | null>(null);
    const [decisionStrategies, setDecisionStrategies] = useState<StrategyOption[]>([]);
    const [loading, setLoading] = useState(true);
    const [jobId, setJobId] = useState<string | null>(null);
    const [generating, setGenerating] = useState(false);
    const [regenerating, setRegenerating] = useState(false);
    const [regenError, setRegenError] = useState<string | null>(null);
    const [userTier, setUserTier] = useState<string>('free');
    const router = useRouter();
    const supabase = createClient();

    useEffect(() => {
        loadStrategies();
    }, []);

    const loadStrategies = async () => {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
            setLoading(false);
            return;
        }

        // Fetch user tier
        const { data: userProfile } = await supabase
            .from('users')
            .select('tier')
            .eq('id', user.id)
            .maybeSingle();

        if (userProfile?.tier) {
            setUserTier(userProfile.tier);
        }

        // Check for pending generation job
        const { data: pendingJob } = await supabase
            .from('generation_jobs')
            .select('*')
            .eq('user_id', user.id)
            .eq('job_type', 'strategies')
            .in('status', ['queued', 'processing'])
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (pendingJob) {
            // If the job is older than 2 minutes, it's stale — mark it failed
            const jobAge = Date.now() - new Date(pendingJob.created_at).getTime();
            const TWO_MINUTES = 2 * 60 * 1000;

            if (jobAge > TWO_MINUTES) {
                console.warn('[strategies] Stale job detected:', pendingJob.id, `(${Math.round(jobAge / 1000)}s old). Marking as timed_out.`);
                await supabase
                    .from('generation_jobs')
                    .update({
                        status: 'failed',
                        error_message: 'Generation timed out. Please try again.',
                        completed_at: new Date().toISOString(),
                    })
                    .eq('id', pendingJob.id);
                // Fall through to load strategies or active contract
            } else {
                setJobId(pendingJob.id);
                setGenerating(true);
                setLoading(false);
                return;
            }
        }

        // Load latest uncommitted ('ready') decision and active committed contract in parallel
        const [{ data: latestReadyDecision }, { data: latestContract }] = await Promise.all([
            supabase
                .from('decisions')
                .select('*')
                .eq('user_id', user.id)
                .eq('status', 'ready')
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle(),
            supabase
                .from('execution_contracts')
                .select('*, strategy:strategy_options(*)')
                .eq('user_id', user.id)
                .order('signed_at', { ascending: false })
                .limit(1)
                .maybeSingle(),
        ]);

        const contractData = (latestContract as ActiveContractWithStrategy | null) ?? null;
        setActiveContract(contractData);

        if (latestReadyDecision) {
            setDecision(latestReadyDecision);

            const { data: strats } = await supabase
                .from('strategy_options')
                .select('*')
                .eq('decision_id', latestReadyDecision.id)
                .order('rank', { ascending: true });

            setStrategies(strats || []);
            setDecisionStrategies([]);
        } else if (contractData?.decision_id) {
            // User already committed a strategy — load the evaluated options from that decision too
            setDecision(null);
            setStrategies([]);

            const { data: committedDecisionStrats } = await supabase
                .from('strategy_options')
                .select('*')
                .eq('decision_id', contractData.decision_id)
                .order('rank', { ascending: true });

            setDecisionStrategies(committedDecisionStrats || []);
        } else {
            setDecision(null);
            setStrategies([]);
            setDecisionStrategies([]);
        }

        setLoading(false);
    };

    const handleSelect = (strategy: StrategyOption, targetDecisionId?: string) => {
        const dId = targetDecisionId || decision?.id || strategy.decision_id;
        router.push(`/commit?decision=${dId}&strategy=${strategy.id}`);
    };

    const handleGenerateStrategies = async () => {
        setRegenerating(true);
        setRegenError(null);
        try {
            const res = await fetch('/api/strategies/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.jobId) {
                setJobId(data.jobId);
                setGenerating(true);
            } else {
                setRegenError(data.error || 'Could not start strategy generation. Please try again.');
            }
        } catch (err) {
            console.error('Generate new strategy failed:', err);
            setRegenError('Network error starting strategy generation. Please try again.');
        } finally {
            setRegenerating(false);
        }
    };

    const isFreeTier = userTier === 'free';

    if (loading) {
        return (
            <div className={styles.loading}>
                <div className="skeleton" style={{ width: '100%', height: '200px' }} />
                <div className="skeleton" style={{ width: '100%', height: '200px' }} />
                <div className="skeleton" style={{ width: '100%', height: '200px' }} />
            </div>
        );
    }

    if (generating && jobId) {
        return (
            <GenerationProgress
                jobId={jobId}
                onComplete={() => {
                    setGenerating(false);
                    setJobId(null);
                    setLoading(true);
                    loadStrategies();
                }}
                title="Generating Your Strategies"
            />
        );
    }

    // Case 2: No pending 'ready' decision, but user has an active committed strategy
    if (strategies.length === 0 && activeContract?.strategy) {
        const activeStrategy = activeContract.strategy;
        const week1Mins = activeStrategy.first_7_day_plan?.reduce(
            (sum: number, d: { time_mins: number }) => sum + d.time_mins,
            0
        );

        return (
            <div className={styles.page}>
                <header className={styles.header}>
                    <div className={styles.headerRow}>
                        <div>
                            <h1 className="heading-lg">Your Active Strategy</h1>
                            <p className="text-secondary">
                                You&apos;ve committed to this strategy path. Review your full brief, manage execution in your Office, or generate a fresh set of paths.
                            </p>
                        </div>
                        <div className={styles.headerActions}>
                            <Link href="/brief" className="btn btn-primary">
                                <FileText size={16} /> View Strategy Brief
                            </Link>
                            <Link href="/office" className="btn btn-secondary">
                                <Briefcase size={16} /> My Office
                            </Link>
                            {!isFreeTier && (
                                <button
                                    className="btn btn-secondary"
                                    disabled={regenerating}
                                    onClick={handleGenerateStrategies}
                                >
                                    <RefreshCcw size={16} />
                                    {regenerating ? 'Starting...' : 'Generate New Strategy'}
                                </button>
                            )}
                        </div>
                    </div>

                    {regenError && (
                        <div className={styles.errorBanner} role="alert">
                            <AlertTriangle size={16} />
                            <span>{regenError}</span>
                        </div>
                    )}

                    {isFreeTier && (
                        <div className={styles.upgradeBanner}>
                            <Lock size={16} />
                            <span>You&apos;re on the <strong>Free</strong> plan (1 active strategy). Upgrade to generate additional strategies.</span>
                            <Link href="/upgrade" className="btn btn-primary btn-sm">Upgrade</Link>
                        </div>
                    )}
                </header>

                {/* Active Committed Strategy Hero Card */}
                <section className={`card ${styles.activeHeroCard}`}>
                    <div className={styles.activeHeroTop}>
                        <div className={styles.activeBadgeGroup}>
                            <span className={styles.activePill}>
                                <CheckCircle2 size={14} /> Active Strategy
                            </span>
                            <span className={`badge badge-${activeStrategy.confidence === 'high' ? 'green' : activeStrategy.confidence === 'medium' ? 'gold' : 'red'}`}>
                                {activeStrategy.confidence} confidence
                            </span>
                        </div>
                        <ScoreBreakdownPopup breakdown={activeStrategy.score_breakdown} totalScore={activeStrategy.decision_score}>
                            <ScoreBadge score={activeStrategy.decision_score} />
                        </ScoreBreakdownPopup>
                    </div>

                    <h2 className={styles.activeHeroTitle}>{activeStrategy.archetype}</h2>
                    <p className={`text-secondary ${styles.activeHeroThesis}`}>{activeStrategy.thesis}</p>

                    <div className={styles.contractGrid}>
                        <div className={styles.contractStat}>
                            <Target size={15} />
                            <div>
                                <span className={styles.contractStatLabel}>Locked KPI</span>
                                <span className={styles.contractStatValue}>{activeContract.locked_kpi}</span>
                            </div>
                        </div>
                        <div className={styles.contractStat}>
                            <TrendingUp size={15} />
                            <div>
                                <span className={styles.contractStatLabel}>Weekly Deliverable</span>
                                <span className={styles.contractStatValue}>{activeContract.weekly_deliverable}</span>
                            </div>
                        </div>
                        <div className={styles.contractStat}>
                            <Calendar size={15} />
                            <div>
                                <span className={styles.contractStatLabel}>Calendar Blocks</span>
                                <span className={styles.contractStatValue}>{activeContract.calendar_blocks}/week</span>
                            </div>
                        </div>
                    </div>

                    <div className={styles.meta}>
                        {activeStrategy.channel_focus && activeStrategy.channel_focus.length > 0 && (
                            <div className={styles.metaItem}>
                                <Target size={14} />
                                <span><strong>Channels:</strong> {activeStrategy.channel_focus.join(', ')}</span>
                            </div>
                        )}
                        {activeStrategy.offer_shape && (
                            <div className={styles.metaItem}>
                                <TrendingUp size={14} />
                                <span><strong>Offer Shape:</strong> {activeStrategy.offer_shape}</span>
                            </div>
                        )}
                        {typeof week1Mins === 'number' && week1Mins > 0 && (
                            <div className={styles.metaItem}>
                                <Clock size={14} />
                                <span>{week1Mins} mins planned in Week 1</span>
                            </div>
                        )}
                    </div>

                    {activeStrategy.risks && activeStrategy.risks.length > 0 && (
                        <div className={styles.risks}>
                            <AlertTriangle size={14} className={styles.riskIcon} />
                            <span className="text-tertiary">{(activeStrategy.risks as string[])[0]}</span>
                        </div>
                    )}

                    <div className={styles.activeCardFooter}>
                        <Link href="/brief" className="btn btn-primary">
                            <FileText size={16} /> Open Strategy Brief <ArrowRight size={15} />
                        </Link>
                        <Link href="/office" className="btn btn-secondary">
                            <Briefcase size={16} /> View in Office
                        </Link>
                        <Link href="/dashboard" className="btn btn-ghost">
                            Go to Dashboard
                        </Link>
                    </div>
                </section>

                {/* Other Evaluated Options from the Same Decision */}
                {decisionStrategies.length > 1 && (
                    <section className={styles.evaluatedSection}>
                        <div className={styles.evaluatedHeader}>
                            <h2 className="heading-md">All Paths Evaluated in This Decision</h2>
                            <p className="text-secondary">
                                Compare your active path against the other ranked options Derek generated for this decision.
                            </p>
                        </div>
                        <div className={styles.grid}>
                            {decisionStrategies.map((strategy) => {
                                const isActiveOption = strategy.id === activeContract.strategy_id;
                                return (
                                    <StrategyCard
                                        key={strategy.id}
                                        strategy={strategy}
                                        isActive={isActiveOption}
                                        onSelect={() => handleSelect(strategy, activeContract.decision_id)}
                                        isLocked={!isActiveOption && isFreeTier && strategy.rank <= 2}
                                    />
                                );
                            })}
                        </div>
                    </section>
                )}

                <div className="disclaimer" style={{ marginTop: 'var(--space-8)' }}>
                    <span>⚠️</span>
                    <span>
                        Decision Scores are model-based estimates, not guarantees. Scores reflect pattern matching against your stated inputs
                        and documented assumptions. Results depend on your execution quality and market conditions.
                    </span>
                </div>
            </div>
        );
    }

    // Case 3: Neither a 'ready' decision nor an active committed strategy
    if (strategies.length === 0) {
        return (
            <div className={styles.empty}>
                <Crown size={48} className={styles.emptyIcon} />
                <h2 className="heading-lg">No strategies yet</h2>
                <p className="text-secondary">Complete the questionnaire to generate your 3 ranked strategy paths.</p>
                {regenError && (
                    <div className={styles.errorBanner} role="alert" style={{ maxWidth: 480 }}>
                        <AlertTriangle size={16} />
                        <span>{regenError}</span>
                    </div>
                )}
                <div style={{ display: 'flex', gap: 'var(--space-3)', flexDirection: 'column', alignItems: 'center' }}>
                    <Link href="/onboard" className="btn btn-primary btn-lg">Start Questionnaire</Link>
                    <button
                        className="btn btn-secondary"
                        disabled={regenerating}
                        onClick={handleGenerateStrategies}
                    >
                        <RefreshCcw size={16} />
                        {regenerating ? 'Starting...' : 'Regenerate Strategies'}
                    </button>
                </div>
            </div>
        );
    }

    // Case 1: Uncommitted 'ready' decision with 3 ranked strategies to choose from
    return (
        <div className={styles.page}>
            <header className={styles.header}>
                <div className={styles.headerRow}>
                    <div>
                        <h1 className="heading-lg">Your 3 Ranked Strategies</h1>
                        <p className="text-secondary">
                            Pick the path that fits your constraints. Each strategy has a transparent Decision Score showing exactly how we scored it.
                        </p>
                    </div>
                    {!isFreeTier && (
                        <button
                            className="btn btn-secondary"
                            disabled={regenerating}
                            onClick={handleGenerateStrategies}
                        >
                            <RefreshCcw size={16} />
                            {regenerating ? 'Starting...' : 'Generate New Strategy'}
                        </button>
                    )}
                </div>

                {activeContract?.strategy && (
                    <div className={styles.activeBanner}>
                        <CheckCircle2 size={16} />
                        <span>
                            Active strategy: <strong>{activeContract.strategy.archetype}</strong>
                        </span>
                        <div className={styles.activeBannerLinks}>
                            <Link href="/brief" className="btn btn-ghost btn-sm">View Brief</Link>
                            <Link href="/office" className="btn btn-ghost btn-sm">My Office</Link>
                        </div>
                    </div>
                )}

                {regenError && (
                    <div className={styles.errorBanner} role="alert">
                        <AlertTriangle size={16} />
                        <span>{regenError}</span>
                    </div>
                )}

                {isFreeTier && (
                    <div className={styles.upgradeBanner}>
                        <Lock size={16} />
                        <span>You&apos;re on the <strong>Free</strong> plan. Upgrade to unlock all strategies.</span>
                        <Link href="/upgrade" className="btn btn-primary btn-sm">Upgrade</Link>
                    </div>
                )}
            </header>

            <div className={styles.grid}>
                {strategies.map((strategy) => (
                    <StrategyCard
                        key={strategy.id}
                        strategy={strategy}
                        onSelect={() => handleSelect(strategy)}
                        isLocked={isFreeTier && strategy.rank <= 2}
                    />
                ))}
            </div>

            <div className="disclaimer" style={{ marginTop: 'var(--space-8)' }}>
                <span>⚠️</span>
                <span>
                    Decision Scores are model-based estimates, not guarantees. Scores reflect pattern matching against your stated inputs
                    and documented assumptions. Results depend on your execution quality and market conditions.
                </span>
            </div>
        </div>
    );
}


