import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Radio,
  Trophy,
  MessageSquare,
  Sparkles,
  Bell,
  BellRing,
  Download,
  LogOut,
  Shield,
  AlertTriangle,
  X,
  Loader2,
  Globe
} from 'lucide-react';
import {
  api,
  clearAuth,
  getStoredToken,
  getStoredUser,
  loadOfflineMatchCache,
  saveOfflineMatchCache
} from './lib/api.js';
import { connectMatchSocket } from './lib/ws.js';
import AuthPage from './components/AuthPage.jsx';
import ScoreboardHeader from './components/ScoreboardHeader.jsx';
import BallFeedTab from './components/BallFeedTab.jsx';
import PredictionsTab from './components/PredictionsTab.jsx';
import ChatTab from './components/ChatTab.jsx';
import AskMatchTab from './components/AskMatchTab.jsx';
import AdminControls from './components/AdminControls.jsx';
import LiveMatchesPanel from './components/LiveMatchesPanel.jsx';

export default function App() {
  const [matches, setMatches] = useState([]);
  const [selectedMatchId, setSelectedMatchId] = useState('demo');
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [simStatus, setSimStatus] = useState(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isOfflineCache, setIsOfflineCache] = useState(false);
  const [wsStatus, setWsStatus] = useState({ state: 'connecting', lastSeq: 0 });

  const [user, setUser] = useState(() => getStoredUser());
  const [authChecking, setAuthChecking] = useState(() => Boolean(getStoredToken()));

  const [mobileTab, setMobileTab] = useState('live'); // 'live' | 'predict' | 'chat' | 'ask'
  const [desktopRightTab, setDesktopRightTab] = useState('predict'); // 'predict' | 'chat' | 'ask'
  const [showRealLive, setShowRealLive] = useState(() => {
    try {
      return localStorage.getItem('krikbuzz_view_mode') === 'real';
    } catch {
      return false;
    }
  });

  const [wicketFlash, setWicketFlash] = useState(false);
  const [wicketToast, setWicketToast] = useState(null);
  const [notifEnabled, setNotifEnabled] = useState(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );
  const [installPrompt, setInstallPrompt] = useState(null);

  const socketRef = useRef(null);
  const notifEnabledRef = useRef(notifEnabled);
  notifEnabledRef.current = notifEnabled;
  const showRealLiveRef = useRef(showRealLive);
  showRealLiveRef.current = showRealLive;

  function switchViewMode(mode) {
    const isReal = mode === 'real';
    setShowRealLive(isReal);
    if (isReal) setWicketToast(null);
    try {
      localStorage.setItem('krikbuzz_view_mode', isReal ? 'real' : 'demo');
    } catch {
      // ignore storage errors
    }
  }

  // Verify stored token silently on boot
  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }
    api.me()
      .then((res) => setUser(res.user))
      .catch((err) => {
        // Keep cached session if offline; clear only on unauthorized token
        if (err?.status === 401 || err?.status === 403) {
          clearAuth();
          setUser(null);
        }
      })
      .finally(() => setAuthChecking(false));
  }, []);

  // PWA beforeinstallprompt listener (Bonus)
  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const refreshMatchDetail = useCallback(async (mId) => {
    try {
      const [detailRes, lbRes] = await Promise.all([api.getMatch(mId), api.getLeaderboard(mId)]);
      setMatch(detailRes.match);
      setSummaries(detailRes.match.summaries || []);
      if (detailRes.simulator) setSimStatus(detailRes.simulator);
      setLeaderboard(lbRes.leaderboard || []);
      saveOfflineMatchCache(mId, { match: detailRes.match, summaries: detailRes.match.summaries || [] });
      setIsOfflineCache(false);
    } catch {
      // keep existing live view if transient refresh fails
    }
  }, []);

  const refreshMyPredictions = useCallback(
    async (mId) => {
      if (!getStoredToken()) {
        setMyPredictions([]);
        return;
      }
      try {
        const res = await api.getMyPredictions(mId);
        setMyPredictions(res.predictions || []);
      } catch {
        // ignore
      }
    },
    []
  );

  // Load match list & active match data + open resilient WS connection once signed in
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');

    async function boot() {
      try {
        const [matchesRes, detailRes, ballsRes, lbRes, chatRes] = await Promise.all([
          api.listMatches(),
          api.getMatch(selectedMatchId),
          api.getBalls(selectedMatchId, 0),
          api.getLeaderboard(selectedMatchId),
          api.getChat(selectedMatchId)
        ]);
        if (cancelled) return;

        setMatches(matchesRes.matches || []);
        setMatch(detailRes.match);
        setSummaries(detailRes.match.summaries || []);
        setSimStatus(detailRes.simulator || null);
        const initialBalls = ballsRes.balls || [];
        setBalls(initialBalls);
        setLeaderboard(lbRes.leaderboard || []);
        setChatMessages(chatRes.messages || []);
        setIsOfflineCache(false);
        saveOfflineMatchCache(selectedMatchId, {
          match: detailRes.match,
          balls: initialBalls.slice(-30),
          summaries: detailRes.match.summaries || []
        });

        await refreshMyPredictions(selectedMatchId);

        const initialSince = initialBalls.length > 0 ? initialBalls[initialBalls.length - 1].seq : 0;

        socketRef.current?.disconnect();
        socketRef.current = connectMatchSocket({
          matchId: selectedMatchId,
          initialSince,
          onStatus: (status) => {
            if (!cancelled) setWsStatus(status);
          },
          onEvent: (evt) => {
            if (cancelled) return;

            if (evt.type === 'ball' && evt.ball) {
              setBalls((prev) => {
                if (prev.some((b) => b.seq === evt.ball.seq)) return prev;
                const next = [...prev, evt.ball];
                return next.slice(-150);
              });
              setMatch((prev) => {
                if (!prev) return prev;
                const updated = {
                  ...prev,
                  lastSeq: evt.seq,
                  lastBall: evt.ball,
                  scoreboard: evt.scoreboard || prev.scoreboard,
                  currentOver: evt.currentOver || prev.currentOver,
                  openPredictionTarget:
                    evt.openPredictionTarget !== undefined ? evt.openPredictionTarget : prev.openPredictionTarget,
                  resultText: evt.scoreboard?.statusText || prev.resultText,
                  status: evt.scoreboard?.isCompleted ? 'completed' : prev.status
                };
                saveOfflineMatchCache(selectedMatchId, { match: updated, summaries });
                return updated;
              });
              // Refresh full batting/bowling tables neatly in background
              refreshMatchDetail(selectedMatchId);
              refreshMyPredictions(selectedMatchId);
            } else if (evt.type === 'commentary') {
              setBalls((prev) =>
                prev.map((b) =>
                  b.seq === evt.seq
                    ? { ...b, commentary: evt.commentary, commentarySource: evt.commentarySource }
                    : b
                )
              );
            } else if (evt.type === 'chat' && evt.message) {
              setChatMessages((prev) => {
                if (prev.some((m) => m.id === evt.message.id)) return prev;
                return [...prev.slice(-99), evt.message];
              });
            } else if (evt.type === 'leaderboard' && evt.leaderboard) {
              setLeaderboard(evt.leaderboard);
              refreshMyPredictions(selectedMatchId);
            } else if (evt.type === 'innings_summary' && evt.summary) {
              setSummaries((prev) => {
                const rest = prev.filter((s) => s.innings !== evt.summary.innings);
                return [...rest, evt.summary].sort((a, b) => a.innings - b.innings);
              });
            } else if (evt.type === 'wicket_alert') {
              if (showRealLiveRef.current) return; // Don't interrupt Real Live view with demo alerts
              setWicketFlash(true);
              setWicketToast({ title: evt.title, body: evt.body, seq: evt.seq });
              setTimeout(() => setWicketFlash(false), 1000);
              setTimeout(() => setWicketToast((cur) => (cur?.seq === evt.seq ? null : cur)), 5500);
              if (notifEnabledRef.current && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                try {
                  new Notification(evt.title, {
                    body: evt.body,
                    icon: '/icon.svg',
                    tag: `wicket-${evt.seq}`
                  });
                } catch {
                  // ignore notification errors on restricted environments
                }
              }
            } else if (evt.type === 'match_reset') {
              setBalls([]);
              setSummaries([]);
              setMyPredictions([]);
              setLeaderboard([]);
              refreshMatchDetail(selectedMatchId);
            }
          }
        });
      } catch (err) {
        if (cancelled) return;
        const cached = loadOfflineMatchCache(selectedMatchId);
        if (cached?.match) {
          setMatch(cached.match);
          setBalls(cached.balls || []);
          setSummaries(cached.summaries || []);
          setIsOfflineCache(true);
          setWsStatus({ state: 'offline', lastSeq: cached.match.lastSeq || 0 });
        } else {
          setLoadError(err.message || 'Unable to load match data. Please check server connection.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    boot();
    return () => {
      cancelled = true;
      socketRef.current?.disconnect();
    };
  }, [user, selectedMatchId, refreshMatchDetail, refreshMyPredictions]);

  async function toggleWicketNotifications() {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      setNotifEnabled((v) => !v);
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifEnabled(perm === 'granted');
  }

  async function handleInstall() {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }

  function handleLogout() {
    socketRef.current?.disconnect();
    socketRef.current = null;
    clearAuth();
    setUser(null);
    setMatch(null);
    setBalls([]);
    setSummaries([]);
    setLeaderboard([]);
    setMyPredictions([]);
    setChatMessages([]);
    setLoadError('');
    setLoading(true);
  }

  // Brief session check screen to avoid login flicker when already signed in
  if (authChecking) {
    return (
      <div className="stadium-bg flex min-h-screen flex-col items-center justify-center gap-3 text-slate-300">
        <img src="/icon.svg" alt="Krikbuzz Live" className="h-12 w-12 rounded-2xl shadow-lg" />
        <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          Loading Krikbuzz Live…
        </div>
      </div>
    );
  }

  // Always show Sign In / Sign Up page first when not authenticated
  if (!user) {
    return (
      <AuthPage
        onSuccess={(authedUser) => {
          setUser(authedUser);
          setLoading(true);
        }}
      />
    );
  }

  return (
    <div className="stadium-bg min-h-screen pb-20 text-slate-100 lg:pb-8">
      {/* Sticky top nav */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b10]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="" className="h-8 w-8 rounded-xl shadow-md" />
            <div>
              <h1 className="font-display text-base font-bold leading-none tracking-tight text-white">
                Krikbuzz <span className="text-amber-400">Live</span>
              </h1>
              <p className="mt-0.5 text-[10px] font-medium text-slate-400">
                Real-Time AI Match Centre
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <div
              role="group"
              aria-label="Match view mode"
              className="inline-flex rounded-full border border-slate-700/80 bg-slate-900/90 p-0.5"
            >
              <button
                type="button"
                aria-pressed={!showRealLive}
                onClick={() => switchViewMode('demo')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  !showRealLive
                    ? 'bg-amber-400 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Radio className="h-3 w-3" />
                <span>Demo AI</span>
              </button>
              <button
                type="button"
                aria-pressed={showRealLive}
                onClick={() => switchViewMode('real')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  showRealLive
                    ? 'bg-emerald-400 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Globe className="h-3 w-3" />
                <span>Real Live</span>
              </button>
            </div>

            {installPrompt && (
              <button
                type="button"
                onClick={handleInstall}
                className="hidden items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/20 sm:inline-flex"
              >
                <Download className="h-3.5 w-3.5" />
                Install
              </button>
            )}

            <button
              type="button"
              onClick={toggleWicketNotifications}
              aria-label={notifEnabled ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              title={notifEnabled ? 'Wicket alerts ON' : 'Enable wicket push alerts'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full border transition ${
                notifEnabled
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700/80 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            >
              {notifEnabled ? <BellRing className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
            </button>

            <div className="flex items-center gap-1.5">
              <span className="hidden items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 sm:inline-flex">
                {user.role === 'admin' && <Shield className="h-3.5 w-3.5 text-amber-400" />}
                {user.name}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Sign out"
                className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-rose-400/50 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Out</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Wicket live toast banner */}
      {wicketToast && (
        <div
          role="alert"
          className="fixed left-1/2 top-16 z-40 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 animate-slide-up rounded-2xl border border-rose-400/70 bg-rose-950/95 px-4 py-3 shadow-2xl shadow-rose-950/80 backdrop-blur"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-display text-sm font-bold text-rose-200">{wicketToast.title}</p>
              <p className="text-xs text-rose-100/85">{wicketToast.body}</p>
            </div>
            <button
              type="button"
              aria-label="Dismiss wicket alert"
              onClick={() => setWicketToast(null)}
              className="rounded-lg p-1 text-rose-300 hover:bg-rose-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-6xl space-y-4 px-3 pt-4 sm:px-4">
        {showRealLive ? (
          <LiveMatchesPanel isAdmin={user?.role === 'admin'} />
        ) : loading ? (
          <div className="card-glass animate-pulse space-y-4 rounded-2xl p-6">
            <div className="h-4 w-40 rounded bg-slate-800" />
            <div className="h-12 w-64 rounded bg-slate-800" />
            <div className="h-8 w-full rounded bg-slate-800/70" />
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="card-glass flex flex-col items-center gap-3 rounded-2xl border-rose-500/40 p-8 text-center"
          >
            <AlertTriangle className="h-8 w-8 text-rose-400" />
            <p className="text-sm font-semibold text-white">{loadError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            <ScoreboardHeader
              match={match}
              matches={matches}
              selectedMatchId={selectedMatchId}
              onSelectMatch={setSelectedMatchId}
              wsStatus={wsStatus}
              wicketFlash={wicketFlash}
              isOfflineCache={isOfflineCache}
            />

            {user?.role === 'admin' && (
              <AdminControls
                matchId={selectedMatchId}
                simStatus={simStatus}
                onUpdated={(s) => setSimStatus(s)}
              />
            )}

            {/* Desktop dual-pane command centre */}
            <div className="hidden gap-4 lg:grid lg:grid-cols-12">
              <div className="lg:col-span-7">
                <BallFeedTab match={match} balls={balls} summaries={summaries} />
              </div>
              <div className="space-y-3 lg:col-span-5">
                <div
                  className="card-glass grid grid-cols-3 gap-1 rounded-2xl p-1"
                  role="tablist"
                  aria-label="Match interactions"
                >
                  {[
                    ['predict', 'Predict', Trophy],
                    ['chat', 'Fan Chat', MessageSquare],
                    ['ask', 'Ask AI', Sparkles]
                  ].map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={desktopRightTab === id}
                      onClick={() => setDesktopRightTab(id)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                        desktopRightTab === id
                          ? 'bg-slate-100 text-slate-950 shadow'
                          : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  ))}
                </div>

                {desktopRightTab === 'predict' && (
                  <PredictionsTab
                    matchId={selectedMatchId}
                    match={match}
                    user={user}
                    myPredictions={myPredictions}
                    leaderboard={leaderboard}
                    onRequireAuth={handleLogout}
                    onPredictionSaved={() => {
                      refreshMyPredictions(selectedMatchId);
                      refreshMatchDetail(selectedMatchId);
                    }}
                  />
                )}
                {desktopRightTab === 'chat' && (
                  <ChatTab
                    matchId={selectedMatchId}
                    user={user}
                    messages={chatMessages}
                    onRequireAuth={handleLogout}
                  />
                )}
                {desktopRightTab === 'ask' && <AskMatchTab matchId={selectedMatchId} />}
              </div>
            </div>

            {/* Mobile single-pane tab view */}
            <div className="lg:hidden">
              {mobileTab === 'live' && (
                <BallFeedTab match={match} balls={balls} summaries={summaries} />
              )}
              {mobileTab === 'predict' && (
                <PredictionsTab
                  matchId={selectedMatchId}
                  match={match}
                  user={user}
                  myPredictions={myPredictions}
                  leaderboard={leaderboard}
                  onRequireAuth={handleLogout}
                  onPredictionSaved={() => {
                    refreshMyPredictions(selectedMatchId);
                    refreshMatchDetail(selectedMatchId);
                  }}
                />
              )}
              {mobileTab === 'chat' && (
                <ChatTab
                  matchId={selectedMatchId}
                  user={user}
                  messages={chatMessages}
                  onRequireAuth={handleLogout}
                />
              )}
              {mobileTab === 'ask' && <AskMatchTab matchId={selectedMatchId} />}
            </div>
          </>
        )}
      </main>

      {/* Mobile bottom navigation bar (Demo AI match centre only) */}
      {!showRealLive && (
        <nav
          aria-label="Primary navigation"
          className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-slate-800/90 bg-[#070b10]/95 backdrop-blur-lg lg:hidden"
        >
          <div className="grid grid-cols-4 px-2 pt-1.5">
            {[
              ['live', 'Live', Radio],
              ['predict', 'Predict', Trophy],
              ['chat', 'Chat', MessageSquare],
              ['ask', 'Ask AI', Sparkles]
            ].map(([id, label, Icon]) => {
              const active = mobileTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMobileTab(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-semibold transition ${
                    active ? 'text-amber-400' : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  <Icon className={`h-5 w-5 ${active ? 'scale-105' : ''}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
