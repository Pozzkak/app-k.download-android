import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, Loader2, Download, CheckCircle, AlertCircle, Clipboard, X, Sparkles, Film, Music, ShieldCheck, Globe, Play, Check, Share2, FileText } from 'lucide-react';
import { fetchInfo, startDownload, pollStatus, getDbHistory, getFileUrl } from './api';
import Header from './components/Header';
import Footer from './components/Footer';
import HistoryCard from './components/HistoryCard';
import { useLang } from './LangContext';

const VIDEO_QUALITIES = [
  { label: 'Best Available', val: 'best', badge: 'MAX' },
  { label: '1080p Full HD', val: '1080', badge: 'HD' },
  { label: '720p HD', val: '720', badge: 'HD' },
  { label: '480p SD', val: '480', badge: 'SD' },
  { label: '360p Low', val: '360', badge: '360p' },
];
const MP3_QUALITIES = [
  { label: '320 kbps (Best)', val: '0', badge: 'HQ' },
  { label: '192 kbps (High)', val: '2', badge: 'HQ' },
  { label: '128 kbps (Medium)', val: '5', badge: 'STD' },
  { label: '64 kbps (Low)', val: '9', badge: 'ECO' },
];

const SUPPORTED_SITES = [
  { name: 'YouTube', color: '#ff0000', badge: 'yt' },
  { name: 'TikTok', color: '#ff0050', badge: 'tt' },
  { name: 'Facebook', color: '#1877f2', badge: 'fb' },
  { name: 'Instagram', color: '#e1306c', badge: 'ig' },
  { name: 'X / Twitter', color: '#1da1f2', badge: 'x' },
  { name: 'Suno AI', color: '#f59e0b', badge: '🎵' },
  { name: 'Reddit', color: '#ff4500', badge: 'rd' },
  { name: 'Vimeo', color: '#1ab7ea', badge: 'vm' },
  { name: 'Direct MP4 / Web', color: '#10b981', badge: 'web' },
];

