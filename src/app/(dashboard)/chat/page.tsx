'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { Send, Sparkles, RefreshCw, MessageSquare, Plus, ChevronDown, Minimize2, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { GifBubble } from '@/components/GifBubble';
import type { ChatConversation } from '@/lib/types';
import styles from './chat.module.css';

interface Message {
    role: 'user' | 'derek';
    content: string;
    reaction?: string;
    gifUrl?: string;
    taskUpdates?: string[];
}

interface ContractOption {
    id: string;
    archetype: string;
    signed_at: string;
}

const PENDING_PROMPTS_KEY = 'derek_chat_pending_prompts';
const ACTIVE_CONV_KEY = 'derek_chat_active_conversation_id';

function readPendingPrompts(): Record<string, string> {
    try {
        const raw = localStorage.getItem(PENDING_PROMPTS_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function setPendingPrompt(conversationId: string, content: string) {
    try {
        const all = readPendingPrompts();
        all[conversationId] = content;
        localStorage.setItem(PENDING_PROMPTS_KEY, JSON.stringify(all));
    } catch { /* ignore */ }
}

function clearPendingPrompt(conversationId: string) {
    try {
        const all = readPendingPrompts();
        if (conversationId in all) {
            delete all[conversationId];
            localStorage.setItem(PENDING_PROMPTS_KEY, JSON.stringify(all));
        }
    } catch { /* ignore */ }
}

function getPendingPrompt(conversationId: string): string | null {
    const all = readPendingPrompts();
    return typeof all[conversationId] === 'string' && all[conversationId].trim()
        ? all[conversationId]
        : null;
}

function extractChatError(res: Response, data: Record<string, unknown> | null): string {
    const apiMsg =
        (typeof data?.user_message === 'string' && data.user_message.trim()) ||
        (typeof data?.error === 'string' && data.error.trim()) ||
        '';
    if (apiMsg) return apiMsg;
    if (res.status === 401) return 'Your session expired. Please sign in again.';
    if (res.status === 429) return 'Rate limit reached. Wait a moment and tap Retry.';
    if (res.status >= 500) return 'Derek is unavailable right now. Tap Retry to try again.';
    return `Could not reach Derek (${res.status}). Tap Retry to try again.`;
}

function formatChatCatchError(err: unknown): string {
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
    return 'Something went wrong. Tap Retry to try again.';
}

export default function ChatPage() {
    const [messages, setMessages] = useState<Message[]>([]);
    const [input, setInput] = useState('');
    const [loading, setLoading] = useState(false);
    const [sendError, setSendError] = useState<string | null>(null);
    const [conversations, setConversations] = useState<ChatConversation[]>([]);
    const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
    const [contracts, setContracts] = useState<ContractOption[]>([]);
    const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [quota, setQuota] = useState<{ promptsUsed: number; promptCap: number; tier: string; isDegradeMode: boolean; isHardStop: boolean } | null>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const supabase = createClient();
    const router = useRouter();

    const fetchQuota = useCallback(async () => {
        try {
            const res = await fetch('/api/usage/status');
            if (res.ok) {
                const data = await res.json();
                setQuota({
                    promptsUsed: data.promptsUsed ?? 0,
                    promptCap: data.promptCap ?? 10,
                    tier: data.tier ?? 'free',
                    isDegradeMode: Boolean(data.isDegradeMode),
                    isHardStop: Boolean(data.isHardStop),
                });
            }
        } catch {
            // Non-blocking telemetry fetch
        }
    }, []);

    useEffect(() => {
        fetchQuota();
    }, [fetchQuota]);

    const hasPendingUserMessage =
        !loading &&
        messages.length > 0 &&
        messages[messages.length - 1].role === 'user';

    const persistActiveConversationId = useCallback((id: string | null) => {
        try {
            if (id) {
                sessionStorage.setItem(ACTIVE_CONV_KEY, id);
            } else {
                sessionStorage.removeItem(ACTIVE_CONV_KEY);
            }
        } catch { /* ignore */ }
    }, []);

    const handleMinimize = () => {
        let returnUrl = '/dashboard';
        try {
            const storedUrl = sessionStorage.getItem('derek_chat_return_url');
            sessionStorage.removeItem('derek_chat_return_url');
            if (storedUrl && storedUrl !== '/' && storedUrl !== '/chat') {
                returnUrl = storedUrl;
            }
            sessionStorage.setItem('open_derek_chat', 'true');
        } catch { /* ignore storage errors */ }

        router.push(returnUrl);
    };

    const deleteConversation = async (e: React.MouseEvent, id: string) => {
        e.stopPropagation();

        clearPendingPrompt(id);
        setConversations(prev => prev.filter(c => c.id !== id));
        if (activeConversationId === id) {
            setActiveConversationId(null);
            persistActiveConversationId(null);
            setMessages([]);
            setSendError(null);
        }

        await supabase
            .from('chat_conversations')
            .delete()
            .eq('id', id);
    };

    // Collapse sidebar by default on narrow/mobile viewports
    useEffect(() => {
        if (typeof window !== 'undefined' && window.innerWidth <= 768) {
            setSidebarOpen(false);
        }
    }, []);

    const loadConversation = useCallback(async (conversationId: string, convList?: ChatConversation[]) => {
        setActiveConversationId(conversationId);
        persistActiveConversationId(conversationId);
        setSendError(null);
        setMessages([]);

        if (typeof window !== 'undefined' && window.innerWidth <= 768) {
            setSidebarOpen(false);
        }

        const { data } = await supabase
            .from('chat_messages')
            .select('*')
            .eq('conversation_id', conversationId)
            .order('created_at', { ascending: true });

        const loaded: Message[] = (data || []).map(m => ({
            role: m.role as 'user' | 'derek',
            content: m.content,
            reaction: m.reaction || undefined,
            taskUpdates: m.task_updates || undefined,
        }));

        // Recover any locally backed-up prompt if the request failed before hitting the server
        const pending = getPendingPrompt(conversationId);
        if (pending) {
            const lastLoaded = loaded[loaded.length - 1];
            if (lastLoaded && lastLoaded.role === 'user' && lastLoaded.content === pending) {
                // Server already persisted it — local backup no longer needed
                clearPendingPrompt(conversationId);
            } else {
                loaded.push({ role: 'user', content: pending });
            }
        }

        setMessages(loaded);

        // Set the contract from the conversation
        const source = convList || conversations;
        const conv = source.find(c => c.id === conversationId);
        if (conv?.execution_contract_id) {
            setSelectedContractId(conv.execution_contract_id);
        }
    }, [conversations, persistActiveConversationId, supabase]);

    const loadContracts = useCallback(async () => {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const { data } = await supabase
            .from('execution_contracts')
            .select('id, signed_at, strategy:strategy_options(archetype)')
            .eq('user_id', user.id)
            .order('signed_at', { ascending: false });

        if (data) {
            const mapped = data.map((c: Record<string, unknown>) => ({
                id: c.id as string,
                archetype: (c.strategy as Record<string, string>)?.archetype || 'Strategy',
                signed_at: c.signed_at as string,
            }));
            setContracts(mapped);
            setSelectedContractId(prev => prev ?? (mapped.length > 0 ? mapped[0].id : null));
        }
    }, [supabase]);

    const loadConversations = useCallback(async (restoreActive = false) => {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const { data } = await supabase
            .from('chat_conversations')
            .select('*')
            .eq('user_id', user.id)
            .order('updated_at', { ascending: false })
            .limit(50);

        if (data) {
            const list = data as ChatConversation[];
            setConversations(list);

            if (restoreActive) {
                try {
                    const savedId = sessionStorage.getItem(ACTIVE_CONV_KEY);
                    if (savedId && list.some(c => c.id === savedId)) {
                        loadConversation(savedId, list);
                    }
                } catch { /* ignore */ }
            }
        }
    }, [loadConversation, supabase]);

    // Load contracts and conversations on mount
    useEffect(() => {
        loadContracts();
        loadConversations(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const scrollToBottom = useCallback(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, []);

    useEffect(() => {
        scrollToBottom();
    }, [messages, sendError, scrollToBottom]);

    // Auto-resize textarea
    useEffect(() => {
        if (inputRef.current) {
            inputRef.current.style.height = 'auto';
            inputRef.current.style.height = Math.min(inputRef.current.scrollHeight, 120) + 'px';
        }
    }, [input]);

    const startNewConversation = async () => {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const { data: conv } = await supabase
            .from('chat_conversations')
            .insert({
                user_id: user.id,
                execution_contract_id: selectedContractId,
                title: 'New Conversation',
            })
            .select()
            .single();

        if (conv) {
            setActiveConversationId(conv.id);
            persistActiveConversationId(conv.id);
            setMessages([]);
            setSendError(null);
            setConversations(prev => [conv as ChatConversation, ...prev]);
            if (typeof window !== 'undefined' && window.innerWidth <= 768) {
                setSidebarOpen(false);
            }
        }
    };

    const requestDerekReply = async (
        msg: string,
        priorMessages: Message[],
        convId: string | null,
        isRetry: boolean
    ) => {
        setLoading(true);
        setSendError(null);

        try {
            const chatHistory = priorMessages.map(m => ({
                role: m.role === 'derek' ? 'assistant' : 'user',
                content: m.content,
            }));

            const res = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    message: msg,
                    chatHistory,
                    contractId: selectedContractId,
                    conversationId: convId,
                    isRetry,
                }),
            });

            const data = await res.json().catch(() => null);

            if (!res.ok) {
                throw new Error(extractChatError(res, data));
            }

            if (convId) {
                clearPendingPrompt(convId);
            }

            setMessages((prev) => [
                ...prev,
                {
                    role: 'derek',
                    content: data.response,
                    reaction: data.reaction,
                    gifUrl: data.gifUrl || undefined,
                    taskUpdates: data.taskUpdates,
                },
            ]);

            // Update conversation title if it's the first message
            if (convId && priorMessages.length === 0) {
                await supabase
                    .from('chat_conversations')
                    .update({ title: msg.substring(0, 50), updated_at: new Date().toISOString() })
                    .eq('id', convId);
                loadConversations();
            } else if (convId) {
                await supabase
                    .from('chat_conversations')
                    .update({ updated_at: new Date().toISOString() })
                    .eq('id', convId);
            }
        } catch (err) {
            setSendError(formatChatCatchError(err));
        } finally {
            setLoading(false);
            fetchQuota();
        }
    };

    const sendMessage = async () => {
        const msg = input.trim();
        if (!msg || loading) return;

        const priorMessages = messages;
        setInput('');
        setSendError(null);
        setMessages((prev) => [...prev, { role: 'user', content: msg }]);
        setLoading(true);

        // Ensure we have an active conversation
        let convId = activeConversationId;
        if (!convId) {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) {
                setLoading(false);
                setSendError('Please sign in to chat with Derek.');
                return;
            }

            const { data: conv } = await supabase
                .from('chat_conversations')
                .insert({
                    user_id: user.id,
                    execution_contract_id: selectedContractId,
                    title: msg.substring(0, 50),
                })
                .select()
                .single();

            if (conv) {
                convId = conv.id;
                setActiveConversationId(conv.id);
                persistActiveConversationId(conv.id);
                setConversations(prev => [conv as ChatConversation, ...prev]);
            }
        }

        if (convId) {
            setPendingPrompt(convId, msg);
        }

        await requestDerekReply(msg, priorMessages, convId, false);
    };

    const retryLastMessage = async () => {
        if (loading || !hasPendingUserMessage) return;
        const lastMessage = messages[messages.length - 1];
        const priorMessages = messages.slice(0, -1);

        let convId = activeConversationId;
        if (!convId) {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) {
                setSendError('Please sign in to chat with Derek.');
                return;
            }
            const { data: conv } = await supabase
                .from('chat_conversations')
                .insert({
                    user_id: user.id,
                    execution_contract_id: selectedContractId,
                    title: lastMessage.content.substring(0, 50),
                })
                .select()
                .single();
            if (conv) {
                convId = conv.id;
                setActiveConversationId(conv.id);
                persistActiveConversationId(conv.id);
                setConversations(prev => [conv as ChatConversation, ...prev]);
                setPendingPrompt(conv.id, lastMessage.content);
            }
        }

        await requestDerekReply(lastMessage.content, priorMessages, convId, true);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    };

    const selectedContract = contracts.find(c => c.id === selectedContractId);

    return (
        <div className={styles.page}>
            {/* Conversation Sidebar */}
            <aside className={`${styles.sidebar} ${sidebarOpen ? styles.sidebarOpen : ''}`}>
                <div className={styles.sidebarHeader}>
                    <h3 className={styles.sidebarTitle}>Conversations</h3>
                    <button
                        className={styles.newChatBtn}
                        onClick={startNewConversation}
                        title="New conversation"
                    >
                        <Plus size={16} />
                    </button>
                </div>

                <div className={styles.conversationList}>
                    {conversations.length === 0 ? (
                        <div className={styles.noConversations}>
                            <MessageSquare size={20} />
                            <span>No conversations yet</span>
                        </div>
                    ) : (
                        conversations.map(conv => (
                            <div key={conv.id} className={styles.conversationItemWrapper}>
                                <button
                                    className={`${styles.conversationItem} ${conv.id === activeConversationId ? styles.conversationActive : ''}`}
                                    onClick={() => loadConversation(conv.id)}
                                >
                                    <MessageSquare size={14} />
                                    <span className={styles.conversationTitle}>{conv.title}</span>
                                    <span className={styles.conversationDate}>
                                        {new Date(conv.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                    </span>
                                </button>
                                <button
                                    className={styles.deleteConvBtn}
                                    onClick={(e) => deleteConversation(e, conv.id)}
                                    title="Delete conversation"
                                    aria-label="Delete conversation"
                                >
                                    <Trash2 size={13} />
                                </button>
                            </div>
                        ))
                    )}
                </div>
            </aside>

            {/* Main Chat */}
            <div className={styles.chatMain}>
                {/* Header */}
                <header className={styles.header}>
                    <div className={styles.headerLeft}>
                        <button
                            className={styles.sidebarToggle}
                            onClick={() => setSidebarOpen(!sidebarOpen)}
                        >
                            <MessageSquare size={18} />
                        </button>
                        <div className={styles.derekAvatar}>D</div>
                        <div>
                            <h1 className={styles.headerTitle}>Derek</h1>
                            <span className={styles.headerSub}>Your Billionaire Brother</span>
                        </div>
                    </div>

                    <div className={styles.headerRight}>
                        {/* Daily Prompt Quota Telemetry */}
                        {quota && (
                            <div
                                className={`${styles.quotaBadge} ${quota.isHardStop ? styles.quotaHardStop : quota.isDegradeMode ? styles.quotaWarning : ''}`}
                                title={`Daily prompt quota (${quota.tier} plan)`}
                                data-testid="chat-daily-quota"
                            >
                                <span>{quota.promptsUsed} / {quota.promptCap} prompts today</span>
                            </div>
                        )}

                        {/* Strategy Selector */}
                        {contracts.length > 0 && (
                            <div className={styles.strategySelector}>
                                <ChevronDown size={14} />
                                <select
                                    className={styles.strategySelect}
                                    value={selectedContractId || ''}
                                    onChange={(e) => setSelectedContractId(e.target.value)}
                                >
                                    {contracts.map(c => (
                                        <option key={c.id} value={c.id}>
                                            {c.archetype}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        {/* Minimize Button */}
                        <button
                            className={styles.minimizeBtn}
                            onClick={handleMinimize}
                            title="Back to floating chat"
                            aria-label="Minimize to floating chat"
                        >
                            <Minimize2 size={18} />
                        </button>
                    </div>
                </header>

                {/* Messages */}
                <div className={styles.messages}>
                    {messages.length === 0 && (
                        <div className={styles.emptyState}>
                            <div className={styles.emptyIcon}>
                                <Sparkles size={32} />
                            </div>
                            <h2>Hey, what&apos;s up?</h2>
                            <p>
                                Tell me what&apos;s on your mind — tasks, strategy, or anything about your business. I&apos;m here to help.
                                {selectedContract && (
                                    <span className={styles.contextHint}>
                                        <br />Currently talking about: <strong>{selectedContract.archetype}</strong>
                                    </span>
                                )}
                            </p>
                            <div className={styles.suggestions}>
                                <button onClick={() => setInput("I'm stuck on today's tasks")}>
                                    I&apos;m stuck on today&apos;s tasks
                                </button>
                                <button onClick={() => setInput("Can you adjust my tasks for today?")}>
                                    Adjust my tasks
                                </button>
                                <button onClick={() => setInput("I need motivation")}>
                                    I need motivation
                                </button>
                            </div>
                        </div>
                    )}

                    {messages.map((msg, i) => (
                        <div
                            key={i}
                            className={`${styles.message} ${msg.role === 'user' ? styles.userMessage : styles.derekMessage}`}
                        >
                            {msg.role === 'derek' && (
                                <div className={styles.msgAvatar}>D</div>
                            )}
                            <div className={styles.msgColumn}>
                                {msg.role === 'derek' && (msg.gifUrl || msg.reaction) && (
                                    <div className={styles.gifWrapper}>
                                        <GifBubble reaction={msg.reaction || ''} gifUrl={msg.gifUrl} />
                                    </div>
                                )}
                                <div className={styles.msgBubble}>
                                    <p>{msg.content}</p>
                                    {msg.taskUpdates && msg.taskUpdates.length > 0 && (
                                        <div className={styles.taskUpdateBanner}>
                                            <Sparkles size={13} />
                                            <span>{msg.taskUpdates.join(' · ')}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    ))}

                    {loading && (
                        <div className={`${styles.message} ${styles.derekMessage}`}>
                            <div className={styles.msgAvatar}>D</div>
                            <div className={styles.msgBubble}>
                                <div className={styles.typing}>
                                    <span /><span /><span />
                                </div>
                            </div>
                        </div>
                    )}

                    {hasPendingUserMessage && (
                        <div className={styles.retryBanner} role="alert">
                            <span className={styles.retryBannerText}>
                                {sendError || "Derek didn't reply to your last message yet."}
                            </span>
                            <button
                                type="button"
                                className={styles.retryBtn}
                                onClick={retryLastMessage}
                                disabled={loading}
                            >
                                <RefreshCw size={14} />
                                Retry
                            </button>
                        </div>
                    )}

                    <div ref={messagesEndRef} />
                </div>

                {/* Input */}
                <div className={styles.inputArea}>
                    <div className={styles.inputWrapper}>
                        <textarea
                            ref={inputRef}
                            className={styles.input}
                            placeholder="Talk to Derek..."
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={handleKeyDown}
                            rows={1}
                            disabled={loading}
                        />
                        <button
                            className={styles.sendBtn}
                            onClick={sendMessage}
                            disabled={!input.trim() || loading}
                        >
                            <Send size={18} />
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