function detectPlatform(rawUrl) {
  if (!rawUrl) return null;
  const str = rawUrl.toLowerCase().trim();
  if (str.includes('youtube.com') || str.includes('youtu.be')) {
    return { name: 'YouTube', color: 'text-red-400 bg-red-500/10 border-red-500/30' };
  }
  if (str.includes('tiktok.com') || str.includes('vt.tiktok') || str.includes('vm.tiktok')) {
    if (str.includes('/shortdrama/')) {
      return { name: 'TikTok Short Drama', color: 'text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/30' };
    }
    return { name: 'TikTok', color: 'text-pink-400 bg-pink-500/10 border-pink-500/30' };
  }
  if (str.includes('facebook.com') || str.includes('fb.watch') || str.includes('fb.com') || str.includes('fb.me') || str.includes('fb.gg')) {
    return { name: 'Facebook', color: 'text-blue-400 bg-blue-500/10 border-blue-500/30' };
  }
  if (str.includes('instagram.com') || str.includes('instagr.am')) {
    return { name: 'Instagram', color: 'text-rose-400 bg-rose-500/10 border-rose-500/30' };
  }
  if (str.includes('twitter.com') || str.includes('x.com')) {
    return { name: 'X / Twitter', color: 'text-sky-400 bg-sky-500/10 border-sky-500/30' };
  }
  if (str.includes('threads.net')) {
    return { name: 'Threads', color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30' };
  }
  if (str.includes('reddit.com')) {
    return { name: 'Reddit', color: 'text-orange-400 bg-orange-500/10 border-orange-500/30' };
  }
  if (str.includes('pinterest.com') || str.includes('pin.it')) {
    return { name: 'Pinterest', color: 'text-red-400 bg-red-500/10 border-red-500/30' };
  }
  if (str.includes('vimeo.com')) {
    return { name: 'Vimeo', color: 'text-teal-400 bg-teal-500/10 border-teal-500/30' };
  }
  if (str.includes('bilibili.com') || str.includes('b23.tv')) {
    return { name: 'Bilibili', color: 'text-sky-400 bg-sky-500/10 border-sky-500/30' };
  }
  if (str.includes('suno.com') || str.includes('suno.ai') || str.includes('audiopipe.suno') || str.includes('cdn1.suno')) {
    return { name: 'Suno AI Music', color: 'text-amber-400 bg-amber-500/10 border-amber-500/30' };
  }
  if (str.includes('soundcloud.com')) {
    return { name: 'SoundCloud', color: 'text-orange-400 bg-orange-500/10 border-orange-500/30' };
  }
  if (str.includes('.mp4') || str.includes('.webm') || str.includes('.m3u8') || str.includes('.mov') || str.includes('.mkv') || str.includes('.flv')) {
    return { name: 'Direct Video Stream', color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30' };
  }
  if (str.startsWith('http://') || str.startsWith('https://')) {
    return { name: 'Web Video / Any Site', color: 'text-purple-400 bg-purple-500/10 border-purple-500/30' };
  }
  return null;
}

export default function App() {
  const { t } = useLang();
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState('video');
  const [quality, setQuality] = useState('best');
  const [preview, setPreview] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [dlStatus, setDlStatus] = useState(null); // {type, msg, progress, filename, fileUrl}
  const [downloading, setDownloading] = useState(false);
  const [history, setHistory] = useState([]);
  const [showPlayer, setShowPlayer] = useState(false);
  const [thumbError, setThumbError] = useState(false);
  const [transcriptSignal, setTranscriptSignal] = useState(0);
  const historyPollRef = useRef(null);

  const detectedPlatform = detectPlatform(url);

  const refreshHistory = useCallback(async () => {
    try {
      const h = await getDbHistory();
      setHistory(h);
    } catch {
      // Node.js backend may not be running yet
    }
  }, []);

  // Poll history while a download is active
  useEffect(() => {
    if (downloading) {
      historyPollRef.current = setInterval(refreshHistory, 2000);
    } else {
      clearInterval(historyPollRef.current);
      refreshHistory();
    }
    return () => clearInterval(historyPollRef.current);
  }, [downloading, refreshHistory]);

  useEffect(() => {
    refreshHistory();
    try {
      const params = new URLSearchParams(window.location.search);
      const shared = params.get('url');
      if (shared) setUrl(shared);
    } catch {
      // ignore invalid query params
    }
  }, []);

  useEffect(() => {
    setQuality(mode === 'video' ? 'best' : '0');
  }, [mode]);

  async function handlePaste() {
    try {
      if (window.AndroidBridge?.readClipboard) {
        const text = window.AndroidBridge.readClipboard();
        if (text) {
          setUrl(text);
          return;
        }
      }
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text);
      }
    } catch {
      // Clipboard access denied
    }
  }

  async function handleVerify() {
    if (!url.trim()) return;
    setVerifying(true);
    setPreview(null);
    setDlStatus(null);
    setShowPlayer(false);
    setThumbError(false);
    try {
      const info = await fetchInfo(url.trim());
      if (info.error) {
        setDlStatus({ type: 'error', msg: info.error });
      } else {
        setPreview(info);
      }
    } catch {
      setDlStatus({ type: 'error', msg: 'Failed to connect to backend server.' });
    } finally {
      setVerifying(false);
    }
  }

  async function handleDownload() {
    if (!url.trim()) {
      setDlStatus({ type: 'error', msg: t('enterUrlError') });
      return;
    }
    if (!preview) {
      setDlStatus({ type: 'error', msg: t('verifyFirstError') });
      return;
    }
    setDownloading(true);
    setDlStatus({ type: 'loading', msg: 'Initializing stream download…', progress: '0%' });

    try {
      const res = await startDownload({ url: url.trim(), mode, quality });
      if (res.error) {
        setDlStatus({ type: 'error', msg: res.error });
        setDownloading(false);
        return;
      }
      const taskId = res.task_id;

      const timer = setInterval(async () => {
        try {
          const st = await pollStatus(taskId);
          const status = st?.status;
          if (status === 'downloading' || status === 'queued') {
            const rawProg = st.progress || '0%';
            setDlStatus({
              type: 'loading',
              msg: `Downloading ${mode.toUpperCase()}…`,
              progress: rawProg.endsWith('%') || rawProg.startsWith('Saving') ? rawProg : `${rawProg}%`,
            });
          } else if (status === 'done' || status === 'completed') {
            clearInterval(timer);
            setDownloading(false);
            const downloadUrl = st.filename ? getFileUrl(taskId) : null;
            if (downloadUrl) {
              const a = document.createElement('a');
              a.href = downloadUrl;
              a.download = st.filename || '';
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
            }
            setDlStatus({
              type: 'success',
              msg: `Download complete! Saving to your device (auto-removed from server).`,
              filename: st.filename,
              fileUrl: downloadUrl,
            });
            refreshHistory();
          } else if (status === 'error' || st.error) {
            clearInterval(timer);
            setDownloading(false);
            setDlStatus({ type: 'error', msg: st.error || 'Download failed.' });
            refreshHistory();
          }
        } catch {
          // Retry silently on temporary poll error
        }
      }, 800);
    } catch {
      setDlStatus({ type: 'error', msg: 'Failed to start download process.' });
      setDownloading(false);
    }
  }

  const qualities = mode === 'video' ? VIDEO_QUALITIES : MP3_QUALITIES;

  return (
    <div className="min-h-screen w-full max-w-full flex flex-col overflow-x-hidden" style={{ background: '#09090b' }}>
      {/* Animated background ambient blobs clipped inside viewport */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none" style={{ zIndex: 0 }}>
        <div className="absolute -top-16 left-0 w-[280px] sm:w-[600px] h-[280px] sm:h-[600px] rounded-full animate-breathe" style={{ background: 'radial-gradient(circle,rgba(121,40,202,0.16) 0%,transparent 70%)', filter: 'blur(80px)' }} />
        <div className="absolute bottom-[10%] right-0 w-[260px] sm:w-[550px] h-[260px] sm:h-[550px] rounded-full animate-breathe" style={{ background: 'radial-gradient(circle,rgba(255,0,122,0.12) 0%,transparent 70%)', filter: 'blur(80px)', animationDelay: '1.5s' }} />
        {[...Array(6)].map((_, i) => (
          <div key={i} className="absolute rounded-full"
            style={{
              width: `${3 + (i % 3)}px`,
              height: `${3 + (i % 3)}px`,
              background: i % 2 === 0 ? 'rgba(255,0,122,0.5)' : 'rgba(121,40,202,0.5)',
              left: `${12 + i * 15}%`,
              bottom: `${5 + (i % 3) * 10}%`,
              animation: `particleDrift ${6 + i * 1.5}s ease-in-out infinite`,
              animationDelay: `${i * 1}s`,
            }}
          />
        ))}
      </div>

      {/* Header */}
      <Header currentUrl={url} openTranscriptSignal={transcriptSignal} />

      {/* Main Container */}
      <main className="flex-1 flex flex-col items-center px-3.5 sm:px-6 pt-4 sm:pt-10 pb-10 sm:pb-16 z-10 w-full max-w-4xl mx-auto">

        {/* Hero Section */}
        <div className="text-center w-full max-w-3xl mx-auto mb-4 sm:mb-7 px-1">
          {/* Badge */}
          <div
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.06] border border-white/15 text-pink-300 text-[11px] sm:text-xs font-bold mb-3 sm:mb-4 shadow-inner max-w-full"
            style={{ opacity: 0, animation: 'fadeIn 0.5s ease 0.1s forwards' }}
          >
            <Sparkles className="w-3.5 h-3.5 flex-shrink-0 text-pink-400" />
            <span className="truncate">{t('badge')}</span>
          </div>

          <h1
            className="text-2xl sm:text-4xl md:text-5xl font-extrabold tracking-tight text-white mb-2 sm:mb-3 leading-snug"
            style={{ opacity: 0, animation: 'fadeIn 0.5s ease 0.2s forwards' }}
          >
            {t('heroTitle')}{' '}
            <span className="shimmer-text inline-block">MP4 &amp; MP3</span>
          </h1>

          <p
            className="text-white/70 text-[13px] sm:text-sm md:text-base font-medium leading-relaxed max-w-lg mx-auto"
            style={{ opacity: 0, animation: 'fadeIn 0.5s ease 0.35s forwards' }}
          >
            {t('heroSub')}
          </p>
        </div>

        {/* Supported Platforms Pills — single scrollable row on mobile, wrapped on desktop */}
        <div className="w-full max-w-2xl mb-4 sm:mb-7"
          style={{ opacity: 0, animation: 'fadeIn 0.5s ease 0.4s forwards' }}>
          <div className="flex items-center sm:justify-center gap-1.5 sm:gap-2 overflow-x-auto sm:overflow-visible sm:flex-wrap no-scrollbar pb-1">
            <span className="text-[11px] text-white/60 font-semibold mr-0.5 flex items-center gap-1 flex-shrink-0">
              <Globe className="w-3.5 h-3.5 text-pink-400" />
              <span className="hidden sm:inline">{t('supportedPlatforms')}</span>
            </span>
            {SUPPORTED_SITES.map(s => (
              <span
                key={s.name}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/12 text-white/85 text-[11px] font-semibold flex-shrink-0"
              >
                <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: s.color }} />
                {s.name}
              </span>
            ))}
          </div>
        </div>

        {/* Downloader Card */}
        <div
          id="download"
          className="relative w-full max-w-2xl backdrop-blur-2xl rounded-2xl p-4 sm:p-7 md:p-8 shadow-2xl mb-6 sm:mb-8 border border-white/15"
          style={{
            background: 'rgba(18,18,28,0.92)',
            opacity: 0,
            animation: 'fadeIn 0.6s ease 0.45s forwards, borderGlow 3s ease-in-out 1.1s infinite',
          }}
        >

          {/* Input Row */}
          <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 mb-2 sm:mb-2.5">
            <div className="relative flex-1 group">
              <Link className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-white/50 group-focus-within:text-pink-400 transition-colors" />
              <input
                id="urlInput"
                type="text"
                value={url}
                onChange={e => {
                  setUrl(e.target.value);
                  if (preview) setPreview(null);
                }}
                onKeyDown={e => e.key === 'Enter' && handleVerify()}
                placeholder={t('urlPlaceholder')}
                className="pl-10 pr-20 py-3.5 rounded-xl bg-white/[0.06] border border-white/15 text-white text-sm placeholder-white/45 outline-none focus:border-pink-500/80 focus:bg-white/[0.08] focus:ring-2 focus:ring-pink-500/25 transition-all w-full font-medium"
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {url ? (
                  <button
                    onClick={() => {
                      setUrl('');
                      setPreview(null);
                      setDlStatus(null);
                    }}
                    title="Clear input"
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white/80 hover:text-white cursor-pointer transition-all"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    onClick={handlePaste}
                    title="Paste from clipboard"
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/15 text-white/90 text-xs font-bold hover:bg-white/15 hover:text-white cursor-pointer transition-all active:scale-95"
                  >
                    <Clipboard className="w-3.5 h-3.5" /> <span>{t('paste')}</span>
                  </button>
                )}
              </div>
            </div>
            <button
              onClick={handleVerify}
              disabled={verifying || !url.trim()}
              className={`w-full sm:w-auto px-5 py-3.5 rounded-xl text-sm font-bold active:scale-95 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shadow-sm flex items-center justify-center gap-1.5 ${
                !preview && url.trim()
                  ? 'text-white border-transparent shadow-lg shadow-pink-500/25 hover:opacity-95'
                  : 'bg-white/[0.10] border border-white/20 text-white hover:bg-white/[0.15]'
              }`}
              style={
                !preview && url.trim()
                  ? { background: 'linear-gradient(135deg,#ff007a,#7928ca)', boxShadow: '0 4px 18px rgba(255,0,122,0.35)' }
                  : {}
              }
            >
              {verifying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin-custom text-white" />
                  <span>{t('verifying')}</span>
                </>
              ) : preview ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span>{t('verified')}</span>
                </>
              ) : (
                t('verifyUrl')
              )}
            </button>
          </div>

          {/* Real-time detected platform pill */}
          {detectedPlatform && !preview && (
            <div className="flex items-center gap-2 mb-4 px-1">
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${detectedPlatform.color}`}>
                <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                Detected: {detectedPlatform.name}
              </span>
              <span className="text-[11px] text-white/30 font-medium">Click &apos;Verify Link&apos; to prepare download</span>
            </div>
          )}

          {/* Preview Component */}
          {preview && (
            <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3.5 sm:p-4 mt-3 mb-5 sm:mb-6 animate-slide-up shadow-inner space-y-3">
              <div className="flex flex-col xs:flex-row items-start xs:items-center gap-3.5 sm:gap-4">
                {preview.thumbnail && !thumbError ? (
                  <div
                    onClick={() => (preview.can_preview || preview.stream_url) && setShowPlayer(p => !p)}
                    className={`relative flex-shrink-0 w-full xs:w-32 h-40 xs:h-20 rounded-lg overflow-hidden border border-white/10 shadow group ${
                      (preview.can_preview || preview.stream_url) ? 'cursor-pointer' : ''
                    }`}
                  >
                    <img
                      src={preview.thumbnail}
                      alt={preview.title || ''}
                      referrerPolicy="no-referrer"
                      onError={() => setThumbError(true)}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    {(preview.can_preview || preview.stream_url) && (
                      <div className="absolute inset-0 bg-black/35 group-hover:bg-black/50 flex items-center justify-center transition-colors">
                        <div className="w-9 h-9 rounded-full bg-pink-500/90 flex items-center justify-center shadow-lg">
                          <Play className="w-4 h-4 text-white fill-white ml-0.5" />
                        </div>
                      </div>
                    )}
                    {preview.duration && preview.duration !== '?' && (
                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-[10px] font-bold text-white/90">
                        {preview.duration}
                      </span>
                    )}
                  </div>
                ) : (
                  <div
                    onClick={() => (preview.can_preview || preview.stream_url) && setShowPlayer(p => !p)}
                    className={`relative flex-shrink-0 w-full xs:w-24 h-24 xs:h-20 rounded-lg bg-gradient-to-br from-pink-500/20 to-purple-600/20 border border-white/10 flex items-center justify-center shadow ${
                      (preview.can_preview || preview.stream_url) ? 'cursor-pointer hover:border-pink-500/40' : ''
                    }`}
                  >
                    {(preview.can_preview || preview.stream_url) ? (
                      <Play className="w-7 h-7 text-pink-400 fill-pink-400/30" />
                    ) : (
                      <Film className="w-7 h-7 text-pink-400" />
                    )}
                    {preview.duration && preview.duration !== '?' && (
                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-[10px] font-bold text-white/90">
                        {preview.duration}
                      </span>
                    )}
                  </div>
                )}
                <div className="min-w-0 flex-1 w-full">
                  <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-pink-500/10 border border-pink-500/20 text-pink-400 text-[10px] font-extrabold uppercase tracking-wide">
                        {preview.platform || 'Online Video'}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-bold">
                        <CheckCircle className="w-2.5 h-2.5" /> Verified
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setTranscriptSignal(s => s + 1)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-purple-300 text-[11px] font-bold cursor-pointer transition-all"
                      >
                        <FileText className="w-3 h-3" />
                        {t('transcript')}
                      </button>
                      {(preview.can_preview || preview.stream_url) && (
                        <button
                          type="button"
                          onClick={() => setShowPlayer(p => !p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-pink-500/15 hover:bg-pink-500/25 border border-pink-500/30 text-pink-300 text-[11px] font-bold cursor-pointer transition-all"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          {showPlayer ? 'Hide Preview' : 'Watch Preview'}
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="font-bold text-white text-xs sm:text-sm line-clamp-2 leading-snug">{preview.title}</p>
                  <p className="text-[11px] sm:text-xs text-white/40 mt-1 font-medium truncate">
                    {[preview.uploader, preview.platform || 'Web'].filter(Boolean).join(' • ')}
                    {preview.duration && preview.duration !== '?' ? ` • ${preview.duration}` : ''}
                  </p>
                </div>
              </div>

              {/* Inline Video Preview Player */}
              {showPlayer && (preview.can_preview || preview.stream_url) && (
                <div className="w-full rounded-xl overflow-hidden border border-white/10 bg-black shadow-lg">
                  <video
                    src={`/api/preview?url=${encodeURIComponent(preview.url || url.trim())}`}
                    poster={preview.thumbnail && !thumbError ? preview.thumbnail : undefined}
                    controls
                    autoPlay
                    playsInline
                    className="w-full max-h-80 object-contain bg-black"
                  />
                </div>
              )}
            </div>
          )}

          {!detectedPlatform && !preview && <div className="mb-4" />}

          {/* Mode Tabs */}
          <div className="flex gap-2.5 sm:gap-3 mb-5 sm:mb-6">
            {[
              ['video', <Film className="w-4 h-4" />, t('videoMp4')],
              ['mp3', <Music className="w-4 h-4" />, t('audioMp3')]
            ].map(([m, icon, label]) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`flex-1 py-3.5 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 border cursor-pointer transition-all active:scale-[0.98] ${mode === m
                  ? 'border-pink-500/80 text-white shadow-lg shadow-pink-500/15'
                  : 'border-white/15 text-white/70 hover:text-white hover:border-white/25 bg-white/[0.04]'
                  }`}
                style={mode === m ? { background: 'linear-gradient(135deg, rgba(255,0,122,0.18), rgba(121,40,202,0.14))' } : {}}
              >
                <span className={mode === m ? 'text-pink-400' : 'text-white/60'}>{icon}</span>
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          {/* Quality Options */}
          <div className="mb-5 sm:mb-6">
            <div className="flex items-center justify-between mb-2.5 sm:mb-3">
              <p className="text-xs font-bold text-white/70 uppercase tracking-wider">
                {mode === 'video' ? t('selectVideoQuality') : t('selectAudioQuality')}
              </p>
              <span className="text-[10px] text-pink-400 font-bold uppercase tracking-wider flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{t('highPerf')}</span>
              </span>
            </div>
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
              {qualities.map(q => (
                <button
                  key={q.val}
                  onClick={() => setQuality(q.val)}
                  className={`px-3 py-2.5 sm:px-4 sm:py-2 rounded-xl text-xs font-bold border cursor-pointer transition-all active:scale-95 flex items-center justify-center gap-1.5 ${quality === q.val
                    ? 'border-transparent text-white shadow-lg'
                    : 'border-white/15 text-white/75 hover:text-white hover:border-white/25 bg-white/[0.04]'
                    }`}
                  style={quality === q.val ? { background: 'linear-gradient(135deg,#ff007a,#7928ca)', boxShadow: '0 4px 18px rgba(255,0,122,0.3)' } : {}}
                >
                  <span className="truncate">{q.label}</span>
                  {q.badge && (
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase flex-shrink-0 ${quality === q.val ? 'bg-white/25 text-white' : 'bg-white/10 text-white/60'
                      }`}>
                      {q.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Start Download Button — only show after verification succeeds */}
          {preview && (
            <button
              onClick={handleDownload}
              disabled={downloading}
              className="w-full py-3.5 sm:py-4 rounded-xl font-bold text-white text-sm sm:text-base flex items-center justify-center gap-2 sm:gap-2.5 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-95 active:scale-[0.98] shadow-xl animate-slide-up"
              style={{ background: 'linear-gradient(135deg,#ff007a,#7928ca)', boxShadow: '0 8px 32px rgba(255,0,122,0.35)' }}
            >
              {downloading ? <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin-custom" /> : <Download className="w-4 h-4 sm:w-5 sm:h-5" />}
              <span>{downloading ? t('processing') : t('startDownload')}</span>
            </button>
          )}

          {/* Status Box */}
          {dlStatus && (
            <div className={`mt-4 sm:mt-5 rounded-xl p-3.5 sm:p-4 text-xs sm:text-sm font-medium animate-slide-up ${dlStatus.type === 'success' ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400' :
              dlStatus.type === 'error' ? 'bg-red-500/10 border border-red-500/20 text-red-400' :
                'bg-white/[0.03] border border-white/10 text-white/70'
              }`}>
              {dlStatus.type === 'loading' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 min-w-0">
                      <Loader2 className="w-4 h-4 animate-spin-custom text-pink-400 flex-shrink-0" />
                      <span className="truncate">{dlStatus.msg}</span>
                    </div>
                    {dlStatus.progress && <span className="text-pink-400 font-extrabold flex-shrink-0 ml-2">{dlStatus.progress}</span>}
                  </div>
                  {dlStatus.progress && (
                    <div className="w-full h-2 bg-white/5 rounded-full overflow-hidden p-0.5 border border-white/5">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${dlStatus.progress.endsWith('%') ? '' : 'animate-pulse'
                          }`}
                        style={{
                          width: dlStatus.progress.endsWith('%') ? dlStatus.progress : '100%',
                          background: 'linear-gradient(90deg,#ff007a,#7928ca)',
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
              {dlStatus.type === 'success' && (
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <span className="break-all">{dlStatus.msg}</span>
                  </div>
                  {dlStatus.fileUrl && (
                    <a
                      href={dlStatus.fileUrl}
                      download={dlStatus.filename || ''}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 text-black text-xs font-extrabold hover:bg-emerald-400 active:scale-95 cursor-pointer transition-all whitespace-nowrap shadow-lg"
                    >
                      <Download className="w-3.5 h-3.5" /> {t('saveToDevice')}
                    </a>
                  )}
                </div>
              )}
              {dlStatus.type === 'error' && (() => {
                const isShortDrama = dlStatus.msg && (
                  dlStatus.msg.toLowerCase().includes('short drama') ||
                  dlStatus.msg.toLowerCase().includes('shortdrama') ||
                  url.toLowerCase().includes('shortdrama')
                );
                if (isShortDrama) {
                  return (
                    <div className="space-y-3">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 flex-shrink-0 text-red-400 mt-0.5" />
                        <span className="break-words leading-relaxed">{dlStatus.msg}</span>
                      </div>
                      <div className="rounded-xl bg-pink-500/10 border border-pink-500/25 p-3.5 text-pink-200 text-xs space-y-2">
                        <div className="font-bold text-pink-300 flex items-center gap-1.5 text-xs sm:text-sm">
                          <Share2 className="w-4 h-4 text-pink-400" /> {t('shortDramaTitle')}
                        </div>
                        <ol className="list-decimal list-inside space-y-1.5 text-white/80 pl-1">
                          <li>{t('shortDramaStep1')}</li>
                          <li><span className="text-pink-300 font-semibold">{t('shortDramaStep2')}</span></li>
                          <li>{t('shortDramaStep3')}</li>
                          <li><span className="text-emerald-400 font-semibold">{t('shortDramaStep4')}</span></li>
                        </ol>
                      </div>
                    </div>
                  );
                }

                const isCookieError = dlStatus.msg && (
                  dlStatus.msg.toLowerCase().includes('cookie') ||
                  dlStatus.msg.toLowerCase().includes('logged-in') ||
                  dlStatus.msg.toLowerCase().includes('login') ||
                  dlStatus.msg.toLowerCase().includes('geo-restrict') ||
                  dlStatus.msg.toLowerCase().includes('blocked')
                );
                return isCookieError ? (
                  <div className="space-y-2.5">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 flex-shrink-0 text-red-400 mt-0.5" />
                      <span className="break-words leading-relaxed">{dlStatus.msg}</span>
                    </div>
                    <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-3 text-amber-300 text-xs space-y-1.5">
                      <div className="font-bold text-amber-200 flex items-center gap-1.5">
                        🍪 How to unlock this content:
                      </div>
                      <ol className="list-decimal list-inside space-y-1 text-amber-300/90">
                        <li>Install <span className="font-semibold text-amber-200">"Get cookies.txt LOCALLY"</span> in Chrome</li>
                        <li>Log in to TikTok in Chrome</li>
                        <li>Click the extension → Export cookies</li>
                        <li>Save as <code className="bg-black/30 px-1 py-0.5 rounded text-amber-100">tiktok_cookies.txt</code> in the app folder</li>
                        <li>Restart the backend &amp; try again</li>
                      </ol>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 text-red-400" />
                    <span className="break-all">{dlStatus.msg}</span>
                  </div>
                );
              })()}
            </div>
          )}

        </div>

        {/* History Component */}
        {history.length > 0 && (
          <div id="history" className="relative w-full max-w-2xl"
            style={{ opacity: 0, animation: 'fadeIn 0.6s ease 0.6s forwards' }}>
            <HistoryCard
              history={history}
              onClear={refreshHistory}
            />
          </div>
        )}

      </main>

      {/* Footer */}
      <Footer />
    </div>
  );
}
